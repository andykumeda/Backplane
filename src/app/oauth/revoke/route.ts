import { revoke } from "@/lib/oauth";
import { failure, json, readBody, unique } from "@/lib/oauth-http";

export async function POST(request: Request) {
  try {
    const body = unique(
      new URLSearchParams(
        await readBody(request, "application/x-www-form-urlencoded", 16384),
      ),
    );
    const result = await revoke(request, body);
    return json(result ?? {});
  } catch (error) {
    return failure(error);
  }
}
