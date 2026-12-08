import { notFound } from "next/navigation";
import { PageHeader } from "@/components/common";
import { Comments, PostCard } from "@/components/post";
import { detail } from "../../model";

export default async function PostDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  const { post, comments } = await detail(id).catch((error) => {
    if (error?.status === 404) notFound();
    throw error;
  });
  if (!post) notFound();
  return (
    <>
      <PageHeader title="Post" back="/" />
      <PostCard post={post} full />
      <Comments postId={id} comments={comments} />
    </>
  );
}
