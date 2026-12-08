import { cookies } from "next/headers";
import type { Actor } from "./data";
import { readSession } from "./owner-session";

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error("Missing configuration: " + name);
  return value;
}
export const sessionCookie = "backplane_owner";
export const loginCookie = "backplane_login";
export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: new URL(required("APP_ORIGIN")).protocol === "https:",
    path: "/",
  };
}
export async function ownerActor(): Promise<Actor | null> {
  const token = (await cookies()).get(sessionCookie)?.value;
  if (!token) return null;
  const id = readSession(
    token,
    required("OWNER_EMAIL").toLowerCase(),
    required("SESSION_SECRET"),
  );
  return id ? { kind: "owner", id, scopes: [] } : null;
}
