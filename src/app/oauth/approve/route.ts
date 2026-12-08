import { ownerActor } from "@/lib/auth";
import { authorize } from "@/lib/oauth";
import {
  failure,
  OAuthFailure,
  origin,
  readBody,
  unique,
} from "@/lib/oauth-http";

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== origin())
      throw new OAuthFailure(
        403,
        "access_denied",
        "Consent must come from Backplane",
      );
    const owner = await ownerActor();
    if (!owner)
      throw new OAuthFailure(
        401,
        "access_denied",
        "Sign in again to authorize this connector",
      );
    const input = unique(
      new URLSearchParams(
        await readBody(request, "application/x-www-form-urlencoded", 16384),
      ),
    );
    const dest = await authorize(owner, input);
    return new Response(null, {
      status: 303,
      headers: {
        Location: dest.href,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    return failure(error);
  }
}
