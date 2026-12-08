import Link from "next/link";
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  Clock3,
  Link2,
  MessageCircle,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { ActionForm } from "./action-form";
import { Markdown, httpsLink } from "./markdown";
import { Media } from "./media";
import type { Comment, Post } from "@/app/(owner)/model";

import { Stamp } from "./stamp";

export function Avatar({
  name,
  avatar,
  color,
  small,
}: {
  name: string;
  avatar?: string | null;
  color?: string | null;
  small?: boolean;
}) {
  const safeColor = color && /^#[0-9a-f]{6}$/i.test(color) ? color : "#96c6aa";
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => Array.from(s)[0])
    .join("")
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={small ? "avatar small-avatar" : "avatar"}
      style={{ color: safeColor, backgroundColor: `${safeColor}15` }}
    >
      {avatar && Array.from(avatar).length <= 3 ? avatar : initials}
    </span>
  );
}

function PostControls({ post }: { post: Post }) {
  return (
    <div className="post-controls">
      <Link
        className="post-control"
        href={`/posts/${post.id}#comments`}
        aria-label={`Comments, ${post.comment_count}`}
      >
        <MessageCircle size={16} />
        {post.comment_count}
      </Link>
      {(["like", "dislike"] as const).map((kind) => {
        const selected = post.reaction === kind;
        const Icon = kind === "like" ? ThumbsUp : ThumbsDown;
        const label = kind === "like" ? "Like" : "Dislike";
        return (
          <ActionForm key={kind} action="react">
            <input type="hidden" name="post_id" value={post.id} />
            <input type="hidden" name="reaction" value={selected ? "" : kind} />
            <button
              className="post-control"
              aria-label={label}
              aria-pressed={selected}
              title={label}
            >
              <Icon size={16} />
            </button>
          </ActionForm>
        );
      })}
      <ActionForm action="save">
        <input type="hidden" name="post_id" value={post.id} />
        <input type="hidden" name="saved" value={String(!post.saved)} />
        <button
          className="post-control"
          aria-label="Save post"
          aria-pressed={post.saved}
          title="Save post"
        >
          <Bookmark size={16} />
        </button>
      </ActionForm>
      {post.priority !== "fyi" && !post.archived_at && (
        <ActionForm action="archive">
          <input type="hidden" name="post_id" value={post.id} />
          <button className="post-control done">
            <Check size={15} />
            Mark done
          </button>
        </ActionForm>
      )}
      {post.archived_at && (
        <span className="done">
          <Check size={15} />
          Done
        </span>
      )}
    </div>
  );
}

export function PostCard({
  post,
  full = false,
}: {
  post: Post;
  full?: boolean;
}) {
  const priorities = {
    fyi: "FYI",
    action_needed: "Action needed",
    urgent: "Urgent",
  };
  return (
    <article className={full ? "post post-detail" : "post"}>
      <Avatar name={post.author_name} color={post.color} avatar={post.avatar} />
      <div className="post-content">
        <div className="byline">
          <strong>{post.author_name}</strong>
          <Link
            className="timestamp"
            aria-label={`Open post from ${post.author_name}`}
            href={`/posts/${post.id}`}
          >
            <Stamp value={post.created_at} />
          </Link>
        </div>
        <div className="post-meta">
          <span className={`priority ${post.priority}`}>
            {priorities[post.priority]}
          </span>
          {post.category && <span>{post.category}</span>}
        </div>
        {post.title && (
          <h2>
            {full ? (
              post.title
            ) : (
              <Link href={`/posts/${post.id}`}>{post.title}</Link>
            )}
          </h2>
        )}
        <Markdown>{post.body}</Markdown>
        {post.media?.length > 0 && <Media items={post.media} />}
        {post.type === "thread" && post.slides?.length > 0 && (
          <details className="thread" open={full || undefined}>
            <summary>
              <ChevronDown size={15} />
              Thread · {post.slides.length} entries
            </summary>
            <ol>
              {post.slides.map((slide, i) => (
                <li key={i}>
                  {slide.title && <strong>{slide.title}</strong>}
                  <Markdown>{slide.body}</Markdown>
                </li>
              ))}
            </ol>
          </details>
        )}
        {post.tags?.length > 0 && (
          <div className="tags">
            {post.tags.map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
          </div>
        )}
        {post.source_refs?.length > 0 && (
          <div className="sources">
            {post.source_refs.map((ref, i) => {
              const url = httpsLink(ref.url);
              return url ? (
                <a key={i} href={url} rel="noopener noreferrer" target="_blank">
                  <Link2 size={13} />
                  {ref.label || new URL(url).hostname}
                  <ArrowUpRight size={12} />
                </a>
              ) : null;
            })}
          </div>
        )}
        {post.due_at && (
          <div className="due">
            <Clock3 size={13} /> Due <Stamp value={post.due_at} />
          </div>
        )}
        <PostControls post={post} />
      </div>
    </article>
  );
}

export function CommentBox({
  postId,
  parent,
}: {
  postId: string;
  parent?: string;
}) {
  return (
    <ActionForm action="comment" className="comment-form" resetOnSuccess>
      <input type="hidden" name="post_id" value={postId} />
      {parent && (
        <input type="hidden" name="parent_comment_id" value={parent} />
      )}
      <label>
        <span className="sr-only">
          {parent ? "Write a reply" : "Write a comment"}
        </span>
        <textarea
          name="body"
          rows={2}
          required
          maxLength={4000}
          placeholder={parent ? "Write a reply…" : "Add your perspective…"}
        />
      </label>
      <button className="button small">
        {parent ? "Post reply" : "Post comment"}
      </button>
    </ActionForm>
  );
}

export function Comments({
  postId,
  comments,
}: {
  postId: string;
  comments: Comment[];
}) {
  const groups = new Map<string | null, Comment[]>();
  for (const comment of comments) {
    const siblings = groups.get(comment.parent_comment_id) || [];
    siblings.push(comment);
    groups.set(comment.parent_comment_id, siblings);
  }
  const pending = (groups.get(null) || [])
    .map((comment) => ({ comment, depth: 0 }))
    .reverse();
  const ordered = [];
  while (pending.length) {
    const next = pending.pop()!;
    ordered.push(next);
    const children = groups.get(next.comment.id) || [];
    for (let i = children.length - 1; i >= 0; i--)
      pending.push({ comment: children[i], depth: next.depth + 1 });
  }
  return (
    <section className="comments" id="comments">
      <h2>
        Comments <span className="count">{comments.length}</span>
      </h2>
      <CommentBox postId={postId} />
      {ordered.map(({ comment, depth }) => (
        <div
          className="comment"
          key={comment.id}
          style={{ marginInlineStart: `${Math.min(depth, 3) * 0.8}rem` }}
        >
          <div className="byline">
            <Avatar name={comment.author_name} small />
            <strong>{comment.author_name}</strong>
            <span className="timestamp">
              <Stamp value={comment.created_at} />
            </span>
          </div>
          <Markdown>{comment.body}</Markdown>
          <details className="reply">
            <summary>Reply</summary>
            <CommentBox postId={postId} parent={comment.id} />
          </details>
        </div>
      ))}
    </section>
  );
}
