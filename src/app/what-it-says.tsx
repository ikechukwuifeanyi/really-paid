import type { ReactNode } from "react";

/** One column of a file, with a few of its values. */
export type ColumnSeen = { name: string; examples: string };
/** What a file says, in words, before anything in it is used. */
export type Says = {
  rows: [string, string][];
  first: [string, string][];
  warnings: string[];
  problems: string[];
};

export const seenColumns = (header: string[], rows: string[][], start: number): ColumnSeen[] =>
  header.map((name, i) => ({
    name,
    examples: rows
      .slice(start)
      .flatMap((row) => row[i] || [])
      .slice(0, 3)
      .join(" · ")
      .slice(0, 160),
  }));

export const ColumnChoices = ({
  columns,
  chosen,
  meanings,
}: {
  columns: ColumnSeen[];
  chosen: string[];
  meanings: [string, string][];
}) => (
  <ul className="fields">
    {columns.map(({ name, examples }, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: columns never move, and two may share a name
      <li key={i}>
        <label>
          {name || `Column ${i + 1}`}
          <small>{examples}</small>
          <select key={chosen[i]} name={`role${i}`} defaultValue={chosen[i]}>
            <option value="">Not needed</option>
            {meanings.map(([role, words]) => (
              <option key={role} value={role}>
                {words}
              </option>
            ))}
          </select>
        </label>
      </li>
    ))}
  </ul>
);

const Pairs = ({ pairs }: { pairs: [string, string][] }) => (
  <dl>
    {pairs.map(([name, value], i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: two real lines can say the same
      <div key={i}>
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);

export const WhatItSays = ({
  read,
  first,
  children,
}: {
  read: Says;
  first: string;
  children: ReactNode;
}) => (
  <section aria-label="What this file says" className="card stack">
    <h2 role="status">Is this right?</h2>
    <Pairs pairs={read.rows} />
    {read.first.length > 0 && (
      <>
        <h3>{first}</h3>
        <Pairs pairs={read.first} />
      </>
    )}
    {read.warnings.map((warning) => (
      <p key={warning} className="problem">
        {warning}
      </p>
    ))}
    {read.problems.length > 0 && (
      <details>
        <summary>Lines we could not read</summary>
        <ul>
          {read.problems.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    )}
    {children}
  </section>
);

/** The server asks for it again, so leaving it out changes nothing. */
export const Sure = ({ warnings }: { warnings: string[] }) =>
  warnings.length > 0 && (
    <label className="choice">
      <input type="checkbox" name="sure" value="yes" required /> I have read the warnings, and I am
      sure
    </label>
  );
