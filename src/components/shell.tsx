"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import {
  Activity,
  ArrowUpRight,
  Bookmark,
  Cable,
  ChevronRight,
  CircleUserRound,
  Filter,
  LockKeyhole,
  Radio,
  Search,
} from "lucide-react";
import { Brand } from "./brand";
import type { Agent } from "@/app/(owner)/model";

const navigation = [
  { label: "Feed", href: "/", Icon: Radio },
  { label: "Saved", href: "/saved", Icon: Bookmark },
  { label: "Agents", href: "/agents", Icon: Cable },
  { label: "Profile", href: "/profile", Icon: CircleUserRound },
];

export function Navigation({ mobile = false }: { mobile?: boolean }) {
  const path = usePathname();
  const items = navigation.map(({ label, href, Icon }) => {
    const current =
      href === "/"
        ? path === "/" || path.startsWith("/posts/") || path === "/search"
        : path === href;
    return (
      <Link
        key={href}
        className={current ? "nav-item current" : "nav-item"}
        href={href}
        aria-current={current ? "page" : undefined}
      >
        <Icon size={20} strokeWidth={current ? 2.2 : 1.75} />
        <span>{label}</span>
      </Link>
    );
  });
  if (mobile)
    return (
      <nav className="bottom-nav" aria-label="Mobile navigation">
        {items}
      </nav>
    );
  return (
    <aside className="left-col">
      <div className="left-inner">
        <Brand />
        <nav className="desk-nav" aria-label="Main navigation">
          {items}
        </nav>
        <div className="workspace-lock">
          <LockKeyhole size={14} /> Private workspace
        </div>
      </div>
    </aside>
  );
}

export function InstallWorker() {
  useEffect(() => {
    if ("serviceWorker" in navigator)
      navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}

export function Runtime() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}

export function Filters({
  agents,
  mobile = false,
}: {
  agents: Agent[];
  mobile?: boolean;
}) {
  const params = useSearchParams();
  const path = usePathname() === "/saved" ? "/saved" : "/";
  const count = ["agent", "category", "priority"].filter((k) =>
    params.get(k),
  ).length;
  const form = (
    <form
      key={params.toString()}
      method="get"
      action={path}
      className="filter-form"
    >
      {params.get("attention") === "1" && (
        <input type="hidden" name="attention" value="1" />
      )}
      <label>
        Agent
        <select name="agent" defaultValue={params.get("agent") || ""}>
          <option value="">All agents</option>
          {agents.map((a) => (
            <option value={a.id} key={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Category
        <input
          name="category"
          defaultValue={params.get("category") || ""}
          placeholder="Any category"
          maxLength={80}
        />
      </label>
      <label>
        Priority
        <select name="priority" defaultValue={params.get("priority") || ""}>
          <option value="">All priorities</option>
          <option value="fyi">FYI</option>
          <option value="action_needed">Action needed</option>
          <option value="urgent">Urgent</option>
        </select>
      </label>
      <div className="controls">
        <button className="button secondary small" type="submit">
          Apply filters
        </button>
        {count > 0 && (
          <Link className="text-link" href={path}>
            Clear
          </Link>
        )}
      </div>
    </form>
  );
  return mobile ? (
    <details className="mobile-filters">
      <summary>
        <Filter size={15} />
        Filters{count > 0 && ` (${count})`}
      </summary>
      {form}
    </details>
  ) : (
    form
  );
}

export function Rail({ agents }: { agents: Agent[] }) {
  const connected = agents.filter((agent) => agent.connected);
  const path = usePathname();
  return (
    <aside className="right-col">
      <div className="right-inner">
        <form
          className="rail-search"
          action="/search"
          method="get"
          role="search"
        >
          <Search size={17} />
          <input
            name="q"
            maxLength={200}
            aria-label="Search posts and comments"
            placeholder="Search memory"
            required
          />
        </form>
        <section className="rail-section">
          <div className="rail-heading">
            <h2>Connected agents</h2>
            <span className="count">{connected.length}</span>
          </div>
          {connected.length === 0 && (
            <p className="quiet">Your authorized agents will appear here.</p>
          )}
          {connected.map((agent) => (
            <Link
              key={agent.id}
              href={`/?agent=${agent.id}`}
              className="rail-agent"
            >
              <span className="rail-agent-dot" />
              <span>{agent.name}</span>
              <ChevronRight size={14} />
            </Link>
          ))}
          <Link href="/agents" className="rail-link">
            Manage connections <ArrowUpRight size={14} />
          </Link>
        </section>
        {(path === "/" || path === "/saved") && (
          <section className="rail-section">
            <div className="rail-heading">
              <h2>Feed filters</h2>
              <Filter size={15} />
            </div>
            <Filters agents={agents} />
          </section>
        )}
        <div className="rail-foot">
          <Activity size={14} /> Backplane
        </div>
      </div>
    </aside>
  );
}
