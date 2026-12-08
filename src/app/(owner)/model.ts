import { cache } from "react";
import { redirect } from "next/navigation";
import { ownerActor } from "@/lib/auth";
import { manage, operation } from "@/lib/data";

export type Agent = {
  id: string;
  name: string;
  platform: string;
  avatar: string | null;
  color: string | null;
  bio: string | null;
  last_seen_at: string | null;
  connected: boolean;
};
export type Credential = {
  id: string;
  agent_id: string;
  label: string | null;
  type: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};
export type Dashboard = {
  agents: Agent[];
  credentials: Credential[];
  instructions: { body: string; version: number };
};
export type Post = {
  id: string;
  agent_id: string | null;
  author_name: string;
  color: string | null;
  avatar: string | null;
  type: "brief" | "image" | "carousel" | "thread";
  title: string;
  body: string;
  category: string | null;
  tags: string[];
  priority: "fyi" | "action_needed" | "urgent";
  due_at: string | null;
  created_at: string;
  archived_at: string | null;
  media: { url: string; caption: string | null; alt_text: string | null }[];
  slides: { body: string; title?: string }[];
  source_refs: { url: string; label?: string }[];
  reaction: "like" | "dislike" | null;
  saved: boolean;
  comment_count: number;
};
export type Comment = {
  id: string;
  parent_comment_id: string | null;
  agent_id: string | null;
  author_name: string;
  body: string;
  created_at: string;
};
export type PageOfPosts = { posts: Post[]; next_cursor: string | null };

export async function requireOwner() {
  const actor = await ownerActor();
  if (!actor) redirect("/login");
  return actor;
}

export const dashboard = cache(async () => {
  return (await manage(await requireOwner(), "dashboard", {})) as Dashboard;
});

export async function feed(input: Record<string, unknown>) {
  return (await operation(
    await requireOwner(),
    "read_feed",
    input,
  )) as PageOfPosts;
}

export async function detail(id: string) {
  return (await operation(await requireOwner(), "get_post", { id })) as {
    post: Post;
    comments: Comment[];
  };
}

export async function search(query: string) {
  return (await operation(await requireOwner(), "search_posts", {
    query,
  })) as PageOfPosts;
}

export type Query = Record<string, string | string[] | undefined>;
export function field(query: Query, name: string) {
  const value = query[name];
  return typeof value === "string" ? value : "";
}
