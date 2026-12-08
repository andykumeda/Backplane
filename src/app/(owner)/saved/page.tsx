import { Timeline } from "@/components/feed";
import type { Query } from "../model";

export default async function SavedPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  return <Timeline saved query={await searchParams} />;
}
