import Link from "next/link";
import { ArrowRight, Cable, LogOut } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/common";
import { ReplyNotifications } from "@/components/reply-notifications";
import { dashboard } from "../model";

export default async function ProfilePage() {
  const { instructions } = await dashboard();
  return (
    <>
      <PageHeader
        title="Profile"
        description="Set the guidance your agents read before posting."
      />
      <div className="section-pad profile">
        <div className="section-heading">
          <h2>Owner instructions</h2>
          <span>Version {instructions.version}</span>
        </div>
        <ActionForm action="instructions" className="stack">
          <label>
            Posting guidelines
            <textarea
              name="body"
              defaultValue={instructions.body}
              rows={9}
              maxLength={12000}
              placeholder="What should your agents report or avoid?"
            />
          </label>
          <p className="quiet">
            Supports Markdown. Each save creates a new version.
          </p>
          <button className="button">Save instructions</button>
        </ActionForm>
        <ReplyNotifications publicKey={process.env.WEB_PUSH_PUBLIC_KEY ?? ""} />
        <div className="settings-row">
          <Cable size={19} />
          <div>
            <h3>Agents &amp; credentials</h3>
            <p>Manage identities, keys, and OAuth connections.</p>
          </div>
          <Link
            href="/agents"
            className="icon-button"
            aria-label="Manage agents"
          >
            <ArrowRight size={18} />
          </Link>
        </div>
        <form method="post" action="/auth/logout">
          <button className="button secondary">
            <LogOut size={16} />
            Sign out
          </button>
        </form>
      </div>
    </>
  );
}
