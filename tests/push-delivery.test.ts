import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";

test("push delivery sends thread IDs and handles provider retry and expiration", async () => {
  const { dispatchOne } = await import("../deploy/push-replies.mjs");
  const config = { hosts: "push.example", retrySeconds: 10, ttlSeconds: 120 };
  const job = {
    comment_id: randomUUID(), post_id: randomUUID(), endpoint: "https://push.example/device",
    ttl: 60, p256dh: "public-key", auth: "subscription-secret",
  };
  const calls: { sql: string; args?: unknown[] }[] = [];
  const db = {
    async query(sql: string, args?: unknown[]) {
      calls.push({ sql, args });
      return { rows: sql.includes("SKIP LOCKED") ? [job] : [] };
    },
  };
  let payloadSent = "";
  let topicSent = "";
  await dispatchOne(db, config, async (_target: object, payload: string, options: { topic: string }) => {
    payloadSent = payload;
    topicSent = options.topic;
  });
  assert.deepEqual(JSON.parse(payloadSent), { postId: job.post_id, commentId: job.comment_id });
  assert.equal(topicSent, job.comment_id.replaceAll("-", ""));
  assert.ok(calls.some(({ sql }) => sql.startsWith("DELETE FROM backplane.push_deliveries")));
  calls.length = 0;
  await dispatchOne(db, config, async () => { throw { statusCode: 429, headers: {"retry-after": "41"} }; });
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith("UPDATE"))?.args, [job.comment_id, job.endpoint, 41]);
  calls.length = 0;
  await dispatchOne(db, config, async () => { throw { statusCode: 410 }; });
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith("DELETE FROM backplane.push_subscriptions"))?.args, [job.endpoint, job.p256dh, job.auth]);
});
