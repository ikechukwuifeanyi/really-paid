import { randomBytes, randomUUID } from "node:crypto";
import { claimCopy } from "../auth/auth.ts";
import { fieldsOf, formatFrom, guess } from "../connections/anything.ts";
import type { Samples } from "../connections/samples.ts";
import { guessColumns, statementFormat } from "../connections/statement.ts";
import { checkOrder } from "../core/checks.ts";
import type { ListKind } from "../core/lists.ts";
import { readOrder } from "../core/order.ts";
import { openTable } from "../core/table.ts";
import { approveOrder, markOf } from "../db/approvals.ts";
import { sortChats } from "../db/chats.ts";
import { addConnection, saveFormat, setTrusted } from "../db/connections.ts";
import { saveKeys } from "../db/keys.ts";
import { listPayments } from "../db/ledger.ts";
import { allLists, keepFile } from "../db/lists.ts";
import { freeOf, matchPayment } from "../db/matches.ts";
import { keepMessage } from "../db/messages.ts";
import { addOrder, cancelOrder } from "../db/orders.ts";
import { personByEmail } from "../db/people.ts";
import type { Database } from "../db/pool.ts";
import { makeFile } from "../db/sent.ts";
import { acceptList } from "../importer/lists.ts";
import { guessRoles, openList } from "../importer/read.ts";
import { CONNECTORS } from "../receiving/connectors.ts";
import { acceptFile, saveFile } from "../receiving/files.ts";
import { codeHash, receive, sweep } from "../receiving/receive.ts";
import * as shop from "./shop.ts";

const EMAIL = "demo@example.com";
const DAY = 86_400_000;
const LAGOS = 60 * 60_000;
/** The day in Nigeria so many days before `now`, as 2026-12-01. */
const dayOf = (now: number, ago: number) =>
  new Date(now + LAGOS - ago * DAY).toISOString().slice(0, 10);

export type Settings = { setupCode: string; masterKey: string; now?: number };

/** Every step must do what it says. A demo that is half there would teach the wrong thing. */
function must<T>(what: string, given: T, right: (given: T) => boolean = Boolean): NonNullable<T> {
  if (!right(given)) throw new Error(`the demo stopped at: ${what}`);
  return given as NonNullable<T>;
}

/**
 * Fills a new copy with the made-up shop, through the same doors that a real one uses. Gives back how to
 * sign in, or nothing when this copy has ever been used.
 */
export async function fillDemo(
  pool: Database,
  { setupCode, masterKey, now = Date.now() }: Settings,
) {
  const password = randomBytes(12).toString("base64url");
  const owner = { name: "Ada Obi", email: EMAIL, password };
  if ((await claimCopy(pool, setupCode, owner, setupCode, true)) !== "done") return undefined;
  const me = `person:${must("the owner", await personByEmail(pool, EMAIL)).id}`;

  await money(pool, masterKey, me, now);
  for (const [kind, file] of [
    ["products", shop.PRODUCTS],
    ["customers", shop.CUSTOMERS],
    ["balances", shop.BALANCES],
  ] as const)
    await list(pool, kind, file, me);
  await orders(pool, me);
  await onlineShop(pool, masterKey, me);
  await shopLine(pool, masterKey, me);
  for (const words of shop.MESSAGES) await keepMessage(pool, randomUUID(), words, me);
  return { email: EMAIL, password };
}

/** The first company whose samples can tell of any sale. No brand is known by name here. */
async function terminal() {
  for (const { name, verify } of CONNECTORS.values()) {
    if (!verify) continue;
    const made: { default: Samples } = await import(`../../connectors/${name}/samples.ts`);
    const { sign, tells } = made.default;
    if (sign && tells) return { name, sign, tells };
  }
  throw new Error("No connection can tell of a made-up sale.");
}

async function money(pool: Database, masterKey: string, me: string, now: number) {
  const secret = randomBytes(24).toString("base64url");
  const add = async (connector: string, label: string, needsFormat: boolean) => {
    const code = randomBytes(24).toString("base64url");
    const given = { connector, label, needsFormat, codeHash: codeHash(code) };
    return { code, id: await addConnection(pool, given, me) };
  };
  const desk = {
    ...{ pool, connectors: CONNECTORS, nudge: async () => {} },
    secrets: async () => ({ webhookSecret: secret }),
  };
  const tell = async (code: string, body: string, headers = {}) => {
    const url = "https://made-up.example/in";
    const answer = await receive(desk, code, new Request(url, { method: "POST", body, headers }));
    must("a message", answer.status, (status) => status === 200);
  };

  // The alerts from the bank, passed on by an app on the phone.
  const alerts = await add("anything", "Bank alerts", true);
  const told = shop.TRANSFERS.map(([ago, time, sender, amount], i) => ({
    ...{ reference: `TRF-${1001 + i}`, amount, date: `${dayOf(now, ago)} ${time}:00`, sender },
    session: `000013${dayOf(now, ago).replaceAll("-", "")}${String(7_351 + i * 977).padStart(16, "0")}`,
  }));
  const fields = fieldsOf(Buffer.from(JSON.stringify(told[0])));
  const format = formatFrom(fields, guess(fields));
  must("the fields of an alert", !("problem" in format));
  await saveFormat(pool, alerts.id, format, undefined, me);
  await setTrusted(pool, alerts.id, true, me);
  for (const alert of told) await tell(alerts.code, JSON.stringify(alert));

  // The POS, signed as the company signs.
  const { name, sign, tells } = await terminal();
  const pos = await add(name, "POS at the counter", false);
  await saveKeys(pool, masterKey, pos.id, { webhookSecret: secret }, me);
  for (const [i, [ago, time, who, naira]] of shop.POS.entries()) {
    const sale = { number: `POS-${2001 + i}`, time: `${dayOf(now, ago)} ${time}`, who, naira };
    const body = tells(sale);
    await tell(pos.code, body, sign(body, { webhookSecret: secret }, now));
  }
  await sweep(desk);
  await paymentsAre(pool, shop.TRANSFERS.length + shop.POS.length);

  // The bank's own statement, up to yesterday.
  const bank = await addConnection(
    pool,
    {
      connector: "statement",
      label: "Main account",
      needsFormat: true,
      needsApproval: true,
    },
    me,
  );
  const file = Buffer.from(statementFile(told, now));
  const notice = must("the statement", await saveFile(pool, bank, file));
  const table = openTable(file);
  const header = must("the statement's columns", "rows" in table ? table.rows[0] : undefined);
  const meaning = statementFormat(header, guessColumns(header), {
    ...{ dates: "day first", lumps: ["POS SETTLEMENT"], skip: [] },
  });
  if ("problem" in meaning) throw new Error(meaning.problem);
  const accepted = await acceptFile(pool, bank, notice, meaning, false, me);
  must("counting the statement", accepted, (answer) => answer === "accepted");
  await sweep(desk);
  await paymentsAre(pool, shop.TRANSFERS.length + shop.POS.length, shop.TRANSFERS.length);
}

/** Connects the first ready-made kind whose samples can write what is asked, and sends it all in. */
async function arriving(
  pool: Database,
  masterKey: string,
  me: string,
  [label, write]: [string, (samples: Samples) => string[] | undefined],
) {
  for (const { name, keys = [], mail } of CONNECTORS.values()) {
    if (!keys.length || mail) continue;
    const { default: samples }: { default: Samples } = await import(
      `../../connectors/${name}/samples.ts`
    );
    const bodies = samples.sign && write(samples);
    if (!bodies) continue;
    const secret = randomBytes(24).toString("base64url");
    const secrets = Object.fromEntries(
      keys.filter(({ opens }) => !opens).map((key) => [key.name, secret]),
    );
    const code = randomBytes(24).toString("base64url");
    const given = { connector: name, label, needsFormat: false, codeHash: codeHash(code) };
    const id = await addConnection(pool, given, me);
    await saveKeys(pool, masterKey, id, secrets, me);
    const desk = {
      ...{ pool, connectors: CONNECTORS },
      nudge: async () => {},
      secrets: async () => secrets,
    };
    for (const body of bodies) {
      const url = "https://made-up.example/in";
      const headers = samples.sign?.(body, secrets, Date.now()) ?? {};
      const answer = await receive(desk, code, new Request(url, { method: "POST", body, headers }));
      must("what came in by itself", answer.status, (status) => status === 200);
    }
    await sweep(desk);
    return;
  }
}

const onlineShop = (pool: Database, masterKey: string, me: string) =>
  arriving(pool, masterKey, me, [
    "Online shop",
    ({ places }) =>
      places &&
      shop.SHOP_ORDERS.map(({ customer, lines }, i) =>
        places({
          // Just after the shop was connected: what it sold before is not brought in.
          ...{ number: 1041 + i, at: Date.now() + 1000 * (i + 1), who: customer },
          lines: lines.map(([what, many, naira]) => ({
            ...{ what, many: Number(many), naira: Number(naira) },
          })),
        }),
      ),
  ]);

/** What customers write to the shop's own number: one order in three messages, and some talk. */
async function shopLine(pool: Database, masterKey: string, me: string) {
  await arriving(pool, masterKey, me, [
    "Shop WhatsApp",
    ({ writes }) =>
      writes &&
      shop.CHATS.map(([who, phone, words], i) =>
        writes({ number: i + 1, at: Date.now(), who, phone, words }),
      ),
  ]);
  // They have finished writing: in a demo nobody waits two minutes.
  await sortChats(pool, Date.now() + 3 * 60_000);
}

/** The program's own worker reads messages too, so what it holds is waited for. */
async function paymentsAre(pool: Database, count: number, confirmed = 0) {
  for (let i = 0; i < 100; i++) {
    const { payments } = await listPayments(pool, 1, 200);
    const sure = payments.filter(({ trust }) => trust === "confirmed").length;
    if (payments.length === count && sure === confirmed) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("the demo stopped at: reading the payments");
}

type Told = { amount: number; sender: string; session: string };
function statementFile(told: Told[], now: number) {
  const dated = (ago: number) => dayOf(now, ago).split("-").reverse().join("/");
  const lines: { ago: number; about: string; out?: number; in?: number }[] = [
    ...shop.TRANSFERS.map(([ago], i) => {
      const { amount, sender, session } = told[i] as Told;
      return { ago, about: `NIP ${session} ${sender.toUpperCase()}`, in: amount };
    }),
    // What the POS took on a day comes in as one amount, a day later.
    ...[...new Set(shop.POS.map(([ago]) => ago))]
      .filter((ago) => ago > 2)
      .map((ago) => {
        const taken = shop.POS.filter(([day]) => day === ago).reduce((n, [, , , x]) => n + x, 0);
        return { ago: ago - 1, about: "POS SETTLEMENT", in: taken };
      }),
    {
      ago: shop.UNCLEAR[0],
      about: `TRF FROM ${shop.UNCLEAR[2].toUpperCase()}`,
      in: shop.UNCLEAR[3],
    },
    { ago: 10, about: "RENT", out: 60_000 },
    { ago: 5, about: "SUPPLIER", out: 150_000 },
  ];
  let balance = 40_000;
  const rows = lines
    .sort((a, b) => b.ago - a.ago)
    .map((line) => {
      balance += (line.in ?? 0) - (line.out ?? 0);
      return [dated(line.ago), line.about, line.out ?? "", line.in ?? "", balance].join(",");
    });
  return ["Date,Narration,Debit,Credit,Balance", ...rows].join("\n");
}

async function list(pool: Database, kind: ListKind, csv: string, me: string) {
  const body = Buffer.from(csv);
  const opened = openList(kind, body);
  if ("problem" in opened) throw new Error(opened.problem);
  const file = must("a list", await keepFile(pool, kind, body, me));
  const roles = guessRoles(kind, opened.header);
  const given = { kind, file, roles, seen: undefined, sure: false };
  must(`the list of ${kind}`, await acceptList(pool, given, me), (answer) => answer === "accepted");
}

async function orders(pool: Database, me: string) {
  const lists = await allLists(pool);
  const { payments } = await listPayments(pool, 1, 200);
  // All of those that go out together come first, so that the file has those and no others.
  for (const made of shop.ORDERS) {
    const id = randomUUID();
    const lines = made.lines.map(([what, quantity, price]) => ({ what, quantity, price }));
    const read = readOrder({ customer: made.customer, note: "", lines });
    if ("problem" in read) throw new Error(read.problem);
    const message = made.message && randomUUID();
    if (message) await keepMessage(pool, message, made.message as string, me);
    must("an order", await addOrder(pool, id, read.order, me, message), (done) => done === true);
    if (made.approved) {
      const seen = { version: 1, doubts: markOf(checkOrder(read.order, lists).doubts), sure: true };
      must("approving", await approveOrder(pool, id, seen, me), (answer) => answer === "approved");
    }
    if (made.paid) {
      const [who, naira] = made.paid;
      const payment = must(
        "finding a payment",
        payments.find(
          (p) => p.amount === BigInt(naira) * 100n && p.payer?.toUpperCase() === who.toUpperCase(),
        ),
      ).id;
      const seenFree = await freeOf(pool, payment);
      const matched = await matchPayment(
        pool,
        { order: { id }, payment, amount: undefined, seenFree },
        me,
      );
      must("matching", matched, (answer) => typeof answer === "object" && "order" in answer);
    }
    if (made.cancelled) must("cancelling", await cancelOrder(pool, id, 1, true, me));
    const last = shop.ORDERS.findLastIndex(({ sent }) => sent);
    if (shop.ORDERS.indexOf(made) === last)
      must("the file", await makeFile(pool, randomUUID(), me));
  }
}
