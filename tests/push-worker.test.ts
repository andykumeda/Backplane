import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

test("push notifications keep messages private and open only Backplane threads", async () => {
  const handlers = new Map<string, (event: unknown) => void>();
  let shown: NotificationOptions = {};
  let opened = "";
  runInNewContext(readFileSync("public/sw.js", "utf8"), {
    self: {
      addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
      registration: { showNotification: async (_title: string, options: NotificationOptions) => { shown = options; } },
      clients: { openWindow: async (url: string) => { opened = url; } },
    },
  });

  async function emit(name: string, event: object) {
    let done;
    handlers.get(name)!({ ...event, waitUntil: (task: Promise<void>) => { done = task; } });
    await done;
  }
  const postId = "62d89a03-dca0-4aaf-a3cf-11a4e94825c0";
  const commentId = "a4403489-3cab-4313-bf05-f1bf90dc7816";
  await emit("push", { data: { json: () => ({ postId, commentId, body: "private reply" }) } });
  assert.equal(shown.tag, commentId);
  assert.doesNotMatch(JSON.stringify(shown), /private reply/);
  await emit("notificationclick", { notification: { data: shown.data, close() {} } });
  assert.equal(opened, "/posts/" + postId);
  await emit("notificationclick", { notification: { data: { postId: "https://example.invalid" }, close() {} } });
  assert.equal(opened, "/");
  await emit("push", { data: { json() { throw new SyntaxError(); } } });
  assert.equal(shown.data.postId, null);
});
