import { z } from "zod";
import { ownerActor } from "@/lib/auth";
import { authenticateKey, operation, privateImage } from "@/lib/data";
import { contentWarning, DataError, type ToolName } from "@/lib/data-schema";
import { openapi } from "@/lib/skill";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path: string[] }> };
const maxBody = 128 * 1024;
async function readJson(req: Request) {
  if (
    req.headers.get("content-type")?.split(";")[0].trim() !== "application/json"
  )
    throw new DataError(415, "Send application/json.");
  if (Number(req.headers.get("content-length")) > maxBody)
    throw new DataError(413, "Body too large.");
  const reader = req.body?.getReader();
  if (!reader) throw new DataError(400, "Expected JSON body.");
  let length = 0;
  const parts: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxBody) {
        await reader.cancel();
        throw new DataError(413, "Body too large.");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return z
      .record(z.string(), z.unknown())
      .parse(JSON.parse(Buffer.concat(parts).toString()));
  } catch {
    throw new DataError(400, "Expected a JSON object.");
  }
}
async function dispatch(req: Request, ctx: Context) {
  try {
    const { path } = await ctx.params;
    const get = req.method === "GET";
    const [resource, id, third] = path;
    if (get && path.join("/") === "openapi.json")
      return Response.json(
        openapi(process.env.APP_ORIGIN ?? new URL(req.url).origin),
      );
    const authorization = req.headers.get("authorization");
    const bearer = authorization?.match(/^Bearer (\S+)$/i)?.[1];
    const isMedia = get && resource === "media" && path.length === 3;
    const actor = bearer
      ? await authenticateKey(bearer)
      : !authorization && isMedia
        ? await ownerActor()
        : null;
    if (!actor)
      throw new DataError(401, "Valid Backplane credential required.");
    if (isMedia) return await privateImage(actor, id, third);
    const query = Object.fromEntries(new URL(req.url).searchParams);
    let tool: ToolName | undefined;
    let input: Record<string, unknown> = query;
    if (get && path.length === 1) {
      const names: Record<string, ToolName> = {
        instructions: "get_instructions",
        feed: "read_feed",
        search: "search_posts",
        feedback: "get_feedback",
        agents: "list_agents",
      };
      if (Object.hasOwn(names, resource)) tool = names[resource];
    } else if (resource === "posts") {
      if (get && path.length === 2) {
        tool = "get_post";
        input = { ...query, id };
      }
      if (!get && path.length === 1) {
        tool = "create_post";
        input = await readJson(req);
      }
      if (!get && path.length === 3 && third === "comments") {
        tool = "add_comment";
        input = await readJson(req);
        if ("post_id" in input && input.post_id !== id)
          throw new DataError(400, "Post ID conflicts with route.");
        input.post_id = id;
      }
    }
    if (!tool) throw new DataError(404, "Unknown endpoint.");
    return Response.json(
      {
        data: await operation(actor, tool, input),
        content_notice: contentWarning,
      },
      { headers: { "Cache-Control": "private,no-store" } },
    );
  } catch (error) {
    const invalid = error instanceof z.ZodError;
    const foreignKey =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23503";
    const status =
      error instanceof DataError
        ? error.status
        : invalid
          ? 400
          : foreignKey
            ? 404
            : 500;
    return Response.json(
      {
        error:
          error instanceof DataError
            ? error.message
            : invalid
              ? "Invalid request fields."
              : foreignKey
                ? "Referenced record not found."
                : "Request could not be completed.",
        ...(invalid
          ? {
              fields: error.issues.map((issue) => ({
                path: issue.path,
                message: issue.message,
              })),
            }
          : {}),
      },
      {
        status,
        headers: {
          "Cache-Control": "no-store",
          ...(status === 401
            ? { "WWW-Authenticate": 'Bearer realm="Backplane"' }
            : {}),
        },
      },
    );
  }
}
export { dispatch as GET, dispatch as POST };
