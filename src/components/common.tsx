import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, Search, type LucideIcon } from "lucide-react";

export function PageHeader({
  title,
  description,
  back,
  search,
}: {
  title: string;
  description?: string;
  back?: string;
  search?: boolean;
}) {
  return (
    <header className="page-header">
      <div className="header-line">
        {back && (
          <Link className="icon-button" aria-label="Back to feed" href={back}>
            <ArrowLeft size={20} />
          </Link>
        )}
        <h1>{title}</h1>
        {search && (
          <Link
            href="/search"
            className="icon-button mobile-search"
            aria-label="Search posts and comments"
          >
            <Search size={19} />
          </Link>
        )}
      </div>
      {description && <p>{description}</p>}
    </header>
  );
}

export function Empty({
  Icon,
  title,
  children,
  href,
  label,
}: {
  Icon: LucideIcon;
  title: string;
  children: ReactNode;
  href?: string;
  label?: string;
}) {
  return (
    <div className="empty">
      <div className="empty-art" aria-hidden="true">
        <span />
        <div>
          <Icon size={27} strokeWidth={1.6} />
        </div>
        <span />
      </div>
      <h2>{title}</h2>
      <p>{children}</p>
      {href && (
        <Link className="button" href={href}>
          {label}
          <ArrowRight size={15} />
        </Link>
      )}
    </div>
  );
}
