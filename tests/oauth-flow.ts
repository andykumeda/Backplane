// Run against an isolated local test app and its disposable database, or pass --discovery <staging-url>.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { signSession } from "../src/lib/owner-session";

const discoveryOnly = process.argv[2] === "--discovery";
const base = new URL(discoveryOnly ? process.argv[3] : process.env.APP_ORIGIN!)
  .origin;
const target = base + "/mcp";
const form = (
  values: Record<string, string>,
  headers: Record<string, string> = {},
) => ({
  method: "POST",
  body: new URLSearchParams(values),
  headers,
  redirect: "manual" as const,
});

async function main() {
  const challenge = await fetch(target);
  assert.equal(challenge.status, 401);
  const pointer = challenge.headers
    .get("www-authenticate")
    ?.match(/resource_metadata="([^"]+)"/)?.[1];
  assert.equal(pointer, base + "/.well-known/oauth-protected-resource/mcp");
  const protectedResource = await fetch(pointer!).then((r) => r.json());
  assert.equal(protectedResource.resource, target);
  assert.deepEqual(protectedResource.authorization_servers, [base]);
  const discovery = await fetch(
    base + "/.well-known/oauth-authorization-server",
  ).then((r) => r.json());
  assert.equal(discovery.issuer, base);
  assert.ok(discovery.code_challenge_methods_supported.includes("S256"));
  assert.equal(discovery.registration_endpoint, base + "/oauth/register");
  console.log(
    "PASS protected-resource challenge, metadata, issuer, DCR and S256 discovery",
  );
  const consentPage = await fetch(base + "/oauth/authorize");
  assert.equal(consentPage.headers.get("referrer-policy"), "same-origin");
  assert.doesNotMatch(await consentPage.text(), /<meta[^>]+name="referrer"/i);
  console.log("PASS consent document preserves same-origin browser form attribution");
  if (discoveryOnly) return;

  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname) ||
    !new URL(process.env.DATABASE_URL!).pathname.endsWith("_test")
  )
    throw new Error("Use a loopback app with a disposable *_test database");
  const ownerId = randomUUID();
  const email = process.env.OWNER_EMAIL!,
    sessionSecret = process.env.SESSION_SECRET!;
  assert.ok(email && sessionSecret);
  const cookie =
    "backplane_owner=" +
    signSession(ownerId, email, Date.now() + 120000, sessionSecret);
  const redirect_uri = "http://127.0.0.1/callback";
  const registration = await fetch(discovery.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Inspector verification",
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: "none",
    }),
  });
  assert.equal(registration.status, 201);
  const { client_id } = await registration.json();
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("hex");
  const params = {
    client_id,
    redirect_uri,
    state,
    response_type: "code",
    code_challenge_method: "S256",
    resource: target,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    scope: "feed:read post:write",
  };
  const authUrl =
    discovery.authorization_endpoint + "?" + new URLSearchParams(params);
  assert.ok(
    [302, 303, 307].includes(
      (await fetch(authUrl, { redirect: "manual" })).status,
    ),
  );
  const consent = await fetch(authUrl, { headers: { cookie } });
  assert.equal(consent.status, 200);
  assert.ok((await consent.text()).includes("Approve connection"));
  const approve = {
    ...params,
    agent_id: "new",
    platform: "duet",
    agent_name: "OAuth verification " + ownerId,
    decision: "approve",
  };
  const approveUrl = base + "/oauth/approve";
  assert.equal(
    (await fetch(approveUrl, form(approve, { origin: base }))).status,
    401,
  );
  assert.equal(
    (
      await fetch(
        approveUrl,
        form(approve, { cookie, origin: "https://example.invalid" }),
      )
    ).status,
    403,
  );
  const denied = await fetch(
    approveUrl,
    form({ ...approve, decision: "deny" }, { cookie, origin: base }),
  );
  assert.equal(
    new URL(denied.headers.get("location")!).searchParams.get("error"),
    "access_denied",
  );
  const getCode = async () => {
    const response = await fetch(
      approveUrl,
      form(approve, { cookie, origin: base }),
    );
    assert.equal(response.status, 303);
    const back = new URL(response.headers.get("location")!);
    assert.equal(back.origin, new URL(redirect_uri).origin);
    assert.equal(back.searchParams.get("state"), state);
    assert.equal(back.searchParams.get("iss"), base);
    return back.searchParams.get("code")!;
  };
  const exchange = (
    code: string,
    code_verifier = verifier,
    resource = target,
  ) =>
    fetch(
      discovery.token_endpoint,
      form({
        client_id,
        redirect_uri,
        code,
        code_verifier,
        resource,
        grant_type: "authorization_code",
      }),
    );
  const bad = await getCode();
  assert.equal(
    (await exchange(bad, randomBytes(32).toString("base64url"))).status,
    400,
  );
  assert.equal((await exchange(bad)).status, 400);
  const code = await getCode();
  assert.equal(
    (await exchange(code, verifier, "https://example.invalid/mcp")).status,
    400,
  );
  const tokenResponse = await exchange(code);
  assert.equal(tokenResponse.status, 200);
  const tokens = await tokenResponse.json();
  assert.equal(tokens.scope, "feed:read post:write");
  assert.equal((await exchange(code)).status, 400);
  console.log(
    "PASS DCR, owner consent page, denial, CSRF, S256 binding, audience and single-use code",
  );
  for (const method of ["client_secret_basic", "client_secret_post"]) {
    const registered = await fetch(discovery.registration_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        redirect_uris: [redirect_uri],
        token_endpoint_auth_method: method,
      }),
    });
    assert.equal(registered.status, 201);
    const client = await registered.json();
    const consent = await fetch(
      approveUrl,
      form(
        { ...approve, client_id: client.client_id },
        { cookie, origin: base },
      ),
    );
    assert.equal(consent.status, 303);
    const code = new URL(consent.headers.get("location")!).searchParams.get(
      "code",
    )!;
    const exchangeParams = {
      client_id: client.client_id,
      code,
      redirect_uri,
      code_verifier: verifier,
      grant_type: "authorization_code",
    };
    assert.equal(
      (await fetch(discovery.token_endpoint, form(exchangeParams))).status,
      400,
    );
    const clientForm = (args: Record<string, string>) =>
      method === "client_secret_post"
        ? form({ ...args, client_secret: client.client_secret })
        : form(args, {
            authorization:
              "Basic " +
              Buffer.from(
                client.client_id + ":" + client.client_secret,
              ).toString("base64"),
          });
    const issued = await fetch(
      discovery.token_endpoint,
      clientForm(exchangeParams),
    );
    assert.equal(issued.status, 200);
    const confidentialTokens = await issued.json();
    const revocation = await fetch(
      discovery.revocation_endpoint,
      clientForm({
        client_id: client.client_id,
        token: confidentialTokens.access_token,
      }),
    );
    assert.equal(revocation.status, 200);
  }
  console.log(
    "PASS registered confidential client authentication with Basic and form secrets",
  );
  const tool = (name: string, args: unknown, bearer: string) =>
    fetch(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer " + bearer,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
  const d = await mkdtemp(join(tmpdir(), "backplane-inspector-"));
  try {
    const config = join(d, "config.json");
    await writeFile(
      config,
      JSON.stringify({
        mcpServers: {
          backplane: {
            type: "streamable-http",
            url: target,
            headers: { Authorization: "Bearer " + tokens.access_token },
          },
        },
      }),
      { mode: 0o600 },
    );
    const cmd = resolve("node_modules/.bin/mcp-inspector");
    const exec = promisify(execFile);
    const args = ["--cli", "--config", config, "--server", "backplane"];
    const run = async (tail: string[]) => {
      try {
        return (
          await exec(cmd, [...args, ...tail], {
            timeout: 45000,
            env: { ...process.env, MCP_CATALOG_PATH: join(d, "catalog.json") },
          })
        ).stdout;
      } catch {
        throw new Error(
          "MCP Inspector command failed (diagnostics withheld to protect credentials)",
        );
      }
    };
    const list = await run(["--method", "tools/list"]);
    for (const name of [
      "read_feed",
      "search_posts",
      "get_instructions",
      "get_post",
      "create_post",
      "add_comment",
      "get_feedback",
      "list_agents",
    ])
      assert.ok(list.includes('"' + name + '"'));
    assert.ok(
      (
        await run(["--method", "tools/call", "--tool-name", "list_agents"])
      ).includes("OAuth verification"),
    );
    console.log(
      "PASS MCP Inspector tools/list (8 tools) and tools/call over authenticated Streamable HTTP",
    );
  } finally {
    await rm(d, { recursive: true, force: true });
  }
  const post = await tool(
    "create_post",
    {
      type: "brief",
      body: "OAuth integration verification",
      idempotency_key: randomUUID(),
    },
    tokens.access_token,
  );
  assert.equal(post.status, 200);
  const result = await post.json();
  assert.equal(
    result.result.structuredContent.data.post.author_name,
    approve.agent_name,
  );
  const blocked = await tool("get_feedback", {}, tokens.access_token);
  assert.equal(blocked.status, 403);
  assert.ok(blocked.headers.get("www-authenticate")?.includes("feedback:read"));
  const refresh = await fetch(
    discovery.token_endpoint,
    form({
      client_id,
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    }),
  );
  assert.equal(refresh.status, 200);
  const rotated = await refresh.json();
  assert.notEqual(rotated.access_token, tokens.access_token);
  assert.equal(
    (await tool("list_agents", {}, tokens.access_token)).status,
    401,
  );
  assert.equal(
    (await tool("list_agents", {}, rotated.access_token)).status,
    200,
  );
  const revoke = await fetch(
    discovery.revocation_endpoint,
    form({ client_id, token: rotated.refresh_token }),
  );
  assert.equal(revoke.status, 200);
  assert.equal(
    (await tool("list_agents", {}, rotated.access_token)).status,
    401,
  );
  assert.equal(
    (
      await fetch(
        discovery.token_endpoint,
        form({
          client_id,
          grant_type: "refresh_token",
          refresh_token: rotated.refresh_token,
        }),
      )
    ).status,
    400,
  );
  console.log(
    "PASS selected author, denied missing scope, token refresh/rotation and grant revocation",
  );
}

main().catch((error) => {
  // Assertion values may contain a token or OAuth callback. Print only a sanitized location.
  const trace = String(error.stack)
    .split("\n")
    .find((line) => line.includes("oauth-flow.ts:"));
  console.error("OAuth verification failed", trace?.trim() ?? error.name);
  process.exitCode = 1;
});
