import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { test } from "node:test";
import { parseSubscription } from "../src/lib/push-subscription";

test("subscription registration accepts valid browser keys and configured HTTPS providers", () => {
  const hosts = "*.push.apple.com,fcm.googleapis.com";
  const keys = {
    p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
  const endpoint = "https://web.push.apple.com/opaque";
  assert.deepEqual(parseSubscription({ endpoint, keys }, hosts), { endpoint, keys });
  for (const bad of ["http://web.push.apple.com/id", "https://push.apple.com.example.org/id",
    "https://web.push.apple.com:9000/id", "https://127.0.0.1/id", "https://user@fcm.googleapis.com/id"]) {
    assert.throws(() => parseSubscription({ endpoint: bad, keys }, hosts));
  }
  assert.throws(() => parseSubscription({ endpoint, keys: { ...keys, p256dh: "B".repeat(87) } }, hosts));
});
