import { createHash } from "node:crypto";
import { readMoney } from "../core/money.ts";
import { openTable } from "../core/table.ts";
import { type DateOrder, readWhen } from "../core/when.ts";
import type { Connector, Report, Translation } from "./contract.ts";

export const COLUMNS = {
  date: "Date",
  in: "Money in (credit)",
  out: "Money out (debit)",
  amount: "One amount for both, in and out",
  direction: "Says whether it came in or went out (CR or DR)",
  balance: "Balance",
  about: "Description",
  number: "Bank's reference",
} as const;
export type Column = keyof typeof COLUMNS;

export type StatementFormat = {
  /** The column names as they were when the owner chose. A bank that changes them is noticed. */
  header: string[];
  columns: Partial<Record<Column, number>>;
  dates: DateOrder;
  /** Words that mark a payout from a POS or online payment company. */
  lumps: string[];
  /** Words that mark money in that is not a customer paying. */
  skip: string[];
};

export type Summary = {
  first: number | undefined;
  last: number | undefined;
  payments: number;
  total: bigint;
  lumps: number;
  skipped: number;
  out: number;
  /** undefined: no balance was given, so nothing could be checked. */
  balanceBreaks: number | undefined;
  reversals: number;
  /** Counted as payments, though their words suggest a payout. */
  unmarkedLumps: number;
};
type Reading = Translation & { summary: Summary };

const plain = (text = "") => text.replace(/\s+/g, " ").trim().toUpperCase();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Banks put names and addresses above the table. Its header is the row above the first dated one. */
export function headerOf(rows: string[][]): number | undefined {
  for (let i = 0; i + 1 < Math.min(rows.length, 60); i++) {
    const filled = (rows[i] ?? []).filter(Boolean);
    const words = filled.filter((cell) => !/\d/.test(cell));
    // The first line under a header is sometimes an opening balance, so look a little further.
    const dated = rows
      .slice(i + 1, i + 4)
      .some((row) => row.some((cell) => readWhen(cell) ?? readWhen(cell, "month first")));
    if (filled.length >= 3 && words.length === filled.length && dated) return i;
  }
  return undefined;
}

export function guessColumns(header: string[]): (Column | "")[] {
  const looks: [Column, RegExp][] = [
    ["date", /DATE|TIME/],
    ["in", /CREDIT|MONEY IN|DEPOSIT|PAID IN|LODGE?MENT|INFLOW/],
    ["out", /DEBIT|MONEY OUT|WITHDRAW|PAID OUT|OUTFLOW/],
    ["balance", /BALANCE/],
    ["about", /NARRATION|DESCRIPTION|REMARK|DETAILS|PARTICULARS/],
    ["number", /REF|SESSION/],
    ["direction", /TYPE|CR.?DR|DR.?CR/],
    ["amount", /^AMOUNT/],
  ];
  const taken = new Set<Column>();
  return header.map((name) => {
    const found = looks.find(([column, words]) => !taken.has(column) && words.test(plain(name)));
    if (found) taken.add(found[0]);
    return found?.[0] ?? "";
  });
}

export function statementFormat(
  header: string[],
  roles: string[],
  rest: { dates: DateOrder; lumps: string[]; skip: string[] },
): StatementFormat | { problem: string } {
  const columns: StatementFormat["columns"] = {};
  for (const [i, role] of roles.entries()) {
    if (!Object.hasOwn(COLUMNS, role)) continue;
    if (columns[role as Column] !== undefined)
      return { problem: `Two columns have the same meaning: ${COLUMNS[role as Column]}` };
    columns[role as Column] = i;
  }
  if (columns.date === undefined) return { problem: "Choose which column holds the date." };
  if ((columns.in === undefined) === (columns.amount === undefined))
    return { problem: "Choose either a money in column, or one amount for both." };
  if (columns.amount !== undefined && columns.out !== undefined)
    return { problem: "With one amount for both, leave the money out column as not needed." };
  return { header: header.map(plain), columns, ...rest };
}

/** A format comes back from a form or the database, so its shape is checked before it is used. */
export function checkStatementFormat(given: unknown): StatementFormat | undefined {
  const f = given as StatementFormat;
  const texts = (list: unknown) =>
    Array.isArray(list) && list.length <= 100 && list.every((t) => typeof t === "string");
  if (typeof given !== "object" || given === null || typeof f.columns !== "object" || !f.columns)
    return undefined;
  if (![f.header, f.lumps, f.skip].every(texts)) return undefined;
  if (f.dates !== "day first" && f.dates !== "month first") return undefined;
  const roles: string[] = f.header.map(() => "");
  for (const [column, i] of Object.entries(f.columns)) {
    if (!Number.isInteger(i) || i < 0 || i >= roles.length || roles[i]) return undefined;
    roles[i] = column;
  }
  const again = statementFormat(f.header, roles, { dates: f.dates, lumps: f.lumps, skip: f.skip });
  return "problem" in again ? undefined : again;
}

/** An amount in a statement cell. Undefined: it is there, but can't be read. */
function cellMoney(cell: string): { minor: bigint; sign: "CR" | "DR" | "" } | undefined {
  let text = plain(cell);
  if (/^[-–]?$/.test(text)) return { minor: 0n, sign: "" };
  let sign: "CR" | "DR" | "" = "";
  const mark = /\s*(CR|DR)\.?$/.exec(text);
  if (mark) {
    sign = mark[1] as "CR" | "DR";
    text = text.slice(0, mark.index);
  }
  if (/^\(.*\)$/.test(text) || /^[-–]/.test(text) || /-$/.test(text)) {
    if (sign === "CR") return undefined;
    sign = "DR";
    text = text.replace(/^\((.*)\)$/, "$1").replace(/^[-–]|-$/g, "");
  } else text = text.replace(/^\+/, "");
  const read = readMoney(text, "NGN");
  if (read.ok) return { minor: read.money.minor, sign };
  return read.why === "zero" ? { minor: 0n, sign } : undefined;
}

/** What one line moved: in, out, or neither. */
function movement(cell: (column: Column) => string, columns: StatementFormat["columns"]) {
  if (columns.amount === undefined) {
    const [credit, debit] = [cellMoney(cell("in")), cellMoney(cell("out"))];
    if (!credit || !debit) return "its amount is unclear";
    // Some banks write money out as a negative credit.
    if (credit.sign === "DR" && credit.minor) return { in: 0n, out: credit.minor };
    if (credit.minor && debit.minor) return "it says money both came in and went out";
    return { in: credit.minor, out: debit.minor };
  }
  const amount = cellMoney(cell("amount"));
  if (!amount) return "its amount is unclear";
  let { sign } = amount;
  if (columns.direction !== undefined && amount.minor) {
    const says = /^(C|CR|CREDIT|IN)$/.test(plain(cell("direction")))
      ? "CR"
      : /^(D|DR|DEBIT|OUT)$/.test(plain(cell("direction")))
        ? "DR"
        : undefined;
    if (!says || (sign && sign !== says))
      return "it is not clear whether money came in or went out";
    sign = says;
  }
  return sign === "DR" ? { in: 0n, out: amount.minor } : { in: amount.minor, out: 0n };
}

export function readStatement(raw: Uint8Array, format: StatementFormat): Reading {
  const summary: Summary = {
    first: undefined,
    last: undefined,
    payments: 0,
    total: 0n,
    lumps: 0,
    skipped: 0,
    out: 0,
    balanceBreaks: undefined,
    reversals: 0,
    unmarkedLumps: 0,
  };
  const nothing = (why: string) => ({ reports: [], problems: [{ why }], summary });
  const table = openTable(raw);
  if ("problem" in table) return nothing(table.problem);
  const header = table.rows.findIndex((row) => same(row.map(plain), format.header));
  if (header < 0)
    return nothing("The columns are not the ones you chose before. Choose them again.");

  const { columns } = format;
  const reports: Report[] = [];
  const problems: Translation["problems"] = [];
  const balances: { balance: bigint; change: bigint }[] = [];
  const seen = new Map<string, number>();
  const marks = (words: string[], about: string) =>
    words.some((word) => plain(word) && plain(about).includes(plain(word)));

  for (let i = header + 1; i < table.rows.length; i++) {
    const row = table.rows[i] ?? [];
    const line = i + 1;
    const cell = (column: Column) => row[columns[column] ?? -1] ?? "";
    // Some exports repeat the header on each page.
    if (!row.some(Boolean) || same(row.map(plain), format.header)) continue;
    const moved = movement(cell, columns);
    if (typeof moved === "string") {
      problems.push({ line, why: moved });
      continue;
    }
    if (!moved.in && !moved.out) continue; // an opening balance, or a description that ran on
    const when = readWhen(cell("date"), format.dates);
    if (!when) {
      problems.push({ line, why: "it has an amount, but the date is missing or not clear" });
      continue;
    }
    const balance = columns.balance === undefined ? undefined : cellMoney(cell("balance"));
    if (balance && cell("balance"))
      balances.push({
        balance: balance.sign === "DR" ? -balance.minor : balance.minor,
        change: moved.in - moved.out,
      });
    const about = cell("about");
    if (moved.out) {
      summary.out++;
      if (/\b(RVSL|REV|REVERSAL|REVERSED)\b/.test(plain(about))) summary.reversals++;
      continue;
    }
    if (marks(format.skip, about)) {
      summary.skipped++;
      continue;
    }
    const lump = marks(format.lumps, about);
    // A line has no number of its own, so it gets one from what it says and its place among lines
    // that say the same. The balance is left out: a bank may work it out again in the next export.
    const says = JSON.stringify([
      when.from,
      when.to,
      String(moved.in),
      plain(about),
      plain(cell("number")),
    ]);
    const place = (seen.get(says) ?? 0) + 1;
    seen.set(says, place);
    const sessions = `${about} ${cell("number")}`.match(/(?<!\d)\d{30}(?!\d)/g) ?? [];
    reports.push({
      record: `line-${createHash("sha256").update(says).digest("hex").slice(0, 40)}-${place}`,
      kind: lump ? "settlement" : "payment",
      amount: moved.in,
      currency: "NGN",
      ...when,
      words:
        about
          .replace(/[\s\p{Cc}]+/gu, " ")
          .trim()
          .slice(0, 300) || undefined,
      references: [...new Set(sessions)].map((value) => ({ scheme: "nip-session", value })),
    });
    if (lump) summary.lumps++;
    else {
      if (/SETTLE|STLMT/.test(plain(about))) summary.unmarkedLumps++;
      summary.payments++;
      summary.total += moved.in;
    }
    summary.first = Math.min(summary.first ?? when.from, when.from);
    summary.last = Math.max(summary.last ?? when.to, when.to);
  }
  summary.balanceBreaks = balanceBreaks(balances);
  if (!reports.length && !problems.length) problems.push({ why: "No money in was found." });
  return { reports, problems, summary };
}

/** Each balance should be the one before, plus or minus the line. Some banks list newest first. */
function balanceBreaks(lines: { balance: bigint; change: bigint }[]): number | undefined {
  if (lines.length < 2) return undefined;
  let [oldestFirst, newestFirst] = [0, 0];
  for (let i = 1; i < lines.length; i++) {
    const [a, b] = [lines[i - 1], lines[i]] as [(typeof lines)[0], (typeof lines)[0]];
    if (a.balance + b.change !== b.balance) oldestFirst++;
    if (b.balance + a.change !== a.balance) newestFirst++;
  }
  return Math.min(oldestFirst, newestFirst);
}

export const statement: Connector = {
  name: "statement",
  title: "Bank statement (CSV file)",
  operations: [],
  needsFormat: true,
  translate(raw, saved) {
    const format = checkStatementFormat(saved);
    if (!format) return { reports: [], problems: [{ why: "Choose what the columns mean first." }] };
    const { reports, problems } = readStatement(raw, format);
    return { reports, problems };
  },
};
