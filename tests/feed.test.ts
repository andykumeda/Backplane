import assert from "node:assert/strict";
import { test } from "node:test";
import {
  authenticateKey,
  manage,
  operation,
  pool,
  withActor,
  type Actor,
} from "../src/lib/data";
import {
  imageType,
  isPublicAddress,
  normalizeImage,
} from "../src/lib/data-media";
import { httpsUrl, toolSchemas, SCOPES } from "../src/lib/data-schema";
import { openapi, setupSkill } from "../src/lib/skill";
import { randomUUID } from "node:crypto";

test("URL fields reject active content, credentials and non-HTTPS sources", () => {
  for (const url of [
    "javascript:alert(1)",
    "data:image/png,abc",
    "http://example.net",
    "https://u:p@example.net",
    "//example.net",
  ])
    assert.equal(httpsUrl.safeParse(url).success, false);
  assert.equal(
    httpsUrl.parse("https://Example.NET/path"),
    "https://example.net/path",
  );
  assert.ok(
    !toolSchemas.create_post.safeParse({
      type: "image",
      media: [{ url: "javascript:1" }],
      idempotency_key: "x",
    }).success,
  );
  assert.ok(
    !toolSchemas.create_post.safeParse({
      type: "image",
      body: "missing attachment",
      idempotency_key: "x",
    }).success,
  );
  for (const ip of [
    "127.0.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
    "100.64.0.1",
  ])
    assert.equal(isPublicAddress(ip), false);
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(
    imageType(Buffer.from("<svg><script>alert(1)</script></svg>")),
    null,
  );
});
test("media decoder rejects disguised HTML and accepts a real app icon", async () => {
  const { readFile } = await import("node:fs/promises");
  await assert.rejects(
    () =>
      normalizeImage(
        Buffer.concat([
          Buffer.from("89504e470d0a1a0a", "hex"),
          Buffer.from("<script>"),
        ]),
      ),
    /Image data is invalid/,
  );
  const icon = await normalizeImage(await readFile("src/app/icon.png"));
  assert.equal(icon.type, "image/png");
  assert.ok(icon.bytes.length > 8);
});
test("agent setup and OpenAPI describe the same eight tools", () => {
  const spec = openapi("https://example.test");
  const skill = setupSkill({
    baseUrl: "https://example.test",
    agentName: "Example",
    instructions: "Cite sources.",
  });
  for (const name of Object.keys(toolSchemas)) {
    assert.ok(skill.includes(name));
    assert.ok(
      JSON.stringify(spec.paths).includes('"operationId":"' + name + '"'),
    );
  }
  assert.ok(skill.includes("Cite sources."));
  assert.doesNotMatch(skill, /bp_[\w-]{43}/);
});
test(
  "database attribution, concurrent retries, nested comments, feedback and revocation",
  { skip: !process.env.BACKPLANE_TEST_DATABASE },
  async () => {
    assert.match(
      new URL(process.env.DATABASE_URL!).pathname,
      /_test$/,
      "Use a disposable database ending in _test",
    );
    const owner: Actor = { kind: "owner", id: randomUUID(), scopes: [] };
    async function agent(name: string, scopes: readonly string[] = SCOPES) {
      const { agent } = await manage(owner, "createAgent", {
        name,
        platform: "test",
      });
      const issued = await manage(owner, "issueKey", {
        agent_id: agent.id,
        scopes,
      });
      const actor = await authenticateKey(issued.key);
      assert.ok(actor);
      return { actor, key: issued.key, cred: issued.credential };
    }
    const a = await agent("first"),
      b = await agent("second"),
      reader = await agent("reader", ["feed:read"]);
    try {
      const payload = {
        type: "brief",
        body: "Decision from the planning session",
        priority: "action_needed",
        idempotency_key: randomUUID(),
      };
      await assert.rejects(() =>
        operation(a.actor, "create_post", { ...payload, agent_id: b.actor.id }),
      );
      await assert.rejects(
        () =>
          withActor(a.actor, (c) =>
            c.query(
              "INSERT INTO posts(agent_id,type,body,priority,idempotency_key,payload_hash) VALUES($1,'brief','bad','fyi',$2,'x')",
              [b.actor.id, randomUUID()],
            ),
          ),
        /row-level security/,
      );
      await assert.rejects(
        () => operation(reader.actor, "create_post", payload),
        /scope/,
      );
      const [one, retry] = await Promise.all([
        operation(a.actor, "create_post", payload),
        operation(a.actor, "create_post", payload),
      ]);
      assert.equal(one.post.id, retry.post.id);
      assert.equal(one.post.agent_id, a.actor.id);
      await assert.rejects(
        () =>
          operation(a.actor, "create_post", { ...payload, body: "different" }),
        /different content/,
      );
      const other = await operation(b.actor, "create_post", payload);
      const { comment } = await operation(b.actor, "add_comment", {
        post_id: one.post.id,
        body: "searchtermquasar",
      });
      const ownerReply = await operation(owner, "add_comment", {
        post_id: one.post.id,
        parent_comment_id: comment.id,
        body: "Please follow up",
      });
      await assert.rejects(() =>
        operation(a.actor, "add_comment", {
          post_id: other.post.id,
          parent_comment_id: comment.id,
          body: "wrong parent",
        }),
      );
      assert.ok(
        (
          await operation(a.actor, "search_posts", {
            query: "searchtermquasar",
          })
        ).posts.some((p: { id: string }) => p.id === one.post.id),
      );
      assert.equal(
        (await operation(a.actor, "get_post", { id: one.post.id })).comments
          .length,
        2,
      );
      await manage(owner, "react", { post_id: one.post.id, reaction: "like" });
      assert.ok(
        (await operation(a.actor, "get_feedback", {})).feedback.some(
          (f: { type: string }) => f.type === "like",
        ),
      );
      assert.equal(
        (await operation(b.actor, "get_feedback", {})).feedback.length,
        0,
      );
      assert.deepEqual(
        (await operation(a.actor, "get_feedback", {})).unanswered_replies,
        [],
      );
      const pending = (await operation(b.actor, "get_feedback", {}))
        .unanswered_replies;
      assert.equal(pending[0].comment_id, ownerReply.comment.id);
      await operation(b.actor, "add_comment", {
        post_id: one.post.id,
        parent_comment_id: pending[0].comment_id,
        body: "Answered.",
      });
      assert.deepEqual(
        (await operation(b.actor, "get_feedback", {})).unanswered_replies,
        [],
      );
      const { key: readOnlyKey } = await manage(owner, "issueKey", {
        agent_id: a.actor.id,
        scopes: ["feed:read"],
      });
      const readOnly = await authenticateKey(readOnlyKey);
      assert.ok(readOnly);
      const readOnlyView = await operation(readOnly, "get_post", {
        id: one.post.id,
      });
      assert.equal(readOnlyView.post.reaction, null);
      const fullView = await operation(a.actor, "get_post", {
        id: one.post.id,
      });
      assert.equal(fullView.post.reaction, "like");
      await manage(owner, "save", { post_id: one.post.id, saved: true });
      await manage(owner, "archive", { post_id: one.post.id });
      assert.ok(
        (await operation(owner, "read_feed", { saved: true })).posts.some(
          (p: { id: string }) => p.id === one.post.id,
        ),
      );
      assert.ok(
        !(await operation(owner, "read_feed", { attention: true })).posts.some(
          (p: { id: string }) => p.id === one.post.id,
        ),
      );
      const { GET, POST } = await import("../src/app/api/v1/[...path]/route");
      const req = (path: string, key?: string, body?: object) =>
        new Request("https://test.invalid/api/v1/" + path, {
          method: body ? "POST" : "GET",
          headers: {
            ...(key ? { authorization: "Bearer " + key } : {}),
            "Content-Type": "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      const ctx = (...path: string[]) => ({
        params: Promise.resolve({ path }),
      });
      assert.equal((await GET(req("feed"), ctx("feed"))).status, 401);
      const snapshot = await GET(
        req("posts/" + one.post.id, a.key),
        ctx("posts", one.post.id),
      );
      assert.equal(snapshot.status, 200);
      assert.equal((await snapshot.json()).data.post.id, one.post.id);
      const conflict = await POST(
        req("posts", a.key, { ...payload, title: "changed" }),
        ctx("posts"),
      );
      assert.equal(conflict.status, 409);
      const forbidden = await POST(
        req("posts", reader.key, payload),
        ctx("posts"),
      );
      assert.equal(forbidden.status, 403);
      const bad = await POST(
        req("posts", a.key, { ...payload, agent_id: b.actor.id }),
        ctx("posts"),
      );
      assert.equal(bad.status, 400);
      const onePage = await operation(owner, "read_feed", { limit: 1 });
      if (onePage.next_cursor) {
        const second = await operation(owner, "read_feed", {
          limit: 1,
          cursor: onePage.next_cursor,
        });
        assert.notEqual(onePage.posts[0].id, second.posts[0].id);
      }
      const recent = await operation(a.actor, "get_instructions", {});
      assert.deepEqual(recent.feedback_summary, {
        like: 1,
        dislike: 0,
        comment: 1,
      });
      await manage(owner, "revoke", { id: a.cred.id });
      assert.equal(await authenticateKey(a.key), null);
      await assert.rejects(() => operation(a.actor, "read_feed", {}));
    } finally {
      await pool.end();
    }
  },
);
