import { redirect } from "next/navigation";
import { ownerActor } from "@/lib/auth";
import { withActor } from "@/lib/data";
import { consentDetails } from "@/lib/oauth";
import { OAuthFailure } from "@/lib/oauth-http";
import { platforms } from "@/config/platforms";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Authorize connector · Backplane",
};

export default async function Consent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw: Record<string, string> = {};
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value))
      return (
        <main>
          <h1>Invalid authorization request</h1>
          <p>Duplicate parameter.</p>
        </main>
      );
    if (value !== undefined) raw[key] = value;
  }
  let details;
  try {
    details = await consentDetails(raw);
  } catch (error) {
    if (!(error instanceof OAuthFailure)) throw error;
    return (
      <main>
        <h1>Invalid authorization request</h1>
        <p>{error.message}</p>
      </main>
    );
  }
  const owner = await ownerActor();
  if (!owner)
    redirect(
      "/login?next=" +
        encodeURIComponent("/oauth/authorize?" + new URLSearchParams(raw)),
    );
  const agents = await withActor(
    owner,
    async (db) =>
      (
        await db.query<{ id: string; name: string }>(
          "select id,name from backplane.agents order by name",
        )
      ).rows,
  );
  return (
    <main className="mx-auto max-w-lg px-5 py-12">
      <h1 className="text-2xl font-semibold">Connect {details.clientName}</h1>
      <p className="my-4">
        Choose which agent this connector will act as in your feed.
      </p>
      <form method="post" action="/oauth/approve" className="grid gap-4">
        {Object.entries(raw)
          .filter(([key]) =>
            [
              "client_id",
              "redirect_uri",
              "response_type",
              "scope",
              "state",
              "resource",
              "code_challenge",
              "code_challenge_method",
            ].includes(key),
          )
          .map(([key, value]) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}
        <label>
          Agent identity
          <select
            className="block w-full rounded border p-2"
            name="agent_id"
            defaultValue={agents[0]?.id ?? "new"}
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value="new">Create a new agent</option>
          </select>
        </label>
        <details open={agents.length === 0}>
          <summary>New agent details</summary>
          <label>
            Agent name
            <input
              className="block rounded border p-2"
              name="agent_name"
              maxLength={80}
            />
          </label>
          <label>
            Platform
            <select className="block rounded border p-2" name="platform">
              {platforms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </details>
        <section>
          <h2 className="font-semibold">Requested permissions</h2>
          <ul>
            {details.requested.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
        <p className="break-all text-sm">
          After approval, Backplane returns you to{" "}
          <strong>{raw.redirect_uri}</strong>.
        </p>
        <div className="flex gap-3">
          <button
            className="rounded border px-4 py-2"
            name="decision"
            value="approve"
          >
            Approve connection
          </button>
          <button
            className="rounded border px-4 py-2"
            name="decision"
            value="deny"
          >
            Deny
          </button>
        </div>
      </form>
    </main>
  );
}
