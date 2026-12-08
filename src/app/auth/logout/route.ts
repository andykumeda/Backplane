import { NextResponse } from "next/server";
import { required, sessionCookie } from "@/lib/auth";
export function POST(request: Request) {
  const origin = required("APP_ORIGIN");
  if (request.headers.get("origin") !== origin)
    return new Response(null, { status: 403 });
  const res = NextResponse.redirect(new URL("/login", origin), 303);
  res.cookies.delete(sessionCookie);
  return res;
}
