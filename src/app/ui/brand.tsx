import Link from "next/link";

/** The order stands, and the money that comes completes it. Drawn in brand/mark.svg. */
export const Mark = () => (
  <svg viewBox="0 0 100 100" aria-hidden="true">
    <path className="stands" d="M8 94V6H57A30 30 0 0 1 64 65.2A29 29 0 0 0 36 94Z" />
    <path className="rises" d="M42.5 94A22.5 22.5 0 0 1 65 71.5H74L93 94Z" />
  </svg>
);

export const Logo = () => (
  <Link href="/" className="logo">
    <Mark />
    Really Paid
  </Link>
);
