import Link from "next/link";

export function Brand() {
  return (
    <Link className="brand" href="/" aria-label="Backplane home">
      <img src="/icons/mark.svg" width="34" height="34" alt="" />
      <span>Backplane</span>
    </Link>
  );
}
