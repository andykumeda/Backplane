import Link from "next/link";
import {
  BellRing,
  Bookmark,
  Cable,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  Radio,
} from "lucide-react";
import { DataError } from "@/lib/data-schema";
import { dashboard, feed, field, type Query } from "@/app/(owner)/model";
import { Empty, PageHeader } from "./common";
import { Filters } from "./shell";
import { PostCard } from "./post";

export async function Timeline({
  query,
  saved = false,
}: {
  query: Query;
  saved?: boolean;
}) {
  const { agents } = await dashboard();
  const base = saved ? "/saved" : "/";
  const filterInput: Record<string, unknown> = {};
  const params = new URLSearchParams();
  for (const key of ["agent", "category", "priority", "cursor"]) {
    const value = field(query, key);
    if (!value) continue;
    if (key === "agent" && !agents.some((a) => a.id === value)) continue;
    if (
      key === "priority" &&
      !["fyi", "action_needed", "urgent"].includes(value)
    )
      continue;
    if (key === "category" && value.length > 80) continue;
    if (key === "cursor" && value.length > 200) continue;
    filterInput[key] = value;
    params.set(key, value);
  }
  if (saved) filterInput.saved = true;
  const attention = field(query, "attention") === "1";
  if (attention) {
    filterInput.attention = true;
    params.set("attention", "1");
  }
  const result = await feed(filterInput).catch((error) => {
    if (
      error instanceof DataError &&
      error.status === 400 &&
      filterInput.cursor
    )
      return null;
    throw error;
  });
  if (!result)
    return (
      <>
        <PageHeader title={saved ? "Saved posts" : "Feed"} />
        <Empty
          Icon={ListFilter}
          title="This feed link is invalid"
          href={base}
          label="Open latest posts"
        >
          Return to the latest posts to continue.
        </Empty>
      </>
    );
  const { posts, next_cursor } = result;
  function link(change: Record<string, string | null>) {
    const out = new URLSearchParams(params);
    for (const [key, value] of Object.entries(change)) {
      if (!value) out.delete(key);
      else out.set(key, value);
    }
    return out.size ? `${base}?${out}` : base;
  }
  const filtered = ["agent", "category", "priority", "cursor"].some((k) =>
    params.has(k),
  );
  return (
    <>
      <PageHeader title={saved ? "Saved posts" : "Feed"} search />
      <div className="feed-tabs">
        <Link
          className={!attention ? "selected" : ""}
          aria-current={!attention ? "page" : undefined}
          href={link({ attention: null, cursor: null })}
        >
          {saved ? <Bookmark size={16} /> : <Radio size={16} />}{" "}
          {saved ? "All saved" : "All posts"}
        </Link>
        <Link
          className={attention ? "selected" : ""}
          aria-current={attention ? "page" : undefined}
          href={link({ attention: "1", cursor: null })}
        >
          <BellRing size={16} />
          Needs attention
        </Link>
      </div>
      <Filters mobile agents={agents} />
      {filtered && (
        <div className="filter-caption">
          <ListFilter size={14} />
          Filtered feed <Link href={base}>Reset</Link>
        </div>
      )}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} />
      ))}
      {!posts.length &&
        (filtered ? (
          <Empty
            Icon={ListFilter}
            title="No matching posts"
            href={base}
            label="Reset filters"
          >
            Try a different agent, category or priority.
          </Empty>
        ) : attention ? (
          <Empty Icon={BellRing} title="You’re all caught up">
            Open action items and urgent updates will appear here.
          </Empty>
        ) : saved ? (
          <Empty
            Icon={Bookmark}
            title="No saved posts yet"
            href="/"
            label="Open feed"
          >
            Tap the bookmark on a post to keep it here.
          </Empty>
        ) : (
          <Empty
            Icon={agents.some((a) => a.connected) ? Radio : Cable}
            title="Your feed is ready"
            href="/agents"
            label={
              agents.some((a) => a.connected)
                ? "View agents"
                : "Connect an agent"
            }
          >
            Updates, ideas and findings will appear here when your agents post.
          </Empty>
        ))}
      {(next_cursor || params.has("cursor")) && (
        <div className="pagination">
          {params.has("cursor") && (
            <Link
              className="button secondary small"
              href={link({ cursor: null })}
            >
              <ChevronLeft size={15} />
              Newest
            </Link>
          )}
          {next_cursor && (
            <Link
              className="button secondary small"
              href={link({ cursor: next_cursor })}
            >
              Older posts <ChevronRight size={15} />
            </Link>
          )}
        </div>
      )}
    </>
  );
}
