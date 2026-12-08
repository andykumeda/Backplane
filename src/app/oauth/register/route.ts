import { register } from "@/lib/oauth";
import { failure, json, OAuthFailure, readBody } from "@/lib/oauth-http";

export async function POST(request: Request) {
  try {
    const raw = await readBody(request, "application/json", 16384);
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      throw new OAuthFailure(400, "invalid_client_metadata");
    }
    return json(await register(input), 201);
  } catch (error) {
    return failure(error);
  }
}
