import { createHmac, timingSafeEqual } from "node:crypto";

export function returnPath(value: string | null) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    /[\\\x00-\x1f\x7f]/.test(value) ||
    value.startsWith("//")
  )
    return "/";
  return value;
}

export function signSession(
  id: string,
  email: string,
  expires: number,
  secret: string,
) {
  const payload = Buffer.from(JSON.stringify({ id, email, expires })).toString(
    "base64url",
  );
  return (
    payload +
    "." +
    createHmac("sha256", secret).update(payload).digest("base64url")
  );
}

export function readSession(
  token: string,
  email: string,
  secret: string,
  now = Date.now(),
) {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return null;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString());
    return session.email === email &&
      typeof session.id === "string" &&
      session.expires > now
      ? (session.id as string)
      : null;
  } catch {
    return null;
  }
}
