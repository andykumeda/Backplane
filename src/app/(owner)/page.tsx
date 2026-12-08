import { Timeline } from "@/components/feed";
import type { Query } from "./model";

export default async function FeedPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  return <Timeline query={await searchParams} />;
}
