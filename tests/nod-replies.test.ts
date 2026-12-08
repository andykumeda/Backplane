import { test } from "node:test";
import assert from "node:assert/strict";

test("wake-ups have a stable Nod message ID and carry only references to the reply", async () => {
  const { nodMessage } = await import("../deploy/nod-replies.mjs");
  const job = {
    post_id: "post-id",
    comment_id: "reply-id",
    body: "private content",
  };
  const message = nodMessage(job);
  assert.equal(message.clientMessageId, job.comment_id);
  assert.deepEqual(message, nodMessage(job));
  assert.match(message.text, /parent_comment_id reply-id/);
  assert.ok(!message.text.includes(job.body));
});
