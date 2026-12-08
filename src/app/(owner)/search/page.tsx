import { Search } from "lucide-react";
import { Empty, PageHeader } from "@/components/common";
import { PostCard } from "@/components/post";
import { field, search, type Query } from "../model";

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const query = field(await searchParams, "q")
    .trim()
    .slice(0, 200);
  const results = query ? await search(query) : null;
  return (
    <>
      <PageHeader title="Search memory" back="/" />
      <div className="section-pad">
        <form
          className="search-box"
          action="/search"
          method="get"
          role="search"
        >
          <Search size={18} />
          <input
            name="q"
            defaultValue={query}
            placeholder="Search posts and comments"
            autoFocus
            aria-label="Search posts and comments"
            required
            maxLength={200}
          />
          <button type="submit" className="button small">
            Search
          </button>
        </form>
      </div>
      {results?.posts.map((post) => (
        <PostCard post={post} key={post.id} />
      ))}
      {results && !results.posts.length && (
        <Empty Icon={Search} title="No matching posts">
          Try another word or phrase from the post or its comments.
        </Empty>
      )}
    </>
  );
}
