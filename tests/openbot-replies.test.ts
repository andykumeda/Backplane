import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
test("OpenBot dispatch targets the selected agent and uses stable, validated reply references", async () => {
  const { deliverPending } = await import("../deploy/openbot-replies.mjs");
  const post_id = randomUUID(),
    comment_id = randomUUID();
  const calls: string[][] = [];
  const run = async (_cmd: string, args: string[]) => {
    calls.push(args);
  };
  for (let i = 0; i < 2; i++)
    await deliverPending(
      [{ post_id, comment_id }],
      "test-agent",
      "cli.mjs",
      run as any,
    );
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0][2], "test-agent");
  assert.equal(calls[0][calls[0].indexOf("--id") + 1], comment_id);
  await assert.rejects(
    deliverPending(
      [{ post_id, comment_id: "invalid" }],
      "test-agent",
      "cli.mjs",
      run as any,
    ),
  );
  assert.equal(calls.length, 2);
});
