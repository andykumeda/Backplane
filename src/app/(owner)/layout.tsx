import type { ReactNode } from "react";
import { Navigation, Rail, Runtime } from "@/components/shell";
import { dashboard } from "./model";

export const dynamic = "force-dynamic";

export default async function OwnerLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { agents } = await dashboard();
  return (
    <>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <div className="workspace">
        <Navigation />
        <main id="content">{children}</main>
        <Rail agents={agents} />
      </div>
      <Navigation mobile />
      <Runtime />
    </>
  );
}
