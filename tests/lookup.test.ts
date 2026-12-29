import { afterEach, beforeEach, expect, test } from "vitest";
import paystack from "../connectors/paystack/connector.ts";
import samples from "../connectors/paystack/samples.ts";
import type { Call } from "../src/connections/contract.ts";
import { whatWaits } from "../src/db/alerts.ts";
import { listAttention, sayOf } from "../src/db/attention.ts";
import { goingBack } from "../src/db/back.ts";
import { saveKeys } from "../src/db/keys.ts";
import { dueForLookup } from "../src/db/lookups.ts";
import { listLumps, lumpParts } from "../src/db/lumps.ts";
import { undoJoin } from "../src/db/payments.ts";
import { type LookupDesk, lookUp, lookUpDue } from "../src/receiving/lookup.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, FAKES, message, report, write } from "./fake.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
// Equal money from two tests would be a question for a person, so they share nothing.
beforeEach(async () => {
  db = await migratedDatabase();
});
afterEach(() => db.drop());

const connectors = new Map([...FAKES, ["paystack", paystack]]);
const answers = samples.answers ?? {};
const bytes = (text: string) => Buffer.from(text);
const asked: { operation: string; query: Record<string, string> }[] = [];
const provider =
  (change: Record<string, string> = {}, status = 200): Call =>
  async (operation, given) => {
    asked.push({ operation, query: given?.query ?? {} });
    return { status, body: bytes({ ...answers, ...change }[operation] ?? "") };
  };
const looking = (call: Call, secrets = samples.secrets): LookupDesk => ({
  pool: db.pool,
  connectors,
  secrets: async () => secrets,
  client: () => call,
});
const rows = async (sql: string, given: unknown[] = []) => (await db.pool.query(sql, given)).rows;
const payments = (connection: string) =>
  rows(
    `SELECT DISTINCT p.amount_minor::int AS amount, p.trust, p.reversed_minor::int AS back
     FROM payment_now p JOIN payment_evidence pe ON pe.payment_id = p.id AND pe.undone_at IS NULL
     JOIN evidence e ON e.id = pe.evidence_id WHERE e.connection_id = $1`,
    [connection],
  );
const tell = async (code: string, body: string) => {
  const headers = samples.sign?.(body, samples.secrets, Date.now());
  const at = desk(db.pool, { connectors, secrets: async () => samples.secrets });
  expect((await receive(at, code, message(body, headers))).status).toBe(200);
  await sweep(at);
};
/** A line on the bank statement: a lump sum, or something counted as a customer's payment. */
const bankLine = async (amount: bigint, kind: "settlement" | "payment", day = 3) => {
  const { id } = await connect(db.pool, "fake-plain");
  const from = Date.UTC(2026, 11, day - 1, 23);
  await rows("INSERT INTO notice (connection_id, body, trust) VALUES ($1, $2, 'confirmed')", [
    id,
    bytes(write(report({ kind, amount, from, to: from + 86_399_999 }))),
  ]);
  await sweep(desk(db.pool, { connectors }));
};

test("a message that was lost is found, and the lump sum adds up to the bank deposit", async () => {
  const { id } = await connect(db.pool, "paystack");
  expect(await payments(id)).toEqual([]); // nothing was ever delivered
  expect(await lookUp(looking(provider()), id)).toBe("ok");
  expect(await payments(id)).toEqual([{ amount: 1000050, trust: "confirmed", back: 300050 }]);

  await bankLine(674999n, "settlement");
  const [lump, ...others] = await listLumps(db.pool, id);
  expect(others).toEqual([]);
  expect(lump).toMatchObject({
    amount: 674999n,
    paid: 1000050n,
    fees: 25001n,
    sentBack: 300050n,
    unexplained: 0n,
    bank: "arrived",
    alsoCounted: undefined,
  });
  expect(await lumpParts(db.pool, lump?.id ?? "")).toMatchObject([
    { kind: "payment", amount: 1000050n, payment: expect.any(String), payer: "Ada Obi" },
    { kind: "reversal", amount: 300050n },
  ]);
});

test("a message and a look-up of the same money count once, however often we look", async () => {
  const { id, code } = await connect(db.pool, "paystack");
  await tell(code, samples.messages[0]?.body ?? "");
  await tell(code, samples.messages[2]?.body ?? "");
  expect(await payments(id)).toEqual([{ amount: 1000050, trust: "reported", back: 300050 }]);
  for (let i = 0; i < 3; i++) expect(await lookUp(looking(provider()), id)).toBe("ok");
  // The refund has one number in the message and another in the list. It is still one refund.
  expect(await payments(id)).toEqual([{ amount: 1000050, trust: "confirmed", back: 300050 }]);
  await tell(code, ` ${samples.messages[0]?.body}`);
  expect(await payments(id)).toHaveLength(1);
  const found = await rows("SELECT records FROM lookup WHERE connection_id = $1 ORDER BY id", [id]);
  // The payment, its refund, the lump sum, and word of a second refund that is on its way.
  expect(found.map((r) => r.records)).toEqual([4, 0, 0]);
});

test("a look-up that fails is written down, and the next one starts where the last good one did", async () => {
  const { id } = await connect(db.pool, "paystack");
  const down: Call = async () => Promise.reject(Object.assign(new Error(), { code: "too_slow" }));
  expect(await lookUp(looking(provider({}, 401)), id)).toBe("key");
  expect(await lookUp(looking(provider({}, 500)), id)).toBe("down");
  expect(await lookUp(looking(provider({ settled: "<html>" })), id)).toBe("strange");
  expect(await lookUp(looking(down), id)).toBe("too_slow");
  expect(await payments(id)).toEqual([]);
  const days = async () =>
    (
      await rows(
        "SELECT round(extract(epoch FROM asked_at - since) / 86400)::int AS d FROM lookup WHERE connection_id = $1 ORDER BY id",
        [id],
      )
    ).map((r) => r.d);
  expect(await days()).toEqual([30, 30, 30, 30]);
  await lookUp(looking(provider()), id);
  await lookUp(looking(provider({}, 500)), id);
  expect((await days()).slice(4)).toEqual([30, 3]);
});

test("each provider is asked once an hour, and one that fails does not hold up the rest", async () => {
  const [first, second] = [await connect(db.pool, "paystack"), await connect(db.pool, "paystack")];
  expect(await dueForLookup(db.pool, ["paystack"])).toEqual([]); // no keys yet
  const master = "m".repeat(32);
  for (const { id } of [first, second])
    await saveKeys(db.pool, master, id, { secretKey: "sk_x" }, "test");
  const secrets = async (id: string) => {
    if (id === first.id) throw Object.assign(new Error(), { code: "key_not_opened" });
    return samples.secrets;
  };
  await lookUpDue({ ...looking(provider()), secrets });
  expect(
    await rows("SELECT problem FROM lookup WHERE connection_id = ANY($1) ORDER BY id", [
      [first.id, second.id],
    ]),
  ).toEqual([{ problem: "key_not_opened" }, { problem: null }]);
  expect(await dueForLookup(db.pool, ["paystack"])).toEqual([]);
});

test("without the optional key nothing is asked, and messages still work", async () => {
  const { id, code } = await connect(db.pool, "paystack");
  asked.length = 0;
  const { secretKey: _, ...some } = samples.secrets;
  expect(await lookUp(looking(provider(), some), id)).toBeUndefined();
  expect(asked).toEqual([]);
  await tell(code, samples.messages[0]?.body ?? "");
  expect(await payments(id)).toHaveLength(1);
});

test("a long look-up does not use up the room for messages", async () => {
  const { id, code } = await connect(db.pool, "paystack");
  await lookUp(looking(provider()), id);
  const at = desk(db.pool, {
    connectors,
    secrets: async () => samples.secrets,
    limits: { perMinute: 1, bytesPerDay: 1e6 },
  });
  const body = samples.messages[0]?.body ?? "";
  const send = (text: string) =>
    receive(at, code, message(text, samples.sign?.(text, samples.secrets, Date.now())));
  expect((await send(body)).status).toBe(200);
  expect((await send(` ${body}`)).status).toBe(429);
});

const lumpOf = (id: number, day = 2) => ({
  ...JSON.parse(answers.settlements ?? "").data[0],
  id,
  settlement_date: `2026-12-0${day}T00:00:00.000Z`,
});
const list = (data: object[], meta: object = { meta: { pageCount: 1 } }) =>
  JSON.stringify({ status: true, data, ...meta });

test("equal lump sums are never paired by guessing, and a double count is pointed out", async () => {
  const { id } = await connect(db.pool, "paystack");
  await lookUp(looking(provider({ settlements: list([lumpOf(501), lumpOf(502, 3)]) })), id);
  const bank = async () => (await listLumps(db.pool, id)).map((l) => l.bank);
  expect(await bank()).toEqual(["not seen", "not seen"]);
  await bankLine(674999n, "settlement");
  expect(await bank()).toEqual(["several fit", "several fit"]);

  // The bank's words did not say it was a lump sum, so it was counted as a customer's payment.
  await bankLine(674999n, "payment", 4);
  for (const lump of await listLumps(db.pool, id))
    expect(lump.alsoCounted).toEqual(expect.any(String));
  const { twice } = await listAttention(db.pool);
  expect(twice.total).toBe(2);

  // Someone who knows says that a customer really paid it, and nobody is asked again.
  await sayOf(db.pool, twice.shown[0]?.lump.alsoCounted ?? "", "payment.not_a_lump", "test");
  expect((await listAttention(db.pool)).twice.total).toBe(0);
});

test("a double count is still pointed out after many more lump sums", async () => {
  const { id } = await connect(db.pool, "paystack");
  // The oldest is the one that was counted twice. The rest came later, each of another amount.
  const later = Array.from({ length: 40 }, (_, i) => ({
    ...lumpOf(600 + i, 9),
    effective_amount: 900_000 + i,
  }));
  await lookUp(looking(provider({ settlements: list([lumpOf(501), ...later]) })), id);
  await bankLine(674999n, "payment", 4);
  expect((await listAttention(db.pool)).twice).toMatchObject({
    total: 1,
    shown: [{ lump: { amount: 674999n } }],
  });
});

test("what a lump sum's parts don't explain is shown, not hidden", async () => {
  const { id } = await connect(db.pool, "paystack");
  const [refund] = JSON.parse(answers.refunds ?? "").data;
  await lookUp(looking(provider({ refunds: list([{ ...refund, settlement: null }]) })), id);
  expect(await listLumps(db.pool, id)).toMatchObject([{ sentBack: 0n, unexplained: -300050n }]);
});

test("every page is read, also when the provider doesn't say how many there are", async () => {
  const [sale] = JSON.parse(answers.payments ?? "").data;
  const pages =
    (meta: object, last: number): Call =>
    async (operation, given) => {
      const at = Number(given?.query?.page);
      const data = at > last ? [] : [{ ...sale, id: at, reference: `R-${at}` }];
      return {
        status: 200,
        body: bytes(operation === "payments" ? list(data, meta) : list([])),
      };
    };
  const since = new Date("2026-12-01");
  const read = (call: Call) => paystack.fetch?.(call, samples.secrets, since);
  expect(await read(pages({ meta: { pageCount: 3 } }, 3))).toHaveLength(3);
  expect(await read(pages({}, 3))).toHaveLength(3);
  const same: Call = async () => ({ status: 200, body: bytes(list([sale], {})) });
  await expect(read(same)).rejects.toMatchObject({ code: "strange" });
});

test("only what is needed is kept from a customer's record", async () => {
  const [sale] = JSON.parse(answers.payments ?? "").data;
  const full = {
    ...sale,
    ip_address: "192.0.2.7",
    customer: { ...sale.customer, phone: "08030000000" },
    authorization: { ...sale.authorization, last4: "4081", authorization_code: "AUTH_x" },
  };
  const found = await paystack.fetch?.(
    provider({ payments: list([full]) }),
    samples.secrets,
    new Date("2026-12-01"),
  );
  const kept = Buffer.concat(found ?? []).toString();
  expect(kept).toContain("Ada");
  for (const word of ["ada@", "08030000000", "4081", "AUTH_x", "192.0.2.7"])
    expect(kept).not.toContain(word);
});

test("a payment marked as sent back, with no refund behind it, is pointed out", async () => {
  const [sale] = JSON.parse(answers.payments ?? "").data;
  const read = async (refunds: string) => {
    const call = provider({
      payments: list([{ ...sale, status: "reversed" }]),
      refunds,
      settlements: list([]),
    });
    const [first = Buffer.of()] = (await paystack.fetch?.(call, samples.secrets, new Date())) ?? [];
    return paystack.translate(first, undefined, Date.now());
  };
  expect(await read(answers.refunds ?? "")).toMatchObject({ reports: [{}], problems: [] });
  // Counted, it would say that money is here which Paystack says went back. So it is held, and told.
  const [refund] = JSON.parse(answers.refunds ?? "").data;
  const waiting = ["pending", "processing", "failed", "needs-attention"];
  for (const refunds of [list([]), ...waiting.map((status) => list([{ ...refund, status }]))]) {
    const held = await read(refunds);
    expect(held.reports).toEqual([]);
    expect(held.problems[0]?.why).toContain("no finished refund");
  }
});

test("a payment that was counted, and that Paystack then marks as sent back, waits for a person", async () => {
  const { id, code } = await connect(db.pool, "paystack");
  const [sale] = JSON.parse(answers.payments ?? "").data;
  const listed = async () => (await listAttention(db.pool)).back.shown.map((p) => p.id);
  const reversed = (more = {}) => ({
    payments: list([{ ...sale, status: "reversed", ...more }]),
    refunds: list([]),
    settlements: list([]),
  });
  await tell(code, samples.messages[0]?.body ?? "");
  expect(await listed()).toEqual([]);
  expect(await lookUp(looking(provider(reversed())), id)).toBe("ok");
  const [payment = ""] = await listed();
  expect(await goingBack(db.pool, [payment])).toEqual(new Set([payment]));
  // It is still counted: Paystack has not said how much went back, or when.
  expect(await payments(id)).toEqual([{ amount: 1000050, trust: "reported", back: 0 }]);
  expect((await whatWaits(db.pool)).filter(({ kind }) => kind === "back")).toHaveLength(1);

  // A person looked, and the money stayed. It is asked again only when Paystack says so again.
  await sayOf(db.pool, payment, "payment.stayed", "test");
  expect(await listed()).toEqual([]);
  expect(await lookUp(looking(provider(reversed({ fees: 1 }))), id)).toBe("ok");
  expect(await listed()).toEqual([payment]);

  // The refund is finished, so the amount that went back is known, and nobody has to answer.
  const [refund] = JSON.parse(answers.refunds ?? "").data;
  expect(await lookUp(looking(provider({ refunds: list([refund]) })), id)).toBe("ok");
  expect(await listed()).toEqual([]);
  expect(await payments(id)).toEqual([{ amount: 1000050, trust: "confirmed", back: 300050 }]);
});

test("a payment taken back weeks later, or while a refund is on its way, is found by asking", async () => {
  const { id, code } = await connect(db.pool, "paystack");
  const [sale] = JSON.parse(answers.payments ?? "").data;
  const [refund] = JSON.parse(answers.refunds ?? "").data;
  /** Like Paystack, it lists a payment only under the day it was made, and only the state asked for. */
  const strict =
    (status: string, refunds: object[] = []): Call =>
    async (operation, given) => {
      const { from = "", status: only = status } = given?.query ?? {};
      const listed = operation === "payments" && from <= sale.paid_at && only === status;
      const data = operation === "refunds" ? refunds : listed ? [{ ...sale, status }] : [];
      return { status: 200, body: bytes(list(data)) };
    };
  const listed = async () => (await listAttention(db.pool)).back.shown.map((p) => p.id);
  const ask = async (call: Call) => expect(await lookUp(looking(call), id)).toBe("ok");
  await tell(code, samples.messages[0]?.body ?? "");
  await ask(strict("success"));
  await ask(strict("success", [{ ...refund, status: "pending" }]));
  const [payment = ""] = await listed();
  expect(payment).not.toBe("");
  // That refund, of a part, is finished, so nobody has to answer.
  await ask(strict("reversed", [refund]));
  expect(await listed()).toEqual([]);
  // Later the customer's bank asks for the rest. The old refund doesn't explain that.
  const dispute = { domain: "live", transaction: { reference: sale.reference } };
  await tell(code, JSON.stringify({ event: "charge.dispute.create", data: dispute }));
  expect(await listed()).toEqual([payment]);
  const rest = { ...refund, id: 32, amount: sale.amount - refund.amount };
  await ask(strict("reversed", [refund, rest]));
  expect(await listed()).toEqual([]);
});

test("a refund from months ago whose message was lost is counted, and not only left unsaid", async () => {
  const { id, code } = await connect(db.pool, "paystack");
  const [sale] = JSON.parse(answers.payments ?? "").data;
  const [refund] = JSON.parse(answers.refunds ?? "").data;
  await tell(code, samples.messages[0]?.body ?? "");
  const months = new Date(Date.now() - 100 * 86_400_000).toISOString();
  const given = {
    payments: list([{ ...sale, status: "reversed" }]),
    refunds: list([{ ...refund, createdAt: months, created_at: months }]),
  };
  expect(await lookUp(looking(provider(given)), id)).toBe("ok");
  expect((await payments(id)).map(({ back }) => back)).toEqual([300050]);
});

test("a payment that its bank took back is found, however long ago it was made", async () => {
  const { id, code } = await connect(db.pool, "paystack");
  const [sale] = JSON.parse(answers.payments ?? "").data;
  await tell(code, samples.messages[0]?.body ?? "");
  let [status, from] = ["success", ""];
  const call: Call = async (operation, { query = {} } = {}) => {
    const only = query.status ?? status;
    if (operation === "payments" && !query.status) from = query.from ?? "";
    const there = operation === "payments" && (query.from ?? "") <= sale.paid_at && only === status;
    return { status: 200, body: bytes(list(there ? [{ ...sale, status }] : [])) };
  };
  await lookUp(looking(call), id);
  status = "reversed";
  await lookUp(looking(call), id);
  expect(from > sale.paid_at).toBe(true); // the usual days don't reach it
  expect((await listAttention(db.pool)).back.total).toBe(1);
});

test("a payment that is not counted any more is not said to be going back", async () => {
  const { id, code } = await connect(db.pool, "paystack");
  const [sale] = JSON.parse(answers.payments ?? "").data;
  await tell(code, samples.messages[0]?.body ?? "");
  const asked = { payments: list([{ ...sale, status: "reversed" }]), refunds: list([]) };
  await lookUp(looking(provider({ ...asked, settlements: list([]) })), id);
  const [line] = (await listAttention(db.pool)).back.shown;
  const [{ evidence_id: report }] = (await rows(
    "SELECT evidence_id FROM payment_evidence WHERE payment_id = $1",
    [line?.id],
  )) as [{ evidence_id: string }];
  await undoJoin(db.pool, report, "test");
  expect((await listAttention(db.pool)).back.total).toBe(0);
});
