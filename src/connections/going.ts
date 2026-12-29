import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { OrderOut } from "../core/going.ts";
import { guardedClient, operationProblem, operationsOf, type Wiring } from "./client.ts";
import {
  type Call,
  type Connector,
  NotAnswered,
  type Operation,
  type Secrets,
} from "./contract.ts";

/** One call, as the other company sees it. */
export type Asked = { method: string; url: URL; headers: Record<string, string>; body: string };
export type Answered = { status: number; body: string };
/** A made-up account that behaves as the company's documents say. */
export type Account = {
  answer: (asked: Asked) => Answered;
  /** Every order it holds now: our mark on it, whose it is, and what it comes to in naira. */
  holds: () => { reference: string; customer: string; naira: number }[];
};
export type GoingSamples = {
  /** What the owner pastes, all made up. */
  given: Secrets;
  /** Pasted wrongly, and a word that the answer must hold. */
  wrong: { given: Secrets; says: string }[];
  account: () => Account;
};

/** How an answer can go wrong on its way. "lost": it was done there, and we never hear of it. */
export type Trouble = "lost" | "unreachable" | "key" | "down" | "busy" | "page";
const BROKEN: Record<Exclude<Trouble, "lost" | "unreachable">, Answered> = {
  key: { status: 401, body: "{}" },
  down: { status: 503, body: "" },
  busy: { status: 429, body: "{}" },
  page: { status: 200, body: "<html>Sign in</html>" },
};

/** The guard's own rules stay on. Only where it connects is replaced. */
export function madeUp(
  account: Pick<Account, "answer">,
  trouble: (asked: Asked) => Trouble | undefined = () => undefined,
): Partial<Wiring> {
  const request = (
    url: URL,
    { method, headers }: { method: string; headers: Record<string, string> },
    done: (response: Readable & { statusCode?: number }) => void,
  ) => {
    const asking = Object.assign(new EventEmitter(), {
      destroy: () => {},
      end: (body = "") => {
        const asked = { method, url, headers, body: String(body) };
        const bad = trouble(asked);
        const good = bad === undefined || bad === "lost" ? account.answer(asked) : undefined;
        queueMicrotask(() => {
          if (bad === "lost" || bad === "unreachable") return asking.emit("error", new Error(bad));
          const { status, body: text } = bad ? BROKEN[bad] : (good as Answered);
          done(Object.assign(Readable.from([Buffer.from(text)]), { statusCode: status }));
        });
      },
    });
    return asking;
  };
  return {
    resolve: async () => [{ address: "203.0.113.1", family: 4 }],
    isPublic: () => true,
    request: request as unknown as Wiring["request"],
  };
}
export const madeUpClient =
  (...given: Parameters<typeof madeUp>) =>
  (operations: Operation[]): Call =>
    guardedClient(operations, madeUp(...given));

const NOW = Date.UTC(2026, 11, 2, 12);
/** 0.5 of something, kobo, a discount, and words that a spreadsheet could take for a sum. */
const ORDER: OrderOut = {
  ...{ reference: "RP-117-1-3f9a2c41", number: "117", customer: "Ada  Obi", currency: "NGN" },
  ...{ approvedAt: new Date(NOW), approvedBy: "Musa", note: "Gate 2", total: 171_250_25n },
  lines: [
    { what: "Rice, 50 kg", milli: 2000n, price: 85_000_00n, amount: 170_000_00n },
    { what: "=SUM(A1:A9)", milli: 500n, price: 3_500_50n, amount: 1_750_25n },
    { what: "Discount", milli: 1000n, price: -500_00n, amount: -500_00n },
  ],
};
const plain = (name: string) => name.replaceAll(/\s+/g, " ").trim();

/** The same tests for everything that orders go to. Returns what is wrong, one line each. */
export async function goingFaults(connector: Connector, samples: GoingSamples): Promise<string[]> {
  const found = new Set<string>();
  const fault = (text: string) => found.add(text);
  const { takes, joins, operations, keys = [], steps = [], limits = [] } = connector;
  if (!takes || !joins) return ["must be able to join, find and put"];
  for (const operation of operations) {
    const problem = operationProblem(operation);
    if (problem) fault(`operation ${operation.name}: ${problem}`);
    if (operation.effect === "alert") fault(`operation ${operation.name}: sends no alerts`);
  }
  if (!connector.title.trim() || !connector.gives || !takes.as.trim())
    fault("does not say what an order becomes there");
  if (!steps.length || !limits.length) fault("needs steps, and what the owner must know");
  if (keys.some(({ name, label, hint }) => !/^[a-zA-Z]{1,40}$/.test(name) || !label || !hint))
    fault("needs a name, a label and a hint for each key");
  if (Object.keys(samples.given).some((name) => !keys.some((key) => key.name === name)))
    fault("its samples paste something it never asks for");
  if (
    connector.verify ||
    connector.fetch ||
    connector.translate(new Uint8Array(), {}, 0).reports[0]
  )
    fault("takes orders, and must tell us nothing");

  const calling = (secrets: Secrets, ...given: Parameters<typeof madeUp>) =>
    madeUpClient(...given)(operationsOf(connector, secrets));
  const codeOf = async (work: Promise<unknown>) =>
    work.then(
      () => "nothing",
      (error) => (error instanceof NotAnswered ? error.code : (error?.code ?? "unknown")),
    );

  // The owner sets it up.
  const account = samples.account();
  const joined = await joins(calling(samples.given, account), samples.given, {}).catch(() => ({
    problem: "it throws",
  }));
  if ("problem" in joined) return [...found, `can't join a good account: ${joined.problem}`];
  const secrets = joined.keep;
  for (const { given, says } of samples.wrong) {
    const all = { ...samples.given, ...given };
    const answer = await joins(calling(all, samples.account()), all, {}).catch((error) => ({
      problem: String(error.code),
    }));
    if (!("problem" in answer) || !answer.problem.includes(says))
      fault(`does not say "${says}" when ${Object.keys(given)} is wrong`);
  }
  if (account.holds().length) fault("writes an order while it is set up");

  // It writes one, and finds exactly that one.
  const good = calling(secrets, account);
  const { pass, until } = await takes.enter(good, secrets, NOW);
  if (!(until > NOW && until <= NOW + 24 * 3_600_000)) fault("does not say how long a pass holds");
  if (await takes.find(good, secrets, pass, ORDER.reference)) fault("finds what is not there");
  const put = await takes.put(good, secrets, pass, ORDER);
  const again = await takes.find(good, secrets, pass, ORDER.reference);
  if (!again || again.name !== put.name) fault("does not find what it wrote, by the same name");
  for (const other of ["RP-117-1", "RP-117-1-3f9a2c4", "RP-117-2-3f9a2c41", "P-117-1-3f9a2c41"])
    if (await takes.find(good, secrets, pass, other)) fault("takes another order for this one");
  const [held, ...more] = account.holds();
  if (!held || more.length) fault("must write exactly one order");
  else {
    if (Math.round(held.naira * 100) !== Number(ORDER.total)) fault("the total is another there");
    if (plain(held.customer) !== plain(ORDER.customer)) fault("the customer is another there");
    if (held.reference !== ORDER.reference) fault("our mark is not on it");
  }
  if (put.total !== undefined && put.total !== ORDER.total) fault("reads the total there wrongly");
  const second = { ...ORDER, reference: "RP-118-1-0c55d1e2", number: "118" };
  await takes.put(good, secrets, pass, second);
  if (account.holds().length !== 2) fault("must keep what is there when it writes another");
  if ((await codeOf(takes.put(good, secrets, pass, { ...second, currency: "USD" }))) !== "refused")
    fault("must refuse another currency than naira");

  // "Not there" is only said when it is sure. Otherwise an order would be written twice.
  for (const bad of ["unreachable", "key", "down", "busy", "page"] as const) {
    const call = calling(secrets, account, () => bad);
    if ((await codeOf(takes.find(call, secrets, pass, second.reference))) === "nothing")
      fault(`says that an order is not there when the answer is "${bad}"`);
    if ((await codeOf(takes.put(call, secrets, pass, second))) === "nothing")
      fault(`says that an order is there when the answer is "${bad}"`);
    if ((await codeOf(takes.enter(call, secrets, NOW))) === "nothing")
      fault(`says that a key works when the answer is "${bad}"`);
    const code = await codeOf(takes.find(call, secrets, pass, second.reference));
    if (bad === "key" && code !== "key") fault("does not say that its pass is refused");
    if (["down", "busy", "page"].includes(bad) && ["refused", "key"].includes(code))
      fault(`gives up on an order when the answer is "${bad}"`);
  }
  return [...found];
}
