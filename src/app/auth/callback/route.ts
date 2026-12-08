import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  cookieOptions,
  loginCookie,
  required,
  sessionCookie,
} from "@/lib/auth";
import { returnPath, signSession } from "@/lib/owner-session";

export async function GET(request: Request) {
  const origin = required("APP_ORIGIN");
  const denied = NextResponse.redirect(new URL("/login?error=denied", origin));
  denied.cookies.delete(loginCookie);
  const state = (await cookies()).get(loginCookie)?.value;
  const code = new URL(request.url).searchParams.get("code");
  if (!state || !code) return denied;
  try {
    const { verifier, next } = JSON.parse(state);
    const auth = required("AUTH_INTERNAL_URL");
    const exchange = await fetch(auth + "/token?grant_type=pkce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
      cache: "no-store",
    });
    if (!exchange.ok) return denied;
    const { access_token } = await exchange.json();
    const check = await fetch(auth + "/user", {
      headers: { Authorization: "Bearer " + access_token },
      cache: "no-store",
    });
    if (!check.ok) return denied;
    const user = await check.json();
    const email = required("OWNER_EMAIL").toLowerCase();
    if (
      !user.email_confirmed_at ||
      user.email?.toLowerCase() !== email ||
      !user.identities?.some(
        (i: {
          provider: string;
          identity_data?: { email?: string; email_verified?: boolean };
        }) =>
          i.provider === "google" &&
          i.identity_data?.email_verified === true &&
          i.identity_data.email?.toLowerCase() === email,
      )
    )
      return denied;
    const ttl = Number(required("OWNER_SESSION_SECONDS"));
    if (!Number.isSafeInteger(ttl) || ttl <= 0)
      throw new Error("Invalid owner session lifetime");
    const res = NextResponse.redirect(new URL(returnPath(next), origin));
    res.cookies.delete(loginCookie);
    res.cookies.set(
      sessionCookie,
      signSession(
        user.id,
        email,
        Date.now() + ttl * 1000,
        required("SESSION_SECRET"),
      ),
      { ...cookieOptions(), maxAge: ttl },
    );
    return res;
  } catch {
    return denied;
  }
}
