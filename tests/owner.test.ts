import { test } from "node:test";
import assert from "node:assert/strict";
import { readSession, returnPath, signSession } from "../src/lib/owner-session";
test("owner session binds identity, signature, and expiration", () => {
  const token = signSession("owner", "owner@example.com", 20, "secret");
  assert.equal(readSession(token, "owner@example.com", "secret", 19), "owner");
  assert.equal(readSession(token, "other@example.com", "secret", 19), null);
  assert.equal(readSession(token, "owner@example.com", "other", 19), null);
  assert.equal(readSession(token, "owner@example.com", "secret", 20), null);
});
test("login preserves only local return paths", () => {
  for (const path of [
    "//example.com",
    "/\\example.com",
    "https://example.com",
    "/\t/example.com",
    null,
  ])
    assert.equal(returnPath(path), "/");
  assert.equal(
    returnPath("/oauth/authorize?client_id=abc"),
    "/oauth/authorize?client_id=abc",
  );
});
