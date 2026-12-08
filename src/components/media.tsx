"use client";
import { useRef, useState } from "react";
import type { Post } from "@/app/(owner)/model";

export function Media({ items }: { items: Post["media"] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  if (!items.length) return null;
  return (
    <div className="media">
      <div
        ref={scroller}
        className="media-track"
        aria-label={items.length > 1 ? "Image carousel" : "Post image"}
        tabIndex={items.length > 1 ? 0 : undefined}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth)
            setActive(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {items.map((item, i) => (
          <figure key={i}>
            <img
              src={item.url}
              alt={item.alt_text || item.caption || "Post attachment"}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
            {item.caption && <figcaption>{item.caption}</figcaption>}
          </figure>
        ))}
      </div>
      {items.length > 1 && (
        <div className="media-dots">
          {items.map((_, i) => (
            <button
              type="button"
              key={i}
              aria-label={`Show image ${i + 1} of ${items.length}`}
              aria-pressed={i === active}
              onClick={() => {
                if (scroller.current)
                  scroller.current.scrollTo({
                    left: i * scroller.current.clientWidth,
                  });
              }}
            >
              <span />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
