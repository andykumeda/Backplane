import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export class OAuthFailure extends Error {
  constructor(
    readonly status: number,
    readonly error: string,
    description?: string,
  ) {
    super(description ?? error);
  }
}

export function origin() {
  const url = new URL(process.env.APP_ORIGIN!);
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
  ) {
    throw new Error("APP_ORIGIN must use HTTPS or loopback HTTP");
  }
  return url.origin;
}

export const resource = () => origin() + "/mcp";
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
export const matches = (value: string, hash: string) =>
  hash.length === 64 &&
  timingSafeEqual(Buffer.from(digest(value)), Buffer.from(hash));

export function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

export function failure(error: unknown) {
  if (error instanceof OAuthFailure)
    return json(
      { error: error.error, error_description: error.message },
      error.status,
    );
  return json({ error: "server_error" }, 500);
}

export function unique(params: URLSearchParams) {
  const result: Record<string, string> = Object.create(null);
  for (const [key, value] of params) {
    if (Object.hasOwn(result, key))
      throw new OAuthFailure(400, "invalid_request", "Duplicate parameter");
    result[key] = value;
  }
  return result;
}

export async function readBody(
  request: Request,
  type: string,
  maxBytes: number,
) {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    type
  )
    throw new OAuthFailure(415, "invalid_request", "Unsupported content type");
  const reader = request.body?.getReader();
  if (!reader)
    throw new OAuthFailure(400, "invalid_request", "Missing request body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        throw new OAuthFailure(
          413,
          "invalid_request",
          "Request body is too large",
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function validCallback(value: string) {
  try {
    const url = new URL(value);
    return (
      !url.hash &&
      !url.username &&
      !url.password &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
