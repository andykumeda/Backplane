import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { cookieOptions, loginCookie, required } from "@/lib/auth";
import { returnPath } from "@/lib/owner-session";

export function GET(request: Request) {
  const origin = required("APP_ORIGIN");
  if (process.env.OWNER_GOOGLE_ENABLED !== "true")
    return NextResponse.redirect(new URL("/login?error=setup", origin));
  const verifier = randomBytes(48).toString("base64url");
  const auth = new URL(required("AUTH_PUBLIC_URL") + "/authorize");
  auth.search = new URLSearchParams({
    provider: "google",
    redirect_to: origin + "/auth/callback",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "s256",
  }).toString();
  const res = NextResponse.redirect(auth);
  res.cookies.set(
    loginCookie,
    JSON.stringify({
      verifier,
      next: returnPath(new URL(request.url).searchParams.get("next")),
    }),
    { ...cookieOptions(), maxAge: 600 },
  );
  return res;
}
