import { ArrowLeft, Search } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/** The top of every screen: where it belongs, what it is, and what can be done here. */
export const Head = ({
  title,
  sign,
  back,
  children,
  about,
}: {
  title: ReactNode;
  /** A logo before the title. */
  sign?: ReactNode;
  back?: { href: string; to: string };
  children?: ReactNode;
  about?: ReactNode;
}) => (
  <div className="head">
    {back && (
      <Link href={back.href} className="back">
        <ArrowLeft size={18} aria-hidden="true" />
        {back.to}
      </Link>
    )}
    {sign}
    <div>
      <h1>{title}</h1>
      {about && <p className="soft">{about}</p>}
    </div>
    {children && <div className="row">{children}</div>}
  </div>
);

/** Nothing here yet: a drawing, why, and what to do about it. */
export const Empty = ({
  drawing,
  title,
  children,
}: {
  drawing: ReactNode;
  title: string;
  children?: ReactNode;
}) => (
  <div className="empty">
    {drawing}
    <h2>{title}</h2>
    {children}
  </div>
);

/** Choices that change what a list shows. Plain links and a plain form, so they need no script. */
export function Finder({
  at,
  name,
  choices,
  chosen,
  find,
  label,
}: {
  at: string;
  name: string;
  choices: [value: string, words: string][];
  chosen: string;
  find: string;
  label: string;
}) {
  const to = (value: string) => {
    const query = new URLSearchParams();
    if (value) query.set(name, value);
    if (find) query.set("find", find);
    return query.size ? `${at}?${query}` : at;
  };
  return (
    <div className="finder">
      <nav aria-label="Show">
        {[["", "All"] as [string, string], ...choices].map(([value, words]) => (
          <Link key={value} href={to(value)} aria-current={value === chosen ? "true" : undefined}>
            {words}
          </Link>
        ))}
      </nav>
      <search>
        <form method="get" action={at}>
          {chosen && <input type="hidden" name={name} value={chosen} />}
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            name="find"
            defaultValue={find}
            maxLength={100}
            aria-label={label}
            placeholder={label}
            autoComplete="off"
          />
          <button type="submit" className="quiet">
            Find
          </button>
        </form>
      </search>
    </div>
  );
}

/** One of a kind of thing, kept in its order, under the day or name it shares with its neighbours. */
export function grouped<T>(all: T[], by: (one: T) => string): [string, T[]][] {
  const groups: [string, T[]][] = [];
  for (const one of all) {
    const name = by(one);
    const last = groups.at(-1);
    if (last?.[0] === name) last[1].push(one);
    else groups.push([name, [one]]);
  }
  return groups;
}

export const asked = (value: string | string[] | undefined) =>
  typeof value === "string" ? value.trim().slice(0, 100) : "";
