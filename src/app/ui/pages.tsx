import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { COUNTED, lastPage, offered, PAGE } from "../../core/pages.ts";

const count = (n: number) => n.toLocaleString("en-GB");

/** Turns the pages of a long list, and says which part of it this is. Nothing for a short one. */
export function Pages({
  at,
  query,
  page,
  total,
  what,
}: {
  at: string;
  /** What the list is narrowed to, kept from page to page. */
  query?: URLSearchParams | undefined;
  page: number;
  total: number;
  what: string;
}) {
  const last = lastPage(total);
  if (last === 1) return null;
  const to = (n: number) => {
    const next = new URLSearchParams(query);
    if (n > 1) next.set("page", String(n));
    return next.size ? `${at}?${next}` : at;
  };
  const many = total > COUNTED ? `more than ${count(COUNTED)}` : count(total);
  const turn = (n: number, name: string, Icon: typeof ChevronLeft) =>
    n >= 1 && n <= last ? (
      <Link href={to(n)} className="turn" aria-label={name}>
        <Icon size={20} aria-hidden="true" />
      </Link>
    ) : (
      <span className="turn">
        <Icon size={20} aria-hidden="true" />
      </span>
    );
  return (
    <nav className="pages" aria-label={`Pages of ${what}`}>
      <p className="soft">
        {count((page - 1) * PAGE + 1)}–{count(Math.min(page * PAGE, total))} of {many} {what}
      </p>
      <div>
        {turn(page - 1, "Page before", ChevronLeft)}
        {offered(page, last).map((n, i) =>
          n === "gap" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: a gap is only its place
            <span key={`gap${i}`} aria-hidden="true">
              …
            </span>
          ) : (
            <Link
              key={n}
              href={to(n)}
              aria-label={`Page ${n}`}
              aria-current={n === page ? "page" : undefined}
            >
              {n}
            </Link>
          ),
        )}
        <span className="short">
          Page {count(page)} of {count(last)}
        </span>
        {turn(page + 1, "Next page", ChevronRight)}
      </div>
    </nav>
  );
}
