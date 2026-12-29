import { asOrder, type Incoming, incomingProblem } from "../core/arriving.ts";
import { type Said, saidProblem } from "../core/chats.ts";
import { readMoney } from "../core/money.ts";
import { operationProblem } from "./client.ts";
import {
  type Call,
  type Connector,
  type Open,
  type Report,
  reportProblem,
  type Secrets,
} from "./contract.ts";

/** What a sample message means, written the way a person reads it on the provider's own screen. */
export type Meaning = {
  record: string;
  kind: Report["kind"];
  /** Which of several refunds of one payment. */
  part?: string;
  /** Such as "5,000.50". Written in naira, so mixing up naira and kobo is caught. */
  shown: string;
  fee?: string | undefined;
  currency?: string;
  /** Milliseconds, or the first and last of a day when only a date is given. */
  at: number | readonly [number, number];
  references?: Report["references"];
  account?: string;
  payer?: string;
  words?: string;
  includes?: Report["includes"];
};

export type Samples = {
  /** Made up. A real key or customer never goes in a sample. */
  secrets: Secrets;
  /** What the owner chose, for a connection that needs a format. */
  saved?: unknown;
  /** The headers a real message comes with. None, when the signature travels inside the message. */
  sign?: (body: string, secrets: Secrets, now: number) => Record<string, string>;
  messages: { what: string; body: string; means: Meaning[]; orders?: Incoming[]; chats?: Said[] }[];
  /** What this source never tells anyone, with no way to test it. Say so, or show a sample. */
  neverGives?: ("fee" | "reversal" | "unfinished")[];
  /** The provider's good answer to each operation. */
  answers?: Record<string, string>;
  /** Writes a message about any made-up sale, for the demo. `time` is "2026-12-20 09:15", Nigerian. */
  tells?: (sale: { number: string; time: string; who: string; naira: number }) => string;
  /** The same for an order placed in a made-up shop, at `at`. */
  places?: (order: {
    number: number;
    at: number;
    who: string;
    lines: { what: string; many: number; naira: number }[];
  }) => string;
  /** The same for what someone writes in a chat. */
  writes?: (said: {
    number: number;
    at: number;
    who: string;
    phone: string;
    words: string;
  }) => string;
  /** What `fetch` should find in them. */
  fetched?: Meaning[];
  fetchedOrders?: Incoming[];
};

/** When every sample arrives. A message that holds no date happened then. */
export const ARRIVED = Date.UTC(2026, 11, 2, 12);
const LONG_AGO = new Date(Date.UTC(2026, 0, 1));
const bytes = (text: string) => new Uint8Array(Buffer.from(text));

/**
 * The same tests for every connection. Returns what is wrong, one line each, so that a test can
 * prove that every kind of fault is found.
 */
export async function faults(connector: Connector, samples: Samples): Promise<string[]> {
  const found = new Set<string>();
  const fault = (text: string) => found.add(text);
  const { messages, secrets, neverGives = [] } = samples;

  // It describes itself.
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(connector.name) || !connector.title.trim())
    fault("needs a name and a title");
  for (const operation of connector.operations) {
    const problem = operationProblem(operation);
    if (problem) fault(`operation ${operation.name}: ${problem}`);
  }

  // The owner can set it up, and is told what it can't see.
  const { keys = [], steps = [], limits = [] } = connector;
  const asked = keys.map(({ name }) => name).sort();
  if ((connector.verify || connector.check || connector.fetch) && !keys.length)
    fault("uses a key, but never asks the owner for one");
  if (keys.length && asked.join() !== Object.keys(secrets).sort().join())
    fault("asks for other keys than its samples use");
  if (keys.some((k) => !/^[a-zA-Z]{1,40}$/.test(k.name) || !k.label.trim() || !k.hint.trim()))
    fault("needs a name, a label and a hint for each key");
  if (keys.some(({ opens }) => opens) && !connector.fetch && !connector.check)
    fault("asks for a key to look records up, but never does");
  if (keys.length && !steps.length) fault("does not say how to get its key");
  if (keys.length && neverGives.length && !limits.length)
    fault("does not tell the owner what it can't see");

  // It reads each sample correctly, and the same way every time and in any order.
  const read = (body: string) => {
    try {
      const read = connector.translate(bytes(body), samples.saved, ARRIVED);
      const { reports, orders = [], chats = [], problems } = read;
      if ([reports, orders, chats, problems].every(Array.isArray))
        return { reports, orders, chats, problems };
      fault("must always give a list of reports and a list of problems");
      return { reports: [], orders: [], chats: [], problems: [{ why: "no lists" }] };
    } catch {
      fault("throws instead of explaining a problem");
      return { reports: [], orders: [], chats: [], problems: [{ why: "thrown" }] };
    }
  };
  for (const { what, body, means, orders: placed = [], chats: said = [] } of messages) {
    const { reports, orders, chats } = read(body);
    if (stable(chats) !== stable(said)) fault(`misreads the chat in "${what}"`);
    for (const problem of chats.map((one) => saidProblem(one)))
      if (problem) fault(`gives an impossible chat for "${what}": ${problem}`);
    if (stable(orders) !== stable(placed)) fault(`misreads the order in "${what}"`);
    for (const problem of orders.map((one) => incomingProblem(one)))
      if (problem) fault(`gives an impossible order for "${what}": ${problem}`);
    const wanted = means.map(toReport);
    if (stable(reports) !== stable(wanted))
      fault(`misreads "${what}": ${difference(reports, wanted)}`);
    for (const problem of reports.map((r) => reportProblem(r)))
      if (problem) fault(`gives an impossible report for "${what}": ${problem}`);
  }
  const forwards = messages.map(({ body }) => stable(read(body)));
  const backwards = [...messages].reverse().map(({ body }) => stable(read(body)));
  if (forwards.join() !== backwards.reverse().join())
    fault("reads the same message differently the second time, or in another order");

  // The samples are worth something.
  const all = messages.flatMap(({ means }) => means);
  const payments = all.filter(({ kind }) => kind === "payment");
  const orders = messages.flatMap((message) => message.orders ?? []);
  if (connector.brings === "orders") worthOfOrders(orders, all.length, fault);
  else if (connector.brings === "chats") {
    if (all.length || orders.length) fault("what someone writes is not a payment or an order");
    if (!messages.some(({ chats = [] }) => chats.length > 1))
      fault("has no sample of several messages at once");
    if (messages.every(({ chats = [] }) => chats.length))
      fault("has no sample of something that is not kept");
  } else {
    if (messages.some(({ chats = [] }) => chats.length)) fault("brings chats, and doesn't say so");
    if (orders.length) fault("brings orders, and doesn't say so");
    if (!payments.length) fault("has no sample of a payment");
    if (!all.some(({ shown }) => !/^[^.]*(\.00?)?$/.test(shown)))
      fault("has no sample with kobo in it, so naira and kobo could be mixed up");
    if (!neverGives.includes("fee") && !payments.some(({ fee }) => fee !== undefined))
      fault("has no sample with a fee");
    if (!neverGives.includes("unfinished") && !messages.some(({ means }) => !means.length))
      fault("has no sample of a payment that is not finished");
    const reversed = all.filter(({ kind }) => kind === "reversal");
    if (!neverGives.includes("reversal") && !reversed.length)
      fault("has no sample of money sent back");
    if (reversed.some(({ record }) => !payments.some((p) => p.record === record)))
      fault("money sent back must carry the number of its payment");
    if (new Set(reversed.map((r) => `${r.record} ${r.part}`)).size < reversed.length)
      fault("two refunds of one payment need numbers of their own");
  }

  // A strange message is explained, never guessed at, thrown at us, or repeated in the explanation.
  const secret = "08030000000";
  const first = messages[0]?.body ?? "";
  for (const body of [
    "",
    secret,
    "null",
    "[]",
    "{}",
    `{"id":"${secret}"}`,
    "\u0000\ufffd",
    first.slice(0, -9),
  ]) {
    const { reports, orders: placed, chats, problems } = read(body);
    if (chats.length) fault("makes a chat out of a broken message");
    if (reports.length) fault("makes a payment out of a broken message");
    if (placed.length) fault("makes an order out of a broken message");
    if (!problems.length) fault("says nothing about a broken message");
    if (problems.some(({ why }) => why.includes(secret))) fault("repeats what a message said");
  }

  // JSON allows a number too large to hold. It must not stop the program or become money.
  const huge = read(first.replaceAll(/:\s*[\d.]+/g, ":1e999"));
  if (
    first.includes(":") &&
    huge.reports.some((r) => !reportProblem(r) && !stable(read(first)).includes(`${r.amount}n`))
  )
    fault("makes a payment out of an impossible number");

  if (first.includes(":") && huge.orders.some((one) => "order" in asOrder(one)))
    fault("makes an order out of an impossible number");

  signatures(connector, samples, fault);
  await calls(connector, samples, secrets, fault);
  return [...found];
}

/** The same care for orders: every state is shown, and the lines come to the total. */
function worthOfOrders(orders: Incoming[], payments: number, fault: Fault) {
  if (payments) fault("a shop's word is not a payment");
  for (const state of ["open", "closed", "unfinished"] as const)
    if (!orders.some((one) => one.state === state))
      fault(`has no sample of an order that is ${state}`);
  const open = orders.filter(({ state }) => state === "open");
  if (!open.some(({ total }) => !/^[^.]*(\.00?)?$/.test(total)))
    fault("has no sample with kobo in it, so naira and kobo could be mixed up");
  for (const one of open) {
    const read = asOrder(one);
    if ("problem" in read) fault(`a sample does not make an order: ${read.problem}`);
  }
}

function signatures(connector: Connector, samples: Samples, fault: Fault) {
  const { verify, unsealed, limits = [] } = connector;
  const { sign, messages, secrets } = samples;
  if (!verify !== !sign)
    return fault("must have both a signature check and a signed sample, or neither");
  if (!verify || !sign) return;
  const holds = (body: string, headers: Record<string, string>, keys: Secrets) => {
    try {
      return verify(bytes(body), new Headers(headers), keys, ARRIVED);
    } catch {
      return false; // the receiver treats this as "does not hold" too
    }
  };
  if (unsealed?.length && !limits.some((limit) => /\bproves?\b/.test(limit)))
    fault("does not tell the owner what its signature does not prove");
  const open = new Set<Open>();
  for (const { body } of messages) {
    const good = sign(body, secrets, ARRIVED);
    if (!holds(body, good, secrets)) fault("refuses a good signature");
    const edited = body.replace(/\d/, (digit) => String((Number(digit) + 1) % 10));
    if (unsealed) {
      const before = connector.translate(bytes(body), samples.saved, ARRIVED).reports;
      for (const other of everyEdit(body))
        if (holds(other, good, secrets))
          for (const part of changed(
            before,
            connector.translate(bytes(other), samples.saved, ARRIVED).reports,
          ))
            open.add(part);
    } else if (
      holds(`${body} `, good, secrets) ||
      (edited !== body && holds(edited, good, secrets))
    )
      fault("accepts a message that was edited");
    // One that travels inside the message is among the letters that were changed above.
    const inside = unsealed && !Object.keys(good).length;
    if (!inside && holds(body, {}, secrets)) fault("accepts a message with no signature");
    const other = Object.fromEntries(Object.keys(secrets).map((name) => [name, "another-key"]));
    if (holds(body, good, other)) fault("accepts another key's signature");
    const none = Object.fromEntries(Object.keys(secrets).map((name) => [name, ""]));
    if (holds(body, sign(body, none, ARRIVED), {}) || holds(body, sign(body, none, ARRIVED), none))
      fault("accepts anything when its key is missing");
  }
  for (const part of open)
    if (!unsealed?.includes(part)) fault(`its signature also leaves the ${part} open`);
  for (const part of unsealed ?? [])
    if (!open.has(part)) fault(`its signature covers the ${part}, or no sample shows otherwise`);
}

/** The message with one letter or digit changed, for each of them. */
function* everyEdit(body: string) {
  for (let i = 0; i < body.length; i++) {
    const at = body.charAt(i);
    if (/[a-z\d]/i.test(at))
      yield `${body.slice(0, i)}${/[89yz]/i.test(at) ? "1" : String.fromCharCode(at.charCodeAt(0) + 1)}${body.slice(i + 1)}`;
  }
}

/** Which parts someone could change. Making a message unreadable gains nothing. */
function changed(before: Report[], after: Report[]): Open[] {
  if (!after.length) return [];
  if (before.length !== after.length) return ["number"];
  const parts: [Open, (keyof Report)[]][] = [
    ["number", ["record", "part", "kind"]],
    ["amount", ["amount", "fee", "currency", "includes"]],
    ["date", ["from", "to"]],
    ["details", ["references", "account", "payer", "words"]],
  ];
  return parts
    .filter(([, names]) =>
      after.some((one, i) => names.some((name) => stable(one[name]) !== stable(before[i]?.[name]))),
    )
    .map(([part]) => part);
}

type Fault = (text: string) => void;

async function calls(connector: Connector, samples: Samples, secrets: Secrets, fault: Fault) {
  const { check, fetch } = connector;
  if (!check && !fetch) return;
  const listed = new Set(connector.operations.map(({ name }) => name));
  const provider =
    (status: number, answer: (operation: string) => string): Call =>
    async (operation) => {
      if (!listed.has(operation)) fault(`calls "${operation}", which is not in its list`);
      return { status, body: bytes(answer(operation)) };
    };
  const good = provider(200, (operation) => samples.answers?.[operation] ?? "{}");
  const passes = async (work: () => Promise<unknown> | undefined) => {
    try {
      await work();
      return true;
    } catch {
      return false;
    }
  };

  if (check && !(await passes(() => check(good, secrets)))) fault("refuses a key that works");
  if (fetch) {
    const found: Report[] = [];
    const orders: Incoming[] = [];
    if (
      !(await passes(async () => {
        for (const one of await fetch(good, secrets, LONG_AGO)) {
          const read = connector.translate(one, samples.saved, ARRIVED);
          found.push(...read.reports);
          orders.push(...(read.orders ?? []));
        }
      }))
    )
      fault("can't fetch from a provider that works");
    if (!samples.fetched?.length && !samples.fetchedOrders?.length)
      fault("has no sample of what it fetches");
    if (
      stable(found) !== stable((samples.fetched ?? []).map(toReport)) ||
      stable(orders) !== stable(samples.fetchedOrders ?? [])
    )
      fault("fetches something other than its sample says");
  }

  const bad: [string, Call][] = [
    ["a wrong key", provider(401, () => '{"error":"unauthorised"}')],
    ["a provider that is down", provider(503, () => "")],
    ["a provider that can't be reached", async () => Promise.reject(new Error("unreachable"))],
  ];
  for (const [what, call] of bad) {
    if (check && (await passes(() => check(call, secrets)))) fault(`says a key works with ${what}`);
    if (fetch && (await passes(() => fetch(call, secrets, LONG_AGO))))
      fault(`says nothing was missed with ${what}`);
  }
  const nonsense = provider(200, () => "<html>Sign in</html>");
  if (fetch && (await passes(() => fetch(nonsense, secrets, LONG_AGO))))
    fault("says nothing was missed when the answer makes no sense");
}

function toReport({ shown, fee, at, currency = "NGN", ...rest }: Meaning): Report {
  const money = (text: string) => {
    const read = readMoney(text, currency);
    if (!read.ok) throw new Error(`a sample says "${text}", which is not an amount`);
    return read.money.minor;
  };
  const [from, to] = typeof at === "number" ? [at, at] : at;
  const taken = fee === undefined ? undefined : money(fee);
  return { references: [], ...rest, currency, from, to, amount: money(shown), fee: taken };
}

/** The same text for the same content, whatever the order of its fields. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_, v) => {
    if (typeof v === "bigint") return `${v}n`;
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.fromEntries(
      Object.entries(v)
        .filter(([, x]) => x !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  });

function difference(got: Report[], wanted: Report[]): string {
  if (got.length !== wanted.length) return `${got.length} reports instead of ${wanted.length}`;
  const names = wanted.flatMap((want, i) =>
    Object.keys({ ...want, ...got[i] }).filter(
      (key) => stable(want[key as keyof Report]) !== stable(got[i]?.[key as keyof Report]),
    ),
  );
  return `${[...new Set(names)].join(", ")} differs`;
}
