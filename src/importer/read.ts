import type { ListKind, ListLine } from "../core/lists.ts";
import { readMoney } from "../core/money.ts";
import { readPrice } from "../core/order.ts";
import { openTable } from "../core/table.ts";
import { nameKey, readPhone, tidy } from "../core/words.ts";

/** What a column can hold, in the words of the screen. */
const NAME = "Customer's name";
export const MEANINGS: Record<ListKind, Record<string, string>> = {
  customers: { name: NAME, phone: "Phone number" },
  products: {
    name: "Product",
    code: "Product code",
    unit: "Unit or pack",
    amount: "Selling price",
  },
  balances: { name: NAME, amount: "What they owe" },
};
const NEEDED: Record<ListKind, string[]> = {
  customers: ["name"],
  products: ["name"],
  balances: ["name", "amount"],
};

/** Words in headings, surest first. A heading with a word in `not` never fits. */
type Look = { role: string; words: RegExp[]; not?: RegExp };
const PERSON: Look = {
  role: "name",
  words: [/^(FULL |CUSTOMER'?S? |CLIENT'?S? )?NAMES?$/, /NAME/, /CUSTOMER|CLIENT|BUYER|DEBTOR/],
  not: /\b(ID|NO|NUMBER|CODE|DATE|TYPE|GROUP|EMAIL|ADDRESS|USER ?NAME)\b/,
};
const LOOKS: Record<ListKind, Look[]> = {
  customers: [{ role: "phone", words: [/PHONE|MOBILE|WHATSAPP|GSM|\bTEL/] }, PERSON],
  products: [
    {
      role: "amount",
      words: [/SELLING|RETAIL|SALES? PRICE/, /PRICE|\bRATE\b/, /AMOUNT/],
      not: /COST|BUY|PURCHASE|WHOLESALE/,
    },
    { role: "code", words: [/SKU|BARCODE/, /CODE/], not: /CATEGORY|GROUP/ },
    { role: "unit", words: [/UNIT|\bUOM\b|\bPACK/, /SIZE/], not: /PRICE|COST|QUANTITY|QTY/ },
    {
      role: "name",
      words: [/^(PRODUCT|ITEM)?'?S? ?NAMES?$/, /PRODUCT|ITEM|GOODS/, /DESCRIPTION|NAME/],
      not: /\b(ID|NO|NUMBER|CODE|DATE|TYPE|GROUP|CATEGORY|BRAND|SUPPLIER)\b/,
    },
  ],
  balances: [
    {
      role: "amount",
      words: [/BALANCE|\bOW(E|ES|ED|ING)\b|OUTSTANDING|UNPAID|\bDUE\b|DEBT(?!OR)/, /AMOUNT|TOTAL/],
      not: /DATE|DAYS/,
    },
    PERSON,
  ],
};

export function guessRoles(kind: ListKind, header: string[]): string[] {
  const roles = header.map(() => "");
  const names = header.map((cell) => tidy(cell).toUpperCase());
  for (const { role, words, not } of LOOKS[kind])
    for (const word of words) {
      const at = names.findIndex((n, i) => !roles[i] && word.test(n) && !not?.test(n));
      if (at < 0) continue;
      roles[at] = role;
      break;
    }
  // Phones and some shops keep a name in parts.
  if (kind !== "products" && names.some((n) => /^(FIRST|GIVEN) ?NAME$/.test(n)))
    for (const [i, n] of names.entries())
      if (/^(FIRST|GIVEN|MIDDLE|OTHER|LAST|FAMILY|SUR) ?NAMES?$/.test(n)) roles[i] = "name";
      else if (roles[i] === "name") roles[i] = "";
  return roles;
}

const complete = (kind: ListKind, roles: string[]) =>
  NEEDED[kind].every((role) => roles.includes(role));

export type OpenedList = {
  /** Empty names when the file has no headings. */
  header: string[];
  rows: string[][];
  /** Where the first line of the list is. */
  start: number;
};

/** Finds the headings. Some programs write a title above them, and some lists have none. */
export function openList(kind: ListKind, raw: Uint8Array): OpenedList | { problem: string } {
  const table = openTable(raw, 1);
  if ("problem" in table) return table;
  const { rows } = table;
  const filled = (row: string[]) => row.some(Boolean);
  const known = rows.slice(0, 20).findIndex((row) => complete(kind, guessRoles(kind, row)));
  const first = known >= 0 ? known : rows.findIndex(filled);
  const top = rows[first];
  if (!top) return { problem: "This file is empty." };
  // A price or a phone number among the headings means that they are not headings.
  const data = known < 0 && top.some((cell) => readMoney(cell, "NGN").ok || readPhone(cell));
  const width = Math.max(...rows.slice(first, first + 100).map((row) => row.length));
  if (width > 100) return { problem: "It has more than 100 columns. Export only the list." };
  return {
    header: Array.from({ length: width }, (_, i) => (data ? "" : tidy(top[i] ?? ""))),
    rows,
    start: data ? first : first + 1,
  };
}

export type ListReading = {
  lines: ListLine[];
  /** `kept`: the line is still in the list, without the part that can't be read. */
  problems: { line: number; why: string; kept: boolean }[];
  /** Lines that say exactly what an earlier one says. */
  repeats: number;
  /** Customers who owe nothing. */
  nothing: number;
};

const LONGEST = { name: 200, unit: 60, code: 60 };

export function readList(
  kind: ListKind,
  { rows, start }: OpenedList,
  roles: string[],
): ListReading | { problem: string } {
  if (!complete(kind, roles)) {
    const missing = NEEDED[kind].filter((role) => !roles.includes(role));
    return {
      problem: `Choose which column holds: ${missing.map((r) => MEANINGS[kind][r]).join(", ")}.`,
    };
  }
  const twice = Object.keys(MEANINGS[kind]).find(
    (role) =>
      (role !== "name" || kind === "products") && roles.filter((r) => r === role).length > 1,
  );
  if (twice) return { problem: `Two columns have the same meaning: ${MEANINGS[kind][twice]}.` };

  const found: ListReading = { lines: [], problems: [], repeats: 0, nothing: 0 };
  const seen = new Set<string>();
  for (let i = start; i < rows.length; i++) {
    const row = rows[i] ?? [];
    if (!row.some(Boolean)) continue;
    const cell = (role: string) =>
      tidy(roles.flatMap((r, at) => (r === role && row[at] ? [row[at]] : [])).join(" "));
    const say = (why: string, kept = false) => found.problems.push({ line: i + 1, why, kept });
    const [name, unit, code] = [cell("name"), cell("unit"), cell("code")];
    if (!name) {
      say("it has no name");
      continue;
    }
    if (/^(GRAND|SUB)? ?TOTALS?:?$/i.test(name)) {
      say("it looks like a total, not a line of the list");
      continue;
    }
    if (name.length > LONGEST.name || unit.length > LONGEST.unit || code.length > LONGEST.code) {
      say("a name, unit or code is too long");
      continue;
    }
    const line: ListLine = { name };
    if (unit) line.unit = unit;
    if (/^\d(\.\d+)?E\+\d+$/i.test(code)) say("the spreadsheet shortened its code", true);
    else if (code) line.code = code;
    if (cell("phone")) {
      const phone = readPhone(cell("phone"));
      if (phone) line.phone = phone;
      else say("its phone number is unclear", true);
    }
    if (roles.includes("amount")) {
      const amount = kind === "products" ? price(cell("amount")) : owed(cell("amount"));
      if (typeof amount === "string") {
        say(amount);
        continue;
      }
      // A price of 0 in an export nearly always means that nobody set one.
      if (amount) line.amount = amount;
      else if (kind === "balances") {
        found.nothing++;
        continue;
      }
    }
    const says = JSON.stringify([nameKey(name), nameKey(unit), code, line.phone, `${line.amount}`]);
    // Two unpaid invoices for the same amount are two debts.
    if (kind !== "balances" && seen.has(says)) found.repeats++;
    else found.lines.push(line);
    seen.add(says);
  }
  return found;
}

function price(text: string): bigint | undefined | string {
  if (/^[-–]?$/.test(text)) return undefined;
  const read = readPrice(text, "NGN");
  if (read === undefined || read < 0n) return "its price is unclear";
  return read;
}

function owed(text: string): bigint | undefined | string {
  if (/^[-–]?$/.test(text)) return undefined;
  const read = readPrice(text.replace(/\s*DR\.?$/i, ""), "NGN");
  if (/^\(.*\)$|\bCR\.?$/i.test(text) || (read !== undefined && read < 0n))
    return "it says you owe them, which is not kept yet";
  return read ?? "the amount is unclear";
}
