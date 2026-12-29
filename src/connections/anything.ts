import { readMoney } from "../core/money.ts";
import { readWhen } from "../core/when.ts";
import type { Connector, Report, Translation } from "./contract.ts";

/** What a field can mean, in the owner's words. */
export const ROLES = {
  number: "Payment number: different for every payment",
  naira: "Amount, in naira",
  kobo: "Amount, in kobo",
  when: "Date and time",
  fee: "Fee, written like the amount",
  payer: "Who paid",
  account: "Account the money went to",
  session: "Bank session number",
  status: "Status: only count it when it says the same as this one",
} as const;
export type Role = keyof typeof ROLES;

export type Path = string[];
export type Format = {
  number: Path;
  amount: Path;
  unit: "naira" | "kobo";
  when: Path;
  fee?: Path;
  payer?: Path;
  account?: Path;
  session?: Path;
  status?: { path: Path; value: string };
};
export type Field = { path: Path; value: string };
export type Json = string | null | Json[] | { [key: string]: Json };

const MOST_FIELDS = 80;

/** Numbers stay as they were written: "12345678901234567890" would lose its last digits as a number. */
export function open(raw: Uint8Array): Json | undefined {
  const text = new TextDecoder().decode(raw).trim();
  try {
    const keep = (_: string, value: unknown, context?: { source?: string }) =>
      typeof value === "number" || typeof value === "boolean"
        ? (context?.source ?? String(value))
        : value;
    return JSON.parse(text, keep) as Json;
  } catch {
    // Older tools send a web form instead: id=1&amount=5000
    if (!/^[^\s={}<>&]+=/.test(text)) return undefined;
    return Object.fromEntries(new URLSearchParams(text));
  }
}
export const isObject = (value: Json | undefined): value is { [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const itemsOf = (json: Json | undefined) => (Array.isArray(json) ? json : [json]);

/**
 * Every field of the first record in a message, for the owner to choose from. With `firsts`, a list
 * inside it shows its first item only: the rest look the same.
 */
export function fieldsOf(raw: Uint8Array, firsts = false): Field[] {
  const fields: Field[] = [];
  const walk = (value: Json, path: Path) => {
    if (fields.length >= MOST_FIELDS || path.length > 6 || value === null) return;
    if (typeof value === "string") fields.push({ path, value });
    else
      for (const [key, inner] of Object.entries(value).slice(
        0,
        firsts && Array.isArray(value) ? 1 : undefined,
      ))
        walk(inner, [...path, key]);
  };
  const [first] = itemsOf(open(raw));
  if (isObject(first)) walk(first, []);
  return fields;
}

/** The last part of a path, as separate words: paidAt is paid_at. */
export const named = (path: Path) => (path.at(-1) ?? "").replace(/([a-z])([A-Z])/g, "$1_$2");

/** A first guess, to save typing. The owner sees and confirms every one. */
export function guess(fields: Field[]): (Role | "")[] {
  const taken = new Set<string>();
  const words: [Role, RegExp, (value: string) => boolean][] = [
    ["session", /session/i, () => true],
    ["when", /(_at|date|time|when)$/i, (v) => readWhen(v) !== undefined],
    ["fee", /fee|charge/i, (v) => /\d/.test(v)],
    ["naira", /^(amount|total|value)/i, (v) => readMoney(v, "NGN").ok],
    ["status", /^status$/i, () => true],
    ["payer", /payer|^(customer|sender|buyer)$|(customer|sender).*name/i, () => true],
    ["account", /account.*(no|num)|nuban/i, () => true],
    ["number", /^(id|reference|ref|transaction_?id|.*_ref(erence)?)$/i, (v) => v.length > 2],
  ];
  return fields.map(({ path, value }) => {
    const name = named(path);
    const role = words.find(([r, looks, fits]) => !taken.has(r) && looks.test(name) && fits(value));
    if (role) taken.add(role[0]);
    return role?.[0] ?? "";
  });
}

export function formatFrom(fields: Field[], roles: string[]): Format | { problem: string } {
  const of = (role: Role) => fields.filter((_, i) => roles[i] === role);
  for (const role of Object.keys(ROLES) as Role[])
    if (of(role).length > 1) return { problem: `Two fields have the same meaning: ${ROLES[role]}` };
  const [number, naira, kobo, when] = [
    of("number")[0],
    of("naira")[0],
    of("kobo")[0],
    of("when")[0],
  ];
  const amount = naira ?? kobo;
  if (naira && kobo) return { problem: "Choose one amount, in naira or in kobo." };
  if (!number || !amount || !when)
    return { problem: "Choose at least the payment number, the amount, and the date." };
  const [status] = of("status");
  const extra = (["fee", "payer", "account", "session"] as const).flatMap((role) => {
    const [field] = of(role);
    return field ? [[role, field.path]] : [];
  });
  return {
    number: number.path,
    amount: amount.path,
    unit: naira ? "naira" : "kobo",
    when: when.path,
    ...Object.fromEntries(extra),
    ...(status && { status: { path: status.path, value: status.value } }),
  };
}

/** A format comes back from a form or the database, so its shape is checked before it is used. */
export function checkFormat(given: unknown): Format | undefined {
  const f = given as Format;
  const path = (p: unknown) =>
    Array.isArray(p) && p.length > 0 && p.length <= 7 && p.every((k) => typeof k === "string");
  if (typeof given !== "object" || given === null) return undefined;
  if (![f.number, f.amount, f.when].every(path) || !["naira", "kobo"].includes(f.unit))
    return undefined;
  if (![f.fee, f.payer, f.account, f.session].every((p) => p === undefined || path(p)))
    return undefined;
  if (f.status !== undefined && (!path(f.status?.path) || typeof f.status.value !== "string"))
    return undefined;
  return f;
}

export function at(item: Json, path: Path | undefined): string | undefined {
  let value: Json | undefined = item;
  for (const key of path ?? []) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return undefined;
    value = (value as { [key: string]: Json })[key];
  }
  return path && typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function money(text: string | undefined, unit: Format["unit"]): bigint | undefined {
  if (text === undefined) return undefined;
  if (unit === "kobo")
    return /^\d{1,15}(\.0+)?$/.test(text) ? BigInt(text.split(".")[0] ?? "") : undefined;
  const read = readMoney(text, "NGN");
  if (read.ok) return read.money.minor;
  return read.why === "zero" ? 0n : undefined;
}

function readOne(item: Json, format: Format): Report | string | undefined {
  if (format.status) {
    const status = at(item, format.status.path);
    if (status === undefined) return "its status is missing, so we can't tell if it was finished";
    if (status.toLowerCase() !== format.status.value.toLowerCase()) return undefined;
  }
  const record = at(item, format.number);
  if (!record) return "its payment number is missing";
  const amount = money(at(item, format.amount), format.unit);
  if (!amount) return "its amount is missing or not clear";
  const when = readWhen(at(item, format.when) ?? "");
  if (!when) return "its date is missing or not clear";
  const written = at(item, format.fee);
  const fee = money(written, format.unit);
  if (written !== undefined && fee === undefined) return "its fee is unclear";
  const session = at(item, format.session);
  return {
    record,
    kind: "payment",
    amount,
    fee,
    currency: "NGN",
    ...when,
    references: session ? [{ scheme: "nip-session", value: session }] : [],
    account: at(item, format.account),
    payer: at(item, format.payer),
  };
}

export function readWith(raw: Uint8Array, format: Format): Translation {
  const items = itemsOf(open(raw));
  const reports: Report[] = [];
  const problems: Translation["problems"] = items.length ? [] : [{ why: "it is empty" }];
  for (const [i, item] of items.entries()) {
    const line = items.length > 1 ? i + 1 : undefined;
    if (!isObject(item)) {
      problems.push({ line, why: "it is not in a form we can read" });
      continue;
    }
    const read = readOne(item, format);
    if (typeof read === "string") problems.push({ line, why: read });
    else if (read) reports.push(read);
  }
  return { reports, problems };
}

export const anything: Connector = {
  name: "anything",
  title: "Any tool that can call a web address",
  operations: [],
  needsFormat: true,
  translate(raw, saved) {
    const format = checkFormat(saved);
    if (!format) return { reports: [], problems: [{ why: "choose what each part means first" }] };
    return readWith(raw, format);
  },
};
