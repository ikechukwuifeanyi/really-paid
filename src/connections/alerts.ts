import { createHash } from "node:crypto";
import { fields, parse } from "../core/fields.ts";
import { namedIn } from "../core/mail.ts";
import { readWhen } from "../core/when.ts";
import { type Field, readWith } from "./anything.ts";
import type { Connector, KeyAsked, Translation } from "./contract.ts";

/** What a part of a bank's alert can mean, in the owner's words. */
export const ALERT_ROLES = {
  way: "Says credit or debit",
  amount: "Amount",
  account: "Your account number",
  when: "Date, or date and time",
  time: "Time, when it stands apart",
  number: "Reference: different for every payment",
  payer: "Who paid",
  words: "Description",
  session: "Bank session number",
} as const;
type Role = keyof typeof ALERT_ROLES;
const NEEDED = ["way", "amount", "account", "when"] as const;

/** Under which name each thing stands, and which account and mailbox the owner's own alerts are for. */
export type AlertFormat = Partial<Record<Role, string>> &
  Record<(typeof NEEDED)[number], string> & { mine: string; to: string };

const SUBJECT = "Subject of the email";

function opened(raw: Uint8Array): { to: string; said: Map<string, string> } | undefined {
  const { to, subject, text } = fields(parse(raw));
  if (typeof to !== "string" || typeof subject !== "string" || typeof text !== "string")
    return undefined;
  return { to, said: new Map([...namedIn(text), [SUBJECT, subject]]) };
}

/** Each thing an alert names, for the owner to choose from. */
export const alertFields = (raw: Uint8Array): Field[] =>
  [...(opened(raw)?.said ?? [])].map(([name, value]) => ({ path: [name], value }));

const IN = /(?<!\p{L})(credit(ed)?|cr|received|deposit(ed)?|inflow)(?!\p{L})/giu;
const OUT = /(?<!\p{L})(debit(ed)?|dr|withdrawal|withdrawn|sent|outflow)(?!\p{L})/giu;
/** Did the money come in? Both, or neither, is no answer. */
export function wayOf(value: string): "in" | "out" | undefined {
  const [came, went] = [value.search(IN) >= 0, value.search(OUT) >= 0];
  return came === went ? undefined : came ? "in" : "out";
}

export function guessAlert(all: Field[]): (Role | "")[] {
  const looks: [Role, RegExp, (value: string) => boolean][] = [
    [
      "account",
      /(account|acct|a\/c).*(no|num|#)|nuban|^(account|acct|a\/c)$/i,
      (v) => /\d/.test(v),
    ],
    ["session", /session/i, () => true],
    ["number", /reference|\bref\b|transaction (id|no|number)/i, (v) => v.length > 5],
    ["amount", /amount/i, (v) => /\d/.test(v)],
    ["when", /date|when/i, (v) => readWhen(v) !== undefined],
    ["time", /time/i, (v) => /^\d{1,2}:\d{2}/.test(v)],
    ["words", /description|narration|remark|details/i, () => true],
    ["payer", /sender|payer|^from$/i, () => true],
  ];
  const taken = new Set<Role>();
  const roles = all.map(({ path: [name = ""], value }): Role | "" => {
    const role = looks.find(
      ([r, look, fits]) => !taken.has(r) && look.test(name) && fits(value),
    )?.[0];
    if (role) taken.add(role);
    return role ?? "";
  });
  const way = all.findIndex(({ value }, i) => !roles[i] && wayOf(value));
  return roles.map((role, i) => (i === way ? "way" : role));
}

/** Whether an alert seems to be of money that came in, before anyone said what its parts mean. */
export function seemsIn(raw: Uint8Array): boolean {
  const all = alertFields(raw);
  const at = guessAlert(all).indexOf("way");
  return wayOf(all[at]?.value ?? "") === "in";
}

const same = (text: string) => text.replaceAll(/\s+/g, " ").trim().toUpperCase();
/** How a number is written: "0123****89" and "0456****12" look alike, and are two accounts. */
const shape = (text: string) => same(text).replaceAll(/\d/g, "9").replaceAll(/[X•]/g, "*");

export function alertFormat(raw: Uint8Array, roles: string[]): AlertFormat | { problem: string } {
  const all = alertFields(raw);
  const of = (role: string) => all.filter((_, i) => roles[i] === role);
  for (const [role, words] of Object.entries(ALERT_ROLES))
    if (of(role).length > 1) return { problem: `Two parts have the same meaning: ${words}` };
  if (NEEDED.some((role) => !of(role).length))
    return {
      problem: "Choose at least the credit or debit, the amount, your account number and the date.",
    };
  const [account] = of("account");
  if (!/\d{2}/.test(account?.value ?? ""))
    return { problem: "Your account number must hold at least two of its digits." };
  const chosen = Object.keys(ALERT_ROLES).flatMap((role) => {
    const [one] = of(role);
    return one ? [[role, one.path[0]]] : [];
  });
  return {
    ...Object.fromEntries(chosen),
    ...{ mine: same(account?.value ?? ""), to: opened(raw)?.to ?? "" },
  };
}

/** It comes back from a form or the database, so its shape is checked before it is used. */
export function checkAlertFormat(given: unknown): AlertFormat | undefined {
  const saved = fields(given);
  const short = (one: unknown) => typeof one === "string" && one !== "" && one.length <= 400;
  if (![...NEEDED, "mine", "to"].every((name) => short(saved[name]))) return undefined;
  if (Object.keys(ALERT_ROLES).some((r) => saved[r] !== undefined && !short(saved[r])))
    return undefined;
  return saved as AlertFormat;
}

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string): Translation => ({ reports: [], problems: [{ why }] });

/**
 * One alert as a payment. The bank's signature proves who wrote it, and not whom it is for: anyone with
 * an account there has real alerts of their own, and could pass one on. So the account and the mailbox
 * must be those of the alert that the owner showed us.
 */
export function readAlert(raw: Uint8Array, format: AlertFormat): Translation {
  const mail = opened(raw);
  if (!mail) return problem("it is not in a form we can read");
  const of = (role: Role) => {
    const name = format[role];
    return name === undefined ? undefined : mail.said.get(name);
  };
  const account = of("account");
  if (!account) return problem("your account number is missing");
  if (same(account) !== format.mine)
    // Another account of the same bank, perhaps the owner's too. It has nothing to do with this one.
    return shape(account) === shape(format.mine)
      ? nothing
      : problem("your account number is written in another way than before");
  if (mail.to !== format.to)
    return problem("it was first sent to another address than your alerts");
  const way = wayOf(of("way") ?? "");
  if (way === "out") return nothing;
  if (!way) return problem("it doesn't say clearly that money came in");
  const currency = [...mail.said].find(([name]) => /^currency$/i.test(name))?.[1];
  if (currency && !/^(NGN|naira|₦|N)$/i.test(currency)) return problem("it is not in naira");
  if (format.number && !of("number")) return problem("its payment number is missing");
  const amount = of("amount")?.replaceAll(IN, "").replaceAll(/[()+]/g, "").trim();
  const words = of("words");
  const session = of("session") ?? /(?<!\d)\d{30}(?!\d)/.exec(`${of("number")} ${words}`)?.[0];
  // The same alert always gives the same number, however often it is passed on.
  const number =
    of("number") ?? `alert-${createHash("sha256").update(raw).digest("hex").slice(0, 40)}`;
  const item = {
    ...{ number, amount, account, session, payer: of("payer") },
    when: [of("when"), format.time && of("time")].filter(Boolean).join(" "),
  };
  const path = (name: string) => [name];
  const read = readWith(Buffer.from(JSON.stringify(item)), {
    ...{ number: path("number"), amount: path("amount"), unit: "naira", when: path("when") },
    ...{ account: path("account"), session: path("session"), payer: path("payer") },
  });
  return {
    ...read,
    reports: read.reports.map((one) => ({ ...one, ...(words && { words: words.slice(0, 300) }) })),
  };
}

/** What we need to open a mailbox. The same for alerts and for orders. */
export const MAILBOX: KeyAsked[] = [
  {
    ...{ name: "login", label: "Address of the mailbox", plain: true },
    hint: "Its full address.",
  },
  {
    ...{ name: "host", label: "Its incoming mail server", plain: true },
    hint: "For Gmail, type imap.gmail.com.",
  },
  {
    ...{ name: "password", label: "Its password" },
    hint: "For Gmail, use an app password, not your normal one. You need 2-Step Verification on.",
  },
];
export const NEW_MAILBOX =
  "Make a new mailbox just for this, such as a free Gmail account. The person who runs Really Paid can read everything in it.";

export const bankAlerts: Connector = {
  ...{ name: "bank-alerts", title: "Bank alerts by email", operations: [], needsFormat: true },
  ...{ site: "host", mail: { only: "bank" } },
  keys: [
    {
      ...{ name: "bank", label: "The address your bank sends alerts from", plain: true },
      hint: "Open an alert from your bank and copy the sender's address. We ignore mail from anyone else.",
    },
    ...MAILBOX,
  ],
  steps: [
    NEW_MAILBOX,
    "In the mailbox that gets your bank alerts now, set up automatic forwarding to the new one. Do not forward by hand, because that breaks the bank's signature.",
    "Wait for a payment to come in, or send yourself a small amount.",
  ],
  limits: [
    "We never count an alert without the bank's signature, or one for another account.",
    "Each connection is for one bank account. Add another one for a second account.",
    "We can't read alerts that are just one sentence, with no words such as “Amount”.",
    "Some mail accounts do not work with this, such as Outlook.com.",
    "Alerts can come late or get lost. Your bank statement is still the best proof.",
  ],
  translate(raw, saved) {
    const format = checkAlertFormat(saved);
    return format ? readAlert(raw, format) : problem("nobody has said what its parts mean");
  },
};
