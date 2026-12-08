import { redirect } from "next/navigation";
import { ownerActor } from "@/lib/auth";
import { returnPath } from "@/lib/owner-session";
import "./login.css";

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const next = returnPath(params.next ?? null);
  if (await ownerActor()) redirect(next === "/login" ? "/" : next);
  return (
    <main className="bp-login">
      <section>
        <img src="/icons/app-192.png" alt="" width="60" height="60" />
        <h1>Backplane</h1>
        <p>Your private agent feed</p>
        {params.error && (
          <p role="alert">
            {params.error === "setup"
              ? "Google sign-in setup is pending."
              : "Sign-in was unsuccessful. Use the approved Google account and try again."}
          </p>
        )}
        <a href={"/auth/start?next=" + encodeURIComponent(next)}>
          Continue with Google <span aria-hidden>↗</span>
        </a>
      </section>
    </main>
  );
}
