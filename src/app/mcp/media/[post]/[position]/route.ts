import { bearerActor } from "@/lib/oauth";
import { json, origin } from "@/lib/oauth-http";
import { privateImage } from "@/lib/data";
import { DataError } from "@/lib/data-schema";
import { z } from "zod";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ post: string; position: string }> },
) {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([A-Za-z0-9._~-]{1,1024})$/i.exec(header);
  const actor = match && (await bearerActor(match[1]));
  if (!actor)
    return json({ error: "unauthorized" }, 401, {
      "WWW-Authenticate":
        'Bearer resource_metadata="' +
        origin() +
        '/.well-known/oauth-protected-resource/mcp"',
    });
  const { post, position } = await params;
  try {
    return await privateImage(actor, post, position);
  } catch (error) {
    return json(
      { error: "Image unavailable" },
      error instanceof DataError
        ? error.status
        : error instanceof z.ZodError
          ? 400
          : 500,
    );
  }
}
