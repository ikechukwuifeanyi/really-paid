import { createHash } from "node:crypto";
import {
  type Connector,
  reportProblem,
  type Secrets,
  type Translation,
} from "../connections/contract.ts";
import { incomingProblem } from "../core/arriving.ts";
import { type Said, saidProblem } from "../core/chats.ts";
import type { Trust } from "../core/joining.ts";
import { saveChats } from "../db/chats.ts";
import { noteRefusal, type Refused } from "../db/health.ts";
import { findByAddress, type Limits, openNotice, saveNotice, unread } from "../db/notices.ts";
import { saveReading } from "../db/payments.ts";
import type { Database } from "../db/pool.ts";

export type Desk = {
  pool: Database;
  connectors: ReadonlyMap<string, Connector>;
  secrets: (connection: string) => Promise<Secrets>;
  /** Tells the worker there is something to read. Losing this loses nothing: the sweep finds it. */
  nudge: (notice: string) => Promise<void>;
  limits?: Limits;
  longest?: number;
};

const LARGEST = 1024 * 1024; // a message about one payment is a few kilobytes
export const LIMITS: Limits = { perMinute: 300, bytesPerDay: 100 * 1024 * 1024 };
const MOST_REPORTS = 10_000;

export const codeHash = (code: string) => createHash("sha256").update(code).digest();
const log = (event: string, code: string) => console.error(JSON.stringify({ event, code }));
const codeOf = (error: unknown) => {
  const { code, name } = error as { code?: string; name?: string };
  return code ?? name ?? "unknown";
};
const reply = (status: number, word: string, headers = {}) =>
  Response.json({ status: word }, { status, headers });

/** Check the size, find the connection, save the original, answer. Reading comes later. */
export async function receive(desk: Desk, code: string, request: Request): Promise<Response> {
  try {
    // Before the body: a stranger must not make us hold a megabyte.
    const source = await findByAddress(desk.pool, codeHash(code));
    const connector = source && desk.connectors.get(source.connector);
    if (!source || !connector || connector.mail) return reply(404, "unknown address");

    const body = await readBody(request, desk.longest ?? 10_000, connector.largest);
    if (body === "too large") return reply(413, "too large");
    if (!body?.length) return reply(400, "empty or broken off");

    // The owner must hear of a wrong key. Not being able to write it down changes no answer.
    const refused = (why: Refused) =>
      noteRefusal(desk.pool, source.id, why).catch((e) => log("message.refusal_lost", codeOf(e)));
    const secrets = async () => {
      try {
        return await desk.secrets(source.id);
      } catch (error) {
        if (codeOf(error) === "key_not_opened") await refused("message.key_not_opened");
        throw error;
      }
    };
    const signed = connector.verify
      ? signatureHolds(connector, body, request.headers, await secrets())
      : false;
    if (!signed && connector.hello?.(body)) return reply(200, "hello");
    if (connector.verify && !signed && connector.unsigned !== "claim") {
      log("message.refused", "bad_signature");
      await refused("message.bad_signature");
      return reply(401, "signature does not match");
    }
    const trust = signed || source.trusted ? "reported" : "claimed";
    const limits = desk.limits ?? LIMITS;
    const saved = await keep(desk, { id: source.id, connector }, body, trust, limits);
    if (saved === "nothing") return reply(200, "nothing to keep");
    if (saved === "full") return reply(429, "too many", { "retry-after": "60" });
    if (saved !== "known")
      await desk.nudge(saved.id).catch((error) => log("message.nudge_failed", codeOf(error)));
    return reply(200, "saved");
  } catch (error) {
    log("message.not_saved", codeOf(error));
    // "Try again" is the honest answer: nothing was kept.
    return reply(503, "try again", { "retry-after": "60" });
  }
}

/** Keeps what one message says: the original, or for what people wrote only the words and a receipt. */
export async function keep(
  { pool }: Pick<Desk, "pool">,
  { id, connector }: { id: string; connector: Connector },
  body: Buffer,
  trust: Trust,
  limits: Limits,
): Promise<{ id: string } | "known" | "full" | "nothing"> {
  if (connector.brings !== "chats") return saveNotice(pool, id, body, trust, limits);
  const { chats, problems } = translate(connector, body, undefined, Date.now());
  if (!chats.length && !problems.length) return "nothing";
  // The words first: if we stop in between, it comes again, and each is kept once.
  if ((await saveChats(pool, id, chats, limits.perMinute)) === "full") return "full";
  return saveNotice(pool, id, receipt(chats, problems), trust, limits);
}

function signatureHolds(connector: Connector, body: Buffer, headers: Headers, secrets: Secrets) {
  try {
    return connector.verify?.(body, headers, secrets, Date.now()) === true;
  } catch {
    return false; // a signature that can't even be read is not a signature
  }
}

/** Answers a provider that opens the address to see whether it is ours. */
export async function greet(desk: Pick<Desk, "pool" | "connectors">, code: string, url: string) {
  try {
    const source = await findByAddress(desk.pool, codeHash(code));
    const connector = source && desk.connectors.get(source.connector);
    const word = connector?.greets?.(new URL(url).searchParams);
    // It goes back to whoever asks, so it can never be a page or a script.
    if (!word || !/^[\w-]{1,200}$/.test(word)) return reply(404, "unknown address");
    const headers = { "content-type": "text/plain", "x-content-type-options": "nosniff" };
    return new Response(word, { headers });
  } catch (error) {
    log("message.not_greeted", codeOf(error));
    return reply(503, "try again", { "retry-after": "60" });
  }
}

/** All that the history keeps of a chat: which messages came, and what could not be read. */
const receipt = (chats: Said[], problems: Problems) =>
  Buffer.from(
    JSON.stringify({
      chats: chats.map(({ record }) => codeHash(record).toString("hex")),
      problems,
    }),
  );
function readReceipt(body: Buffer): Problems {
  try {
    const { problems } = JSON.parse(body.toString());
    return Array.isArray(problems) ? problems : [];
  } catch {
    return [{ why: "it could not be read" }];
  }
}

/** Nothing (null) means it was empty, cut off or too slow. */
export async function readBody(
  request: Request,
  longest: number,
  largest = LARGEST,
): Promise<Buffer | "too large" | null> {
  if (Number(request.headers.get("content-length") ?? 0) > largest) return "too large";
  if (!request.body) return null;
  const reader = request.body.getReader();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    reader.cancel().catch(() => {});
  }, longest);
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > largest) {
        reader.cancel().catch(() => {});
        return "too large";
      }
      parts.push(value);
    }
  } catch {
    return null; // the sender hung up
  } finally {
    clearTimeout(timer);
  }
  // Cancelling looks like a normal end, so half a message must not pass for a whole one.
  return late ? null : Buffer.concat(parts);
}

/** Turns one saved original into evidence and payments. Safe to run twice, or at the same time. */
export async function readNotice(desk: Pick<Desk, "pool" | "connectors">, id: string) {
  const notice = await openNotice(desk.pool, id);
  if (!notice) return false;
  const connector = desk.connectors.get(notice.connector);
  if (!connector) {
    // It stays unread, and is tried again. Someone has to hear about it.
    log("message.read_failed", "unknown_connector");
    return false;
  }
  if (connector.brings === "chats")
    return saveReading(desk.pool, id, notice.format_id, [], readReceipt(notice.body), []);
  const { reports, orders, problems } = translate(
    ...([connector, notice.body, notice.format, notice.received_at.getTime()] as const),
  );
  return saveReading(desk.pool, id, notice.format_id, reports, problems, orders);
}

type Problems = Translation["problems"];
function translate(connector: Connector, body: Buffer, format: unknown, arrived: number) {
  try {
    const {
      reports,
      orders = [],
      chats = [],
      problems,
    } = connector.translate(body, format ?? undefined, arrived);
    if (reports.length + orders.length + chats.length > MOST_REPORTS)
      return {
        reports: [],
        orders: [],
        chats: [],
        problems: [{ why: `it has more than ${MOST_REPORTS} records` }],
      };
    const checked = reports.map((report) => ({ report, why: reportProblem(report) }));
    const placed = orders.map((order) => ({ order, why: incomingProblem(order) }));
    const said = chats.map((one) => ({ one, why: saidProblem(one) }));
    return {
      chats: said.filter(({ why }) => !why).map(({ one }) => one),
      reports: checked.filter(({ why }) => !why).map(({ report }) => report),
      orders: placed.filter(({ why }) => !why).map(({ order }) => order),
      problems: [
        ...problems.map(({ line, why, back }) => ({
          line,
          why: why.slice(0, 200),
          back: back?.slice(0, 200),
        })),
        ...[...checked, ...placed, ...said].flatMap(({ why }) =>
          why ? [{ why: `a record was left out: ${why}` }] : [],
        ),
      ],
    };
  } catch (error) {
    log("message.unreadable", codeOf(error));
    return { reports: [], orders: [], chats: [], problems: [{ why: "it could not be read" }] };
  }
}

/** Reads whatever was saved but never read. One bad message does not hold up the rest. */
export async function sweep(desk: Pick<Desk, "pool" | "connectors">): Promise<number> {
  let [count, last] = [0, undefined as string | undefined];
  for (;;) {
    const ids = await unread(desk.pool, last);
    for (const id of ids) {
      try {
        if (await readNotice(desk, id)) count++;
      } catch (error) {
        log("message.read_failed", codeOf(error));
      }
    }
    last = ids.at(-1);
    if (ids.length < 100) return count;
  }
}
