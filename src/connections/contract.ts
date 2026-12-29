import type { Incoming } from "../core/arriving.ts";
import type { Said } from "../core/chats.ts";
import type { OrderOut, Placed } from "../core/going.ts";
import type { Reference } from "../core/joining.ts";
import { CURRENCIES } from "../core/money.ts";

/**
 * What a connection is. It only translates: it never sees the database, orders or payments, and it
 * can call nothing that is not in its list. How sure we are is decided by how a report arrived, so
 * a connection can't call its own reports confirmed.
 */
export type Connector = {
  /** Its folder name, such as "example-pos". */
  name: string;
  title: string;
  /** Its own logo, unchanged, so that the owner recognises it. */
  logo?: Drawn;
  /** What the owner gets from it, in a sentence for its card. */
  gives?: string;
  /**
   * What it tells us about, when that is not money. A shop brings orders, and what it says of payment
   * proves nothing. A chat brings what people wrote: only that is kept, and only for a short time.
   */
  brings?: "orders" | "chats";
  /** Every outside call it may make. An operation that moves money is never accepted. */
  operations: Operation[];
  /** What the owner pastes in. Kept encrypted, and given back as `secrets` under the same names. */
  keys?: KeyAsked[];
  /**
   * The key that holds the address of the owner's own site. Its operations are then written at `SITE`,
   * and only the owner decides which site that is.
   */
  site?: string;
  /** What the owner does at the provider, in order. The screen shows it. */
  steps?: string[];
  /** Long words that the owner must paste at the provider, with a button that copies them. */
  pastes?: { label: string; text: string };
  /** What this connection can't see, in plain words. The screen shows it. */
  limits?: string[];
  /** Checks the signature on the exact bytes that arrived. Missing: its messages are only claims. */
  verify?: (raw: Uint8Array, headers: Headers, secrets: Secrets, now: number) => boolean;
  /**
   * What its signature leaves open, when the company doesn't sign the whole message. Such a message
   * surely comes from someone who holds the key, but these parts are only as safe as the way here.
   * The shared tests change every letter to see that this is the whole truth.
   */
  unsealed?: Open[];
  /** What to do with a message whose signature does not hold. Refusing is the default. */
  unsigned?: "claim" | "refuse";
  /** An unsigned hello that a provider sends to try an address. It is answered, and never kept. */
  hello?: (raw: Uint8Array) => boolean;
  /** What to answer a provider that opens the address to see whether it is ours. Letters and digits only. */
  greets?: (query: URLSearchParams) => string | undefined;
  /** The largest message in bytes, when one can be over a megabyte. */
  largest?: number;
  /**
   * We fetch its messages from a mailbox of the owner's, so it has no address. `only` is the key that
   * holds the one sender whose mail is taken, and only when the signature of that sender holds.
   */
  mail?: { only?: string };
  /** The owner must first say what its fields mean. `translate` is then given what they chose. */
  needsFormat?: boolean;
  /**
   * One message or file into standard reports. It must not throw for a strange message. `arrived`
   * is for a message that holds no date, and is the same however often it is read.
   */
  translate: (raw: Uint8Array, saved: unknown, arrived: number) => Translation;
  /** Does this key work? Throws when it does not. */
  check?: (call: Call, secrets: Secrets) => Promise<void>;
  /** Records since a time, for what messages missed. Missing: the screen says it can't catch up. */
  fetch?: (call: Call, secrets: Secrets, since: Date) => Promise<Uint8Array[]>;
  /** Approved orders go out to it. It then has no address, and tells us nothing by itself. */
  takes?: Takes;
  /**
   * Turns what the owner pasted into what is kept, such as a code that works once into a key that
   * lasts, and tries it. A problem says what to do about it, and then nothing is saved.
   */
  joins?: (
    call: Call,
    given: Secrets,
    saved: Secrets,
  ) => Promise<{ keep: Secrets } | { problem: string }>;
};

export type Takes = {
  /** What an order becomes there, such as "a draft quote". */
  as: string;
  /** A pass for the next calls, and until when it holds. */
  enter: (call: Call, secrets: Secrets, now: number) => Promise<{ pass: string; until: number }>;
  /** Undefined only when it is surely not there. Any doubt must be thrown. */
  find: (
    call: Call,
    secrets: Secrets,
    pass: string,
    reference: string,
  ) => Promise<Placed | undefined>;
  /** Writes it, once. The caller has looked for it first. */
  put: (call: Call, secrets: Secrets, pass: string, order: OrderOut) => Promise<Placed>;
};
/** For a connection that only takes orders. */
export const tellsNothing = (): Translation => ({
  reports: [],
  problems: [{ why: "it only takes orders, and tells us nothing" }],
});

/** "number" is which payment it was and whether it counts. "details" are names, words and references. */
export type Open = "number" | "amount" | "date" | "details";

/** A logo as plain shapes: nothing has to be fetched, and no script or outside address can hide in it. */
export type Drawn = {
  /** Where its drawing starts, when that is not at the top left. */
  from?: [x: number, y: number];
  size: [wide: number, high: number];
  /** What each shape is filled with. "ink" is the colour of the text around it. */
  shapes: { path: string; fill: string }[];
};

export type Secrets = Readonly<Record<string, string>>;
export type KeyAsked = {
  name: string;
  label: string;
  hint: string;
  /** How the right key begins, so that a more powerful one is not pasted by mistake. */
  starts?: string;
  /** Used only by `check` and `fetch`, so the owner may leave it out. Messages work without it. */
  opens?: "lookups";
  /** Not a secret, so it can be read while it is typed. It is kept the same way. */
  plain?: boolean;
  /** The owner may leave it out. */
  optional?: boolean;
  /** One of these is chosen, not typed. */
  choices?: { value: string; label: string }[];
  /** It comes as a small file. `joins` takes out what is needed, and the file is not kept. */
  file?: string;
};

/** Stands for the owner's own site in an operation. By itself it leads nowhere. */
export const SITE = "https://site.invalid";

/** Does it hold every key that looking records up needs? */
export function canLookUp({ fetch, keys = [] }: Connector, held: string[]): boolean {
  const only = keys.filter(({ opens }) => opens === "lookups");
  return !!fetch && (only.length ? only : keys).every(({ name }) => held.includes(name));
}

type Why = "key" | "down" | "strange" | "closed" | "refused";
/**
 * "key": refused. "down": no answer. "strange": not understood. "closed": the place we write to is gone or
 * no longer shared. "refused": it surely did not take this order, with the number it gave as the reason.
 */
export class NotAnswered extends Error {
  readonly code: Why;
  readonly reason: number | undefined;
  constructor(code: Why, reason?: number) {
    super(code);
    this.code = code;
    this.reason = reason;
  }
}

export type Operation = {
  name: string;
  method: "GET" | "POST";
  /** A full https address. A changing part of the path is written {like-this}. */
  url: string;
  /** Names it may put in the query. */
  query?: string[];
  /** Header names it may set, besides authorization. */
  headers?: string[];
  /** Body fields with a fixed value. Some providers choose the action here, not in the address. */
  fixed?: Record<string, string>;
  /** It sends a web form, not JSON. */
  form?: true;
  /** It sends bytes that are closed already, and no words of ours. Only an alert to a phone does. */
  bytes?: true;
  /** "read" changes nothing. "draft" writes an order as a draft. "alert" sends a message to the owner. */
  effect: "read" | "draft" | "alert";
  /** How long an answer may take, when 15 seconds is too short. */
  seconds?: number;
};

export type Call = (
  operation: string,
  given?: {
    path?: Record<string, string>;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
    bytes?: Uint8Array;
  },
) => Promise<{ status: number; body: Uint8Array }>;

/** One fact a source states about money. */
export type Report = {
  /** The source's own number for this record. The same record must always give the same number. */
  record: string;
  kind: "payment" | "reversal" | "settlement";
  /** For a reversal: its own number, when one payment can be sent back in parts. */
  part?: string | undefined;
  amount: bigint;
  fee?: bigint | undefined;
  currency: string;
  from: number;
  to: number;
  references: Reference[];
  account?: string | undefined;
  payer?: string | undefined;
  /** What the source wrote about it. Shown to people; no rule reads it. */
  words?: string | undefined;
  /** For a settlement: what it was made of, when the provider says. */
  includes?: Included[] | undefined;
};
/** A payment or refund inside a payout, under the same numbers as its own report. */
export type Included = {
  kind: "payment" | "reversal";
  record: string;
  part?: string | undefined;
  amount: bigint;
  fee?: bigint | undefined;
};
export type Translation = {
  reports: Report[];
  orders?: Incoming[];
  chats?: Said[];
  /**
   * What could not be read, in words a shop owner understands. Never what the message said. `back` is the
   * record of a payment that is going back, when the provider has not said how much: people are told.
   */
  problems: { line?: number | undefined; why: string; back?: string | undefined }[];
};

const DAY = 86_400_000;
const MOST_INCLUDED = 10_000;
const EARLIEST = Date.UTC(2000, 0, 1);

/** Nothing from a connection is trusted to be sensible. Returns what is wrong, or nothing. */
export function reportProblem(report: Report, now = Date.now()): string | undefined {
  const { record, amount, fee, currency, from, to, references, account, payer, words } = report;
  if (typeof record !== "string" || !record.trim() || record.length > 200)
    return "it has no usable number";
  if (!["payment", "reversal", "settlement"].includes(report.kind)) return "its kind is unknown";
  if (report.part !== undefined && (report.kind !== "reversal" || !/^.{1,200}$/.test(report.part)))
    return "its part number is not usable";
  if (typeof amount !== "bigint" || amount <= 0n || amount >= 10n ** 15n)
    return "its amount is not possible";
  if (fee !== undefined && (typeof fee !== "bigint" || fee < 0n || fee > amount))
    return "its fee is not possible";
  if (report.includes) {
    if (report.kind !== "settlement" || report.includes.length > MOST_INCLUDED)
      return "what it was made of is not usable";
    for (const { includes: _, ...one } of report.includes.map((i) => ({
      ...report,
      fee: undefined,
      part: undefined,
      ...i,
    })))
      if (reportProblem(one, now)) return "what it was made of is not usable";
  }
  if (!CURRENCIES.includes(currency)) return "its currency is not supported";
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from > to || to - from >= DAY)
    return "its date is not possible";
  if (from < EARLIEST || from > now + DAY) return "its date is not possible";
  if (!Array.isArray(references) || references.length > 10) return "its references are not usable";
  if (references.some((r) => !/^[a-z][a-z0-9-]{1,40}$/.test(r.scheme) || r.value.length > 200))
    return "its references are not usable";
  // The database can hold no NUL, and a hidden character could make two names look alike.
  if (
    [record, report.part, account, payer, words, ...references.map((r) => r.value)].some((t) =>
      /\p{Cc}/u.test(t ?? ""),
    )
  )
    return "it holds characters that can't be shown";
  if ((words?.length ?? 0) > 300) return "its description is too long";
  if ((account?.length ?? 0) > 60 || (payer?.length ?? 0) > 200) return "a name in it is too long";
  return undefined;
}
