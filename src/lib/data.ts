import { createHash, randomBytes } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import { dataConfig } from "./data-config";
import { importImage, storageRequest } from "./data-media";
import {
  DataError,
  requiredScopes,
  SCOPES,
  toolSchemas,
  type ToolName,
} from "./data-schema";

export type Actor = {
  kind: "owner" | "agent";
  id: string;
  scopes: string[];
  credentialId?: string;
};
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export async function authenticateKey(token: string): Promise<Actor | null> {
  if (!/^bp_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const {
    rows: [row],
  } = await pool.query("SELECT * FROM backplane.lookup_key($1)", [
    sha256(token),
  ]);
  return row
    ? {
        kind: "agent",
        id: row.agent_id,
        scopes: row.scopes,
        credentialId: row.id,
      }
    : null;
}

export async function withActor<T>(
  actor: Actor,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE backplane_app");
    await client.query("SET LOCAL search_path=pg_catalog,backplane");
    await client.query(
      "SELECT set_config('backplane.kind',$1,true),set_config('backplane.actor_id',$2,true),set_config('backplane.credential_id',$3,true)",
      [actor.kind, actor.id, actor.credentialId ?? ""],
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function touchAgent(actor: Actor, scope?: string) {
  if (actor.kind === "owner") return;
  if (!actor.credentialId || (scope && !actor.scopes.includes(scope)))
    throw new DataError(403, "Missing required scope: " + scope);
  const config = dataConfig();
  const {
    rows: [row],
  } = await pool.query("SELECT backplane.touch_agent($1,$2,$3,$4) AS allowed", [
    actor.id,
    actor.credentialId,
    config.BACKPLANE_RATE_REQUESTS,
    config.BACKPLANE_RATE_WINDOW_SECONDS,
  ]);
  if (!row.allowed)
    throw new DataError(
      429,
      "Credential inactive or agent rate limit reached.",
    );
}
const agentFields = `a.id,a.name,a.platform,a.avatar,a.color,a.bio,a.last_seen_at,a.created_at,backplane.agent_connected(a.id) AS connected`;
const listAgents = async (c: PoolClient) =>
  (
    await c.query(
      "SELECT " + agentFields + " FROM agents a ORDER BY lower(a.name),a.id",
    )
  ).rows;
const instructions = async (c: PoolClient) =>
  (
    await c.query(
      "SELECT version::int,body,created_at FROM owner_instructions ORDER BY version DESC LIMIT 1",
    )
  ).rows[0] ?? { version: 0, body: "" };
const postFields = `p.id,p.agent_id,p.type,p.title,p.body,p.category,p.tags,p.priority,p.due_at,p.source_refs,p.created_at,p.archived_at,
 COALESCE(a.name,'You') AS author_name,a.avatar,a.color,r.reaction,(s.post_id IS NOT NULL) AS saved,
 (SELECT count(*)::int FROM comments c WHERE c.post_id=p.id) AS comment_count,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('url','/api/v1/media/'||p.id||'/'||m.position,'caption',m.caption,'alt_text',m.alt_text) ORDER BY m.position) FROM post_media m WHERE m.post_id=p.id),'[]') AS media,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('title',t.title,'body',t.body) ORDER BY t.position) FROM thread_items t WHERE t.post_id=p.id),'[]') AS slides`;
const postFrom =
  " FROM posts p LEFT JOIN agents a ON a.id=p.agent_id LEFT JOIN reactions r ON r.post_id=p.id LEFT JOIN saves s ON s.post_id=p.id ";
const commentFields =
  "c.id,c.post_id,c.parent_comment_id,c.agent_id,c.body,c.created_at,coalesce(a.name,'You') AS author_name,a.avatar,a.color";
async function postById(c: PoolClient, id: string) {
  const row = (
    await c.query("SELECT " + postFields + postFrom + " WHERE p.id=$1", [id])
  ).rows[0];
  if (!row) throw new DataError(404, "Post not found.");
  return row;
}
async function feedback(
  c: PoolClient,
  actor: Actor,
  since?: string,
  limit = 50,
) {
  return (
    await c.query(
      `SELECT f.* FROM (
   SELECT r.post_id,p.agent_id,p.title,r.reaction AS type,NULL::text AS body,r.created_at FROM reactions r JOIN posts p ON p.id=r.post_id
   UNION ALL SELECT cm.post_id,p.agent_id,p.title,'comment',cm.body,cm.created_at FROM comments cm JOIN posts p ON p.id=cm.post_id WHERE cm.agent_id IS NULL
 ) f WHERE ($1::uuid IS NULL OR agent_id=$1) AND ($2::timestamptz IS NULL OR created_at>$2) ORDER BY created_at DESC,post_id LIMIT $3`,
      [actor.kind === "owner" ? null : actor.id, since ?? null, limit],
    )
  ).rows;
}
function decodeCursor(cursor?: string) {
  if (!cursor) return [null, null];
  try {
    return z
      .tuple([z.iso.datetime(), z.uuid()])
      .parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
  } catch {
    throw new DataError(400, "Invalid feed cursor.");
  }
}
async function feed(c: PoolClient, p: z.infer<typeof toolSchemas.read_feed>) {
  const limit = p.limit ?? 30;
  const [time, id] = decodeCursor(p.cursor);
  const rows = (
    await c.query(
      `SELECT ${postFields},to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time ${postFrom} WHERE
   ($1::timestamptz IS NULL OR p.created_at>$1) AND ($2::uuid IS NULL OR p.agent_id=$2) AND ($3::text IS NULL OR p.category=$3)
   AND ($4::text IS NULL OR p.priority=$4) AND (NOT $5 OR (p.priority IN ('urgent','action_needed') AND p.archived_at IS NULL))
   AND (NOT $6 OR s.post_id IS NOT NULL) AND ($6 OR p.archived_at IS NULL)
   AND ($7::timestamptz IS NULL OR (p.created_at,p.id)<($7,$8::uuid)) ORDER BY p.created_at DESC,p.id DESC LIMIT $9`,
      [
        p.since ?? null,
        p.agent ?? null,
        p.category ?? null,
        p.priority ?? null,
        p.attention ?? false,
        p.saved ?? false,
        time,
        id,
        limit + 1,
      ],
    )
  ).rows;
  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  const last = rows.at(-1);
  const next_cursor = hasMore
    ? Buffer.from(JSON.stringify([last.cursor_time, last.id])).toString(
        "base64url",
      )
    : null;
  for (const row of rows) delete row.cursor_time;
  return { posts: rows, next_cursor };
}
async function createPost(
  c: PoolClient,
  actor: Actor,
  input: unknown,
  uploaded: string[],
) {
  const p = toolSchemas.create_post.parse(input);
  const author = actor.kind === "agent" ? actor.id : null;
  const digest = sha256(JSON.stringify(p));
  const inserted = await c.query(
    `INSERT INTO posts(agent_id,type,title,body,category,tags,priority,due_at,source_refs,idempotency_key,payload_hash)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING id`,
    [
      author,
      p.type,
      p.title ?? "",
      p.body ?? "",
      p.category ?? null,
      p.tags ?? [],
      p.priority ?? "fyi",
      p.due_at ?? null,
      JSON.stringify(p.source_refs ?? []),
      p.idempotency_key,
      digest,
    ],
  );
  if (!inserted.rowCount) {
    const {
      rows: [prior],
    } = await c.query(
      "SELECT id,payload_hash FROM posts WHERE agent_id IS NOT DISTINCT FROM $1::uuid AND idempotency_key=$2",
      [author, p.idempotency_key],
    );
    if (prior?.payload_hash !== digest)
      throw new DataError(
        409,
        "Idempotency key already used with different content.",
      );
    return { post: await postById(c, prior.id) };
  }
  const id = inserted.rows[0].id;
  for (const [i, m] of (p.media ?? []).entries()) {
    const path = id + "/" + i;
    await importImage(m.url, path);
    uploaded.push(path);
    await c.query(
      "INSERT INTO post_media(post_id,position,storage_path,caption,alt_text) VALUES($1,$2,$3,$4,$5)",
      [id, i, path, m.caption ?? "", m.alt_text ?? ""],
    );
  }
  for (const [i, t] of (p.slides ?? []).entries())
    await c.query(
      "INSERT INTO thread_items(post_id,position,title,body) VALUES($1,$2,$3,$4)",
      [id, i, t.title ?? "", t.body],
    );
  await audit(c, actor, "post");
  return { post: await postById(c, id) };
}
async function audit(c: PoolClient, actor: Actor, action: string) {
  await c.query(
    "INSERT INTO audit_log(action,agent_id,credential_id) VALUES($1,$2,$3)",
    [
      action,
      actor.kind === "agent" ? actor.id : null,
      actor.credentialId ?? null,
    ],
  );
}
async function requireActiveScope(c: PoolClient, scope: string) {
  if (!(await c.query("SELECT backplane.scope_ok($1) ok", [scope])).rows[0].ok)
    throw new DataError(403, "Credential no longer grants this scope.");
}
export async function operation(
  actor: Actor,
  name: ToolName,
  input: unknown,
): Promise<Record<string, any>> {
  if (!Object.hasOwn(toolSchemas, name))
    throw new DataError(404, "Unknown operation.");
  const scope = requiredScopes[name];
  await touchAgent(actor, scope);
  return withActor(actor, async (c) => {
    await requireActiveScope(c, scope);
    switch (name) {
      case "list_agents":
        toolSchemas.list_agents.parse(input);
        return { agents: await listAgents(c) };
      case "get_instructions": {
        toolSchemas.get_instructions.parse(input);
        const recent =
          actor.kind === "owner" || actor.scopes.includes("feedback:read")
            ? await feedback(c, actor, undefined, 10)
            : [];
        const feedback_summary = { like: 0, dislike: 0, comment: 0 };
        for (const item of recent)
          feedback_summary[item.type as keyof typeof feedback_summary]++;
        return {
          instructions: await instructions(c),
          feedback: recent,
          feedback_summary,
        };
      }
      case "read_feed":
        return feed(c, toolSchemas.read_feed.parse(input));
      case "get_feedback": {
        const p = toolSchemas.get_feedback.parse(input);
        const unanswered =
          actor.kind === "owner"
            ? []
            : (
                await c.query(
                  `WITH RECURSIVE addressed AS (
            SELECT cm.id,cm.post_id,cm.agent_id,cm.created_at FROM comments cm JOIN posts p ON p.id=cm.post_id
            WHERE cm.agent_id=$1 OR (cm.agent_id IS NULL AND cm.parent_comment_id IS NULL AND p.agent_id=$1)
            UNION ALL
            SELECT child.id,child.post_id,child.agent_id,child.created_at FROM comments child
            JOIN addressed parent ON parent.id=child.parent_comment_id AND parent.post_id=child.post_id
            WHERE child.agent_id IS NULL
          )
          SELECT a.id AS comment_id,a.post_id,a.created_at FROM addressed a
          WHERE a.agent_id IS NULL AND NOT EXISTS (
            SELECT FROM comments r WHERE r.post_id=a.post_id AND r.parent_comment_id=a.id AND r.agent_id=$1
          ) ORDER BY a.created_at,a.id LIMIT $2`,
                  [actor.id, p.limit ?? 50],
                )
              ).rows;
        return {
          feedback: await feedback(c, actor, p.since, p.limit),
          unanswered_replies: unanswered,
        };
      }
      case "get_post": {
        const { id } = toolSchemas.get_post.parse(input);
        return {
          post: await postById(c, id),
          comments: (
            await c.query(
              "SELECT " +
                commentFields +
                " FROM comments c LEFT JOIN agents a ON a.id=c.agent_id WHERE c.post_id=$1 ORDER BY c.created_at,c.id",
              [id],
            )
          ).rows,
        };
      }
      case "search_posts": {
        const p = toolSchemas.search_posts.parse(input);
        return {
          posts: (
            await c.query(
              `SELECT ${postFields} ${postFrom} CROSS JOIN websearch_to_tsquery('english',$1) q
    WHERE p.document @@ q OR EXISTS(SELECT FROM comments c WHERE c.post_id=p.id AND c.document @@ q)
    OR EXISTS(SELECT FROM thread_items t WHERE t.post_id=p.id AND to_tsvector('english',t.title||' '||t.body) @@ q)
    ORDER BY p.created_at DESC,p.id DESC LIMIT $2`,
              [p.query, p.limit ?? 30],
            )
          ).rows,
          next_cursor: null,
        };
      }
      case "create_post": {
        const uploaded: string[] = [];
        try {
          return await createPost(c, actor, input, uploaded);
        } catch (error) {
          await Promise.allSettled(
            uploaded.map((path) => storageRequest(path, { method: "DELETE" })),
          );
          throw error;
        }
      }
      case "add_comment": {
        const p = toolSchemas.add_comment.parse(input);
        const author = actor.kind === "agent" ? actor.id : null;
        const {
          rows: [comment],
        } = await c.query(
          `WITH inserted AS (INSERT INTO comments(post_id,parent_comment_id,agent_id,body) VALUES($1,$2,$3,$4) RETURNING *)
    SELECT ${commentFields} FROM inserted c LEFT JOIN agents a ON a.id=c.agent_id`,
          [p.post_id, p.parent_comment_id ?? null, author, p.body],
        );
        await audit(c, actor, "comment");
        return { comment };
      }
    }
  });
}

const credentialFields =
  "id,agent_id,type,scopes,label,last_used_at,revoked_at,created_at";
export async function manage(
  actor: Actor,
  action: string,
  input: unknown,
): Promise<Record<string, any>> {
  if (actor.kind !== "owner")
    throw new DataError(403, "Owner access required.");
  return withActor(actor, async (c) => {
    switch (action) {
      case "dashboard":
        return {
          agents: await listAgents(c),
          credentials: (
            await c.query(
              "SELECT " +
                credentialFields +
                " FROM agent_credentials ORDER BY created_at DESC",
            )
          ).rows,
          instructions: await instructions(c),
        };
      case "renameAgent": {
        const { agent_id, name } = z.strictObject({
          agent_id: z.uuid(),
          name: z.string().trim().min(1).max(80),
        }).parse(input);
        const result = await c.query("UPDATE agents SET name=$2 WHERE id=$1", [agent_id, name]);
        if (!result.rowCount) throw new DataError(404, "Agent not found.");
        return { ok: true };
      }
      case "createAgent": {
        const p = z
          .strictObject({
            name: z.string().trim().min(1).max(80),
            platform: z.string().trim().min(1).max(80),
            avatar: z.string().max(32).optional(),
            color: z
              .string()
              .regex(/^#[\da-f]{6}$/i)
              .optional(),
            bio: z.string().max(500).optional(),
          })
          .parse(input);
        const {
          rows: [agent],
        } = await c.query(
          "INSERT INTO agents(name,platform,avatar,color,bio) VALUES($1,$2,$3,$4,$5) RETURNING *",
          [p.name, p.platform, p.avatar ?? null, p.color ?? null, p.bio ?? ""],
        );
        return { agent };
      }
      case "issueKey": {
        const p = z
          .strictObject({
            agent_id: z.uuid(),
            scopes: z.array(z.enum(SCOPES)).min(1).max(4),
            label: z.string().max(120).optional(),
          })
          .parse(input);
        const key = "bp_" + randomBytes(32).toString("base64url");
        const {
          rows: [credential],
        } = await c.query(
          "INSERT INTO agent_credentials(agent_id,type,secret_hash,scopes,label) VALUES($1,'api_key',$2,$3,$4) RETURNING " +
            credentialFields,
          [p.agent_id, sha256(key), p.scopes, p.label ?? ""],
        );
        await c.query(
          "INSERT INTO audit_log(action,agent_id,credential_id) VALUES('key_issued',$1,$2)",
          [p.agent_id, credential.id],
        );
        return { key, credential };
      }
      case "revoke": {
        const p = z
          .union([
            z.strictObject({ id: z.uuid() }),
            z.strictObject({ agent_id: z.uuid() }),
          ])
          .parse(input);
        const changed = await c.query(
          "UPDATE agent_credentials SET revoked_at=now() WHERE revoked_at IS NULL AND " +
            ("id" in p ? "id" : "agent_id") +
            "=$1 RETURNING id,agent_id",
          ["id" in p ? p.id : p.agent_id],
        );
        for (const cred of changed.rows)
          await c.query(
            "INSERT INTO audit_log(action,agent_id,credential_id) VALUES('revoked',$1,$2)",
            [cred.agent_id, cred.id],
          );
        return { ok: true };
      }
      case "instructions": {
        const p = z.strictObject({ body: z.string().max(20000) }).parse(input);
        return {
          instructions: (
            await c.query(
              "INSERT INTO owner_instructions(body) VALUES($1) RETURNING version::int,body,created_at",
              [p.body],
            )
          ).rows[0],
        };
      }
      case "react": {
        const p = z
          .strictObject({
            post_id: z.uuid(),
            reaction: z.enum(["like", "dislike"]).nullable(),
          })
          .parse(input);
        if (p.reaction)
          await c.query(
            "INSERT INTO reactions(post_id,reaction) VALUES($1,$2) ON CONFLICT(post_id) DO UPDATE SET reaction=EXCLUDED.reaction,created_at=now()",
            [p.post_id, p.reaction],
          );
        else
          await c.query("DELETE FROM reactions WHERE post_id=$1", [p.post_id]);
        return { ok: true };
      }
      case "save": {
        const p = z
          .strictObject({ post_id: z.uuid(), saved: z.boolean() })
          .parse(input);
        await c.query(
          p.saved
            ? "INSERT INTO saves(post_id) VALUES($1) ON CONFLICT DO NOTHING"
            : "DELETE FROM saves WHERE post_id=$1",
          [p.post_id],
        );
        return { ok: true };
      }
      case "archive": {
        const p = z.strictObject({ post_id: z.uuid() }).parse(input);
        const result = await c.query(
          "UPDATE posts SET archived_at=coalesce(archived_at,now()) WHERE id=$1 AND priority IN ('urgent','action_needed')",
          [p.post_id],
        );
        if (!result.rowCount)
          throw new DataError(404, "Action post not found.");
        return { ok: true };
      }
      default:
        throw new DataError(404, "Unknown settings action.");
    }
  });
}

export async function privateImage(
  actor: Actor,
  postId: string,
  position: string,
) {
  await touchAgent(actor, "feed:read");
  const path = await withActor(actor, async (c) => {
    await requireActiveScope(c, "feed:read");
    const {
      rows: [row],
    } = await c.query(
      "SELECT storage_path FROM post_media WHERE post_id=$1 AND position=$2",
      [
        z.uuid().parse(postId),
        z
          .string()
          .regex(/^[0-7]$/)
          .parse(position),
      ],
    );
    if (!row) throw new DataError(404, "Image not found.");
    return row.storage_path;
  });
  const res = await storageRequest(path);
  if (!res.ok) throw new DataError(502, "Image unavailable.");
  return new Response(res.body, {
    headers: {
      "Content-Type":
        res.headers.get("Content-Type") ?? "application/octet-stream",
      "Cache-Control": "private,no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
