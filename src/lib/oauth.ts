import OAuth from "@node-oauth/oauth2-server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, withActor, type Actor } from "./data";
import { SCOPES } from "./data-schema";
import { platforms } from "../config/platforms";
import {
  digest,
  matches,
  OAuthFailure,
  resource,
  secret,
  validCallback,
} from "./oauth-http";

const grantTypes = ["authorization_code", "refresh_token"];
const authMethods = [
  "none",
  "client_secret_basic",
  "client_secret_post",
] as const;
const registration = z.object({
  client_name: z.string().trim().min(1).max(120).default("MCP connector"),
  redirect_uris: z
    .array(z.string().max(2048).refine(validCallback))
    .min(1)
    .max(12),
  token_endpoint_auth_method: z
    .enum(authMethods)
    .default("client_secret_basic"),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .max(2)
    .default(grantTypes as ("authorization_code" | "refresh_token")[]),
  response_types: z.array(z.literal("code")).length(1).optional(),
  scope: z.string().max(200).optional(),
});

function seconds(key: string, fallback: number) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error("Invalid " + key);
  return value;
}

function scopes(value?: string) {
  const list =
    value === undefined ? [...SCOPES] : [...new Set(value.trim().split(/ +/))];
  if (
    !list.length ||
    list.some((s) => !(SCOPES as readonly string[]).includes(s))
  )
    throw new OAuthFailure(400, "invalid_scope");
  return list;
}

async function transaction<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    await db.query("set local role backplane_runtime");
    const result = await fn(db);
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    db.release();
  }
}

export async function register(input: unknown) {
  const parsed = registration.safeParse(input);
  if (
    !parsed.success ||
    !parsed.data.grant_types.includes("authorization_code")
  )
    throw new OAuthFailure(400, "invalid_client_metadata");
  const data = parsed.data;
  const allowed = scopes(data.scope);
  const clientSecret =
    data.token_endpoint_auth_method === "none" ? undefined : secret();
  return transaction(async (db) => {
    // Serialize quota check and insert across app instances.
    await db.query(
      "select pg_advisory_xact_lock(hashtext('backplane.oauth.register'))",
    );
    const count = await db.query(
      "select count(*)::int as n from backplane.oauth_clients where created_at>now()-interval '1 hour'",
    );
    if (count.rows[0].n >= seconds("OAUTH_REGISTRATIONS_PER_HOUR", 60))
      throw new OAuthFailure(
        429,
        "temporarily_unavailable",
        "Registration limit reached",
      );
    const result = await db.query(
      `insert into backplane.oauth_clients(name,redirect_uris,auth_method,secret_hash,grants,scopes)
      values($1,$2,$3,$4,$5,$6) returning id`,
      [
        data.client_name,
        data.redirect_uris,
        data.token_endpoint_auth_method,
        clientSecret && digest(clientSecret),
        data.grant_types,
        allowed,
      ],
    );
    return {
      client_id: result.rows[0].id,
      client_name: data.client_name,
      redirect_uris: data.redirect_uris,
      response_types: ["code"],
      grant_types: data.grant_types,
      token_endpoint_auth_method: data.token_endpoint_auth_method,
      scope: allowed.join(" "),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(clientSecret
        ? { client_secret: clientSecret, client_secret_expires_at: 0 }
        : {}),
    };
  });
}

async function clientRow(db: PoolClient, id: string | undefined) {
  if (!id || !z.uuid().safeParse(id).success) return null;
  return (
    (await db.query("select * from backplane.oauth_clients where id=$1", [id]))
      .rows[0] ?? null
  );
}

export async function consentDetails(raw: Record<string, string>) {
  if (
    raw.response_type !== "code" ||
    raw.code_challenge_method !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(raw.code_challenge ?? "")
  )
    throw new OAuthFailure(
      400,
      "invalid_request",
      "An authorization code with S256 PKCE is required",
    );
  if (raw.resource && raw.resource !== resource())
    throw new OAuthFailure(400, "invalid_target");
  if (raw.state && !/^[\x21-\x7e]{1,1024}$/.test(raw.state))
    throw new OAuthFailure(400, "invalid_request", "Invalid state");
  const client = await transaction((db) => clientRow(db, raw.client_id));
  if (!client || !client.redirect_uris.includes(raw.redirect_uri))
    throw new OAuthFailure(
      400,
      "invalid_request",
      "Unknown client or redirect URI",
    );
  const requested = scopes(raw.scope ?? client.scopes.join(" "));
  if (requested.some((s) => !client.scopes.includes(s)))
    throw new OAuthFailure(400, "invalid_scope");
  return { clientName: String(client.name), requested };
}

export async function authorize(owner: Actor, raw: Record<string, string>) {
  if (owner.kind !== "owner") throw new OAuthFailure(403, "access_denied");
  const { clientName, requested } = await consentDetails(raw);
  const dest = new URL(raw.redirect_uri);
  if (raw.decision === "deny") {
    dest.searchParams.set("error", "access_denied");
  } else {
    if (raw.decision !== "approve")
      throw new OAuthFailure(400, "invalid_request");
    const code = await withActor(owner, async (db) => {
      let agentId = raw.agent_id;
      if (agentId === "new") {
        const name = z.string().trim().min(1).max(80).safeParse(raw.agent_name);
        if (!name.success || !platforms.some((p) => p.id === raw.platform))
          throw new OAuthFailure(
            400,
            "invalid_request",
            "Choose a platform and enter an agent name",
          );
        agentId = (
          await db.query(
            "insert into backplane.agents(name,platform) values($1,$2) returning id",
            [name.data, raw.platform],
          )
        ).rows[0].id;
      } else if (
        !z.uuid().safeParse(agentId).success ||
        !(
          await db.query("select id from backplane.agents where id=$1", [
            agentId,
          ])
        ).rowCount
      ) {
        throw new OAuthFailure(
          400,
          "invalid_request",
          "Choose an agent identity",
        );
      }
      const grant = await db.query(
        `insert into backplane.agent_credentials(agent_id,type,client_id,label,scopes) values($1,'oauth_client',$2,$3,$4) returning id`,
        [agentId, raw.client_id, clientName, requested],
      );
      const user = { id: grant.rows[0].id };
      const request = new OAuth.Request({
        method: "GET",
        headers: {},
        query: { ...raw, scope: requested.join(" ") },
      });
      const issued = await server(db, "consent").authorize(
        request,
        new OAuth.Response(),
        { authenticateHandler: { handle: async () => user } },
      );
      await db.query(
        "insert into backplane.audit_log(action,agent_id,credential_id) values('oauth.consent',$1,$2)",
        [agentId, user.id],
      );
      return issued.authorizationCode;
    });
    dest.searchParams.set("code", code);
  }
  if (raw.state) dest.searchParams.set("state", raw.state);
  dest.searchParams.set("iss", new URL(resource()).origin);
  return dest;
}

function server(db: PoolClient, authMethod: string) {
  const model: OAuth.AuthorizationCodeModel & OAuth.RefreshTokenModel = {
    async getClient(id, presented) {
      const c = await clientRow(db, id);
      if (!c) return false;
      if (
        authMethod !== "consent" &&
        (authMethod !== c.auth_method ||
          (c.secret_hash
            ? !presented || !matches(presented, c.secret_hash)
            : Boolean(presented)))
      )
        return false;
      return { id: c.id, redirectUris: c.redirect_uris, grants: c.grants };
    },
    async saveAuthorizationCode(code, client, user) {
      await db.query(
        `insert into backplane.oauth_codes(hash,credential_id,redirect_uri,challenge,resource,expires_at) values($1,$2,$3,$4,$5,$6)`,
        [
          digest(code.authorizationCode),
          user.id,
          code.redirectUri,
          code.codeChallenge,
          resource(),
          code.expiresAt,
        ],
      );
      return { ...code, client, user };
    },
    async getAuthorizationCode(code) {
      const row = (
        await db.query(
          `select c.*,g.client_id,g.scopes from backplane.oauth_codes c cross join lateral backplane.oauth_grant(c.credential_id) g
        where c.hash=$1 and c.resource=$2 for update of c`,
          [digest(code), resource()],
        )
      ).rows[0];
      if (!row) return false;
      return {
        authorizationCode: code,
        redirectUri: row.redirect_uri,
        expiresAt: row.expires_at,
        client: { id: row.client_id, grants: grantTypes },
        scope: row.scopes,
        user: { id: row.credential_id },
        codeChallenge: row.challenge,
        codeChallengeMethod: "S256",
      };
    },
    async revokeAuthorizationCode(code) {
      return (
        (
          await db.query("delete from backplane.oauth_codes where hash=$1", [
            digest(code.authorizationCode),
          ])
        ).rowCount === 1
      );
    },
    async getRefreshToken(token) {
      const row = (
        await db.query(
          `select t.*,g.client_id from backplane.oauth_tokens t cross join lateral backplane.oauth_grant(t.credential_id) g
        where t.refresh_hash=$1 and t.resource=$2 for update of t`,
          [digest(token), resource()],
        )
      ).rows[0];
      if (!row) return false;
      if (row.rotated_at) {
        await db.query("select backplane.oauth_revoke($1)", [
          row.credential_id,
        ]);
        return false;
      }
      return {
        refreshToken: token,
        refreshTokenExpiresAt: row.refresh_expires_at,
        client: { id: row.client_id, grants: grantTypes },
        scope: row.scopes,
        user: { id: row.credential_id },
      };
    },
    async revokeToken(token) {
      return (
        (
          await db.query(
            "update backplane.oauth_tokens set rotated_at=now() where refresh_hash=$1 and rotated_at is null",
            [digest(token.refreshToken)],
          )
        ).rowCount === 1
      );
    },
    async saveToken(token, client, user) {
      await db.query(
        `insert into backplane.oauth_tokens(access_hash,refresh_hash,credential_id,scopes,resource,access_expires_at,refresh_expires_at)
        values($1,$2,$3,$4,$5,$6,$7)`,
        [
          digest(token.accessToken),
          digest(token.refreshToken!),
          user.id,
          token.scope,
          resource(),
          token.accessTokenExpiresAt,
          token.refreshTokenExpiresAt,
        ],
      );
      await db.query("select backplane.oauth_use($1,'oauth.token')", [user.id]);
      return { ...token, accessToken: token.accessToken, client, user };
    },
    async getAccessToken() {
      throw new Error("Use the resource-bound MCP bearer validator");
    },
  };
  return new OAuth({
    model,
    requirePKCE: true,
    allowEmptyState: true,
    authorizationCodeLifetime: seconds("OAUTH_CODE_SECONDS", 300),
    accessTokenLifetime: seconds("OAUTH_ACCESS_SECONDS", 3600),
    refreshTokenLifetime: seconds("OAUTH_REFRESH_SECONDS", 2592000),
    requireClientAuthentication: {
      authorization_code: false,
      refresh_token: false,
    },
  });
}

function authentication(request: Request, body: Record<string, string>) {
  const authorization = request.headers.get("authorization");
  if (authorization) {
    if (!/^Basic [a-z\d+/=]+$/i.test(authorization) || body.client_secret)
      throw new OAuthFailure(401, "invalid_client");
    return "client_secret_basic";
  }
  return body.client_secret ? "client_secret_post" : "none";
}

export async function token(request: Request, body: Record<string, string>) {
  if (body.resource && body.resource !== resource())
    throw new OAuthFailure(400, "invalid_target");
  if (!grantTypes.includes(body.grant_type))
    throw new OAuthFailure(400, "unsupported_grant_type");
  const method = authentication(request, body);
  const result = await transaction(async (db) => {
    const response = new OAuth.Response();
    try {
      const oauthRequest = new OAuth.Request({
        method: "POST",
        headers: {
          ...Object.fromEntries(request.headers),
          "content-length": "1",
        },
        query: {},
        body,
      });
      const issued = await server(db, method).token(oauthRequest, response);
      return { value: { ...response.body, scope: issued.scope?.join(" ") } };
    } catch (error) {
      // Commit consumed codes and refresh-family revocation even when the protocol request fails.
      if (error instanceof OAuth.OAuthError && error.code < 500)
        return { error: new OAuthFailure(error.code, error.name) };
      throw error;
    }
  });
  if (result.error) throw result.error;
  return result.value;
}

export async function revoke(request: Request, body: Record<string, string>) {
  if (!body.token) throw new OAuthFailure(400, "invalid_request");
  const method = authentication(request, body);
  let id = body.client_id,
    supplied = body.client_secret;
  if (method === "client_secret_basic") {
    const basic = Buffer.from(
      request.headers.get("authorization")!.slice(6),
      "base64",
    ).toString();
    const pos = basic.indexOf(":");
    if (pos < 0) throw new OAuthFailure(401, "invalid_client");
    id = basic.slice(0, pos);
    supplied = basic.slice(pos + 1);
  }
  await transaction(async (db) => {
    const client = await clientRow(db, id);
    if (
      !client ||
      method !== client.auth_method ||
      (client.secret_hash &&
        (!supplied || !matches(supplied, client.secret_hash)))
    )
      throw new OAuthFailure(401, "invalid_client");
    await db.query(
      `select backplane.oauth_revoke(t.credential_id) from backplane.oauth_tokens t
      cross join lateral backplane.oauth_grant(t.credential_id) g where (access_hash=$1 or refresh_hash=$1) and g.client_id=$2`,
      [digest(body.token), id],
    );
  });
}

export async function bearerActor(value: string): Promise<Actor | null> {
  const result = await pool.query(
    `select g.agent_id,t.credential_id,t.scopes from backplane.oauth_tokens t
    cross join lateral backplane.oauth_grant(t.credential_id) g where t.access_hash=$1 and t.resource=$2
    and t.access_expires_at>now() and t.rotated_at is null`,
    [digest(value), resource()],
  );
  const row = result.rows[0];
  return row
    ? {
        kind: "agent",
        id: row.agent_id,
        credentialId: row.credential_id,
        scopes: row.scopes,
      }
    : null;
}
