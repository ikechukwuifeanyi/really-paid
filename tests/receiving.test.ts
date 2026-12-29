import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type Decision, decide, type Fact, type Known } from "../src/core/joining.ts";
import { unread } from "../src/db/notices.ts";
import { answer, undoJoin } from "../src/db/payments.ts";
import { readNotice, receive, sweep } from "../src/receiving/receive.ts";
import { startWorker, stopWorker } from "../src/worker/worker.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, message, NOON, report, sign, write } from "./fake.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
const logged = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await db.drop();
});
beforeEach(async () => {
  logged.mockClear();
  await owner.query("TRUNCATE connection, notice, evidence, payment CASCADE");
});

const send = async (code: string, body: string, headers = {}, given = {}) =>
  (await receive(desk(db.pool, given), code, message(body, headers))).status;
const signed = (code: string, body: string) => send(code, body, { "x-signature": sign(body) });
const read = () => sweep(desk(db.pool));
const rows = async (sql: string) => (await db.pool.query(sql)).rows;
const payments = async () =>
  (
    await rows(
      "SELECT amount_minor, trust, evidence_count, reversed_minor FROM payment_now ORDER BY id",
    )
  ).map((p) => [Number(p.amount_minor), p.trust, p.evidence_count, Number(p.reversed_minor)]);
const waiting = async () =>
  (
    await rows(`SELECT e.id FROM evidence e WHERE kind = 'payment' AND NOT EXISTS
      (SELECT 1 FROM payment_evidence p WHERE p.evidence_id = e.id AND undone_at IS NULL) ORDER BY id`)
  ).map(({ id }) => id as string);

test("a message is saved untouched, answered, then read", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  const body = `  ${write(report())}\n`;
  expect(await send(code, body)).toBe(200);
  const [notice] = await rows("SELECT body FROM notice");
  expect(notice.body.toString()).toBe(body);
  expect(await payments()).toEqual([]);
  expect(await read()).toBe(1);
  expect(await payments()).toEqual([[500000, "claimed", 1, 0]]);
});

test("the same message many times at once, read many times at once, counts once", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  const body = write(report());
  expect(await Promise.all(Array.from({ length: 8 }, () => send(code, body)))).toEqual(
    Array(8).fill(200),
  );
  await Promise.all([read(), read(), read()]);
  expect(await payments()).toEqual([[500000, "claimed", 1, 0]]);
  // The same record in another wrapping is still the same record.
  await send(code, `${body} `);
  await read();
  expect(await payments()).toHaveLength(1);
});

test("killed after saving: a new start still reads it, once", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  const child = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "killed.ts"), db.app, code, write(report())],
    { timeout: 20_000 },
  );
  expect(child.signal).toBe("SIGKILL");
  expect(await rows("SELECT 1 FROM notice")).toHaveLength(1);
  expect(await payments()).toEqual([]);
  await startWorker(db.app, () => "", desk(db.pool));
  try {
    await vi.waitFor(async () => expect(await payments()).toHaveLength(1), { timeout: 10_000 });
  } finally {
    await stopWorker();
  }
  expect(await read()).toBe(0);
  expect(await rows("SELECT 1 FROM evidence")).toHaveLength(1);
});

test("cut off halfway through reading: nothing half-done is left, and it is read later", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  await send(code, write(report(), report({ from: NOON - 9e8, to: NOON - 9e8 })));
  const [id = ""] = await unread(db.pool, undefined);
  // Hold back the very last write, then cut the connection while it waits there.
  await owner.query("BEGIN; LOCK TABLE payment_evidence IN SHARE MODE");
  try {
    const reading = readNotice(desk(db.pool), id).catch((error) => error);
    await vi.waitFor(async () => {
      // Only the same login may see and cut the app's connections.
      const { rowCount } = await db.pool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database()
         AND wait_event_type = 'Lock' AND query LIKE 'INSERT INTO payment_evidence%'`,
      );
      expect(rowCount).toBe(1);
    });
    expect(await reading).toBeInstanceOf(Error);
  } finally {
    await owner.query("ROLLBACK");
  }
  expect(await rows("SELECT 1 FROM evidence UNION ALL SELECT 1 FROM payment")).toEqual([]);
  expect(await read()).toBe(1);
  expect(await payments()).toHaveLength(2);
});

test("a forged, edited or missing signature is refused, or kept only as a claim", async () => {
  const strict = await connect(db.pool, "fake-signed");
  const loose = await connect(db.pool, "fake-either");
  const body = write(report());
  const forgeries: Record<string, string>[] = [
    {},
    { "x-signature": "" },
    { "x-signature": "not hex" },
    { "x-signature": sign(`${body} `) },
  ];
  for (const headers of forgeries) expect(await send(strict.code, body, headers)).toBe(401);
  expect(await rows("SELECT 1 FROM notice")).toEqual([]);
  expect(await send(loose.code, body, { "x-signature": sign("other") })).toBe(200);
  await read();
  expect(await payments()).toEqual([[500000, "claimed", 1, 0]]);
  expect(await signed(strict.code, body)).toBe(200);
});

test("a forged message that comes first can't block the real one", async () => {
  const { code } = await connect(db.pool, "fake-either");
  const real = report({ record: "T-1" });
  await send(code, write({ ...real, amount: 100n }));
  await read();
  await signed(code, write(real));
  await read();
  expect(await payments()).toEqual([[500000, "reported", 1, 0]]);
  expect(await waiting()).toHaveLength(1); // the forgery, off its payment
  await send(code, write({ ...real, amount: 9_000_00n })); // and one that comes last changes nothing
  await read();
  expect(await payments()).toEqual([[500000, "reported", 1, 0]]);
});

test("an exact copy sent first by a stranger doesn't hold the real one at 'claimed'", async () => {
  const { code } = await connect(db.pool, "fake-either");
  const body = write(report());
  await send(code, body);
  await read();
  await signed(code, body);
  await read();
  expect(await payments()).toEqual([[500000, "reported", 2, 0]]);
});

test("a record that comes back with another amount is reported, not believed", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  await send(code, write(report({ record: "T-1" })));
  await send(code, write(report({ record: "T-1", amount: 1n })));
  await read();
  expect(await payments()).toEqual([[500000, "claimed", 1, 0]]);
  const problems = await rows("SELECT problems FROM notice_read ORDER BY read_at");
  expect(problems[1].problems[0].why).toContain("a different amount");
});

test("two sources about the same money, read at the same moment, make one payment", async () => {
  const [pos, bank] = [await connect(db.pool, "fake-plain"), await connect(db.pool, "fake-plain")];
  for (let i = 0; i < 15; i++) {
    const at = { from: NOON - i * 9e8, to: NOON - i * 9e8 };
    const references = [{ scheme: "nip-session", value: `00001326${1000 + i}` }];
    await send(pos.code, write(report({ ...at, references })));
    await send(bank.code, write(report({ ...at, references })));
    const ids = await unread(db.pool, undefined);
    expect(ids).toHaveLength(2);
    await Promise.all(ids.map((id) => readNotice(desk(db.pool), id)));
  }
  expect(await payments()).toEqual(Array(15).fill([500000, "claimed", 2, 0]));
});

test("money sent back shows on its payment, whichever message comes first", async () => {
  const { code } = await connect(db.pool, "fake-either");
  const back = (record: string) => report({ record, kind: "reversal" });
  await signed(code, write(report({ record: "T-1" })));
  await signed(code, write(back("T-1")));
  await signed(code, write(back("T-2")));
  await signed(code, write(report({ record: "T-2", from: NOON - 9e8, to: NOON - 9e8 })));
  // A stranger can't cancel what the provider reported.
  await signed(code, write(report({ record: "T-3", from: NOON - 2e9, to: NOON - 2e9 })));
  await send(code, write(back("T-3")));
  await read();
  expect((await payments()).map(([, , , reversed]) => reversed)).toEqual([500000, 500000, 0]);
});

test("part refunds add up, and the same one told twice counts once", async () => {
  const { code } = await connect(db.pool, "fake-either");
  const back = (record: string, part: string | undefined, amount: bigint) =>
    write(report({ record, kind: "reversal", part, amount }));
  await signed(code, write(report({ record: "T-1" })));
  await signed(code, back("T-1", "A", 1000n));
  await signed(code, back("T-1", "B", 1000n));
  await signed(code, back("T-1", undefined, 300n)); // one that came without its number
  await signed(code, ` ${back("T-1", "B", 1000n)}`);
  await send(code, back("T-1", "C", 5000n)); // a stranger's word
  await read();
  const sentBack = async () => (await payments()).map(([, , , reversed]) => reversed);
  expect(await sentBack()).toEqual([2300]);

  // Looked up later: the same two again, and one whose message never came.
  const sure = async (body: string) => {
    const { rows: ids } = await db.pool.query(
      "INSERT INTO notice (connection_id, body, trust) SELECT id, $1, 'confirmed' FROM connection RETURNING id",
      [Buffer.from(body)],
    );
    await readNotice(desk(db.pool), ids[0].id);
  };
  // The payment is confirmed first. What the provider said it sent back still counts.
  await sure(write(report({ record: "T-1" })));
  expect(await payments()).toEqual([[500000, "confirmed", 2, 2300]]);
  for (const [part, amount] of [
    ["A", 1000n],
    ["B", 1000n],
    ["D", 700n],
  ] as const)
    await sure(back("T-1", part, amount));
  expect(await sentBack()).toEqual([2700]);
});

test("a settlement is kept, and never becomes a payment", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  await send(code, write(report({ kind: "settlement" })));
  await read();
  expect(await rows("SELECT kind FROM evidence")).toEqual([{ kind: "settlement" }]);
  expect(await payments()).toEqual([]);
});

test("a person answers, and undoes, and no rule argues with them", async () => {
  const [pos, bank] = [await connect(db.pool, "fake-either"), await connect(db.pool, "fake-plain")];
  await signed(pos.code, write(report({ record: "P-1" })));
  await send(bank.code, write(report()));
  await read();
  expect(await payments()).toHaveLength(1);
  const [asked = ""] = await waiting();
  const [payment] = await rows("SELECT id FROM payment_now");

  const nowhere = "00000000-0000-7000-8000-000000000000";
  expect(await answer(db.pool, asked, { same: nowhere }, "person:a")).toBe(false);
  expect(await answer(db.pool, asked, { same: payment.id }, "person:a")).toBe(true);
  expect(await answer(db.pool, asked, "other money", "person:b")).toBe(false); // already answered
  expect(await payments()).toEqual([[500000, "reported", 2, 0]]);

  expect(await undoJoin(db.pool, asked, "person:a")).toBe(true);
  expect(await undoJoin(db.pool, asked, "person:a")).toBe(false);
  expect(await waiting()).toEqual([asked]);
  // Something else is answered, so the waiting ones are looked at again. This one stays put.
  await send(bank.code, write(report()));
  await read();
  const other = (await waiting()).find((id) => id !== asked) as string;
  expect(await answer(db.pool, other, { same: payment.id }, "person:a")).toBe(true);
  expect(await waiting()).toEqual([asked]);
  expect(await answer(db.pool, asked, "other money", "person:a")).toBe(true);
  expect(await payments()).toHaveLength(2);
  expect((await rows("SELECT action FROM event WHERE action LIKE 'evidence.%'")).length).toBe(4);
});

test("a surer report of a record that a person took off waits for a person too", async () => {
  const [pos, bank] = [await connect(db.pool, "fake-plain"), await connect(db.pool, "fake-either")];
  const references = [{ scheme: "nip-session", value: "000013261201" }];
  await send(pos.code, write(report({ references })));
  const same = write(report({ record: "B-1", references }));
  await send(bank.code, same);
  await read();
  expect(await payments()).toEqual([[500000, "claimed", 2, 0]]);
  const [joined] = await rows("SELECT id FROM evidence WHERE record_id = 'B-1'");
  await undoJoin(db.pool, joined.id, "person:a");
  await signed(bank.code, same);
  await read();
  expect(await payments()).toEqual([[500000, "claimed", 1, 0]]);
});

test("one answer settles the next question by itself", async () => {
  const [pos, bank] = [await connect(db.pool, "fake-plain"), await connect(db.pool, "fake-plain")];
  const ada = { payer: "Ada Obi", account: "0123456789" };
  // She pays the same amount twice, and the bank reports both without a reference.
  await send(pos.code, write(report(ada), report(ada)));
  await read();
  await send(bank.code, write(report(ada), report(ada)));
  await read();
  const [first = "", second] = await waiting();
  expect(second).toBeDefined();
  const [payment] = await rows("SELECT id FROM payment_now");
  await answer(db.pool, first, { same: payment.id }, "person:a");
  expect(await waiting()).toEqual([]);
  expect(await payments()).toEqual(Array(2).fill([500000, "claimed", 2, 0]));
});

test("a forgery that was replaced doesn't hold back someone else's money", async () => {
  const { code } = await connect(db.pool, "fake-either");
  const other = await connect(db.pool, "fake-plain");
  const real = report({ record: "T-1" });
  await send(code, write({ ...real, amount: 700n }));
  await read();
  await signed(code, write(real));
  await read();
  await send(other.code, write(report({ amount: 700n })));
  await read();
  expect((await payments()).map(([amount]) => amount)).toEqual([500000, 700]);
});

test("the full amount is shown once a source reports it, not what was left after the fee", async () => {
  const [pos, bank] = [
    await connect(db.pool, "fake-signed"),
    await connect(db.pool, "fake-signed"),
  ];
  const ada = { payer: "Ada Obi", account: "0123456789" };
  await signed(bank.code, write(report({ ...ada, amount: 4_950_00n })));
  await read();
  await signed(pos.code, write(report({ ...ada, fee: 50_00n })));
  await read();
  expect(await payments()).toEqual([[500000, "reported", 2, 0]]);
});

test("a strange message is kept and explained, and does not stop the next one", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  await send(code, "this is not JSON, from 08030000000");
  await send(code, write(report({ payer: "Ada\u0000Obi" }), report({ amount: 0n }), report()));
  await read();
  expect(await payments()).toEqual([[500000, "claimed", 1, 0]]);
  const found = await rows("SELECT problems FROM notice_read ORDER BY notice_id");
  expect(found.map(({ problems }) => problems.length)).toEqual([1, 2]);
  expect(await unread(db.pool, undefined)).toEqual([]);
  expect(logged.mock.calls.flat().join()).not.toContain("0803");
});

test("unknown, replaced and turned-off addresses look the same, and keep nothing", async () => {
  const [a, b] = [await connect(db.pool, "fake-plain"), await connect(db.pool, "fake-plain")];
  await db.pool.query("UPDATE address SET replaced_at = now() WHERE connection_id = $1", [a.id]);
  await db.pool.query("UPDATE connection SET disabled_at = now() WHERE id = $1", [b.id]);
  for (const code of ["nothing", a.code, b.code])
    expect(await send(code, write(report()))).toBe(404);
  expect(await rows("SELECT 1 FROM notice")).toEqual([]);
});

test("an unsigned refund of a claim takes nothing off what a provider reported", async () => {
  const [pos, till] = [await connect(db.pool, "fake-signed"), await connect(db.pool, "fake-plain")];
  const references = [{ scheme: "nip-session", value: "000013261299" }];
  await signed(pos.code, write(report({ references })));
  const claim = report({ references });
  await send(till.code, write(claim));
  await send(till.code, write(report({ record: claim.record, kind: "reversal" })));
  await read();
  expect(await payments()).toEqual([[500000, "reported", 2, 0]]);
});

test("too large, empty, slow and too many are all refused", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  expect(await send(code, "")).toBe(400);
  expect(await send(code, "x".repeat(1024 * 1024 + 1))).toBe(413);
  const chunks = (more: (push: (text: string) => void) => void) =>
    new ReadableStream({
      start: (to) => more((text) => to.enqueue(new TextEncoder().encode(text))),
    });
  // No length is announced, so only counting what arrives can stop it.
  const endless = chunks((push) => {
    for (let i = 0; i < 20; i++) push("x".repeat(100_000));
  });
  expect((await receive(desk(db.pool), code, message(endless))).status).toBe(413);
  const slow = chunks((push) => push('{"reports":[]}'));
  const quick = desk(db.pool, { longest: 100 });
  expect((await receive(quick, code, message(slow))).status).toBe(400);
  expect(await rows("SELECT 1 FROM notice")).toEqual([]);

  const limits = { perMinute: 3, bytesPerDay: 10_000 };
  const bodies = Array.from({ length: 4 }, () => write(report()));
  const answers = [];
  for (const body of bodies) answers.push(await send(code, body, {}, { limits }));
  expect(answers).toEqual([200, 200, 200, 429]);
  expect(await send(code, bodies[0] as string, {}, { limits })).toBe(200); // already have it
  const small = { limits: { perMinute: 99, bytesPerDay: 100 } };
  expect(await send(code, write(report()), {}, small)).toBe(429);
});

test("a database that can't be reached means 'try again', never 'saved'", async () => {
  const { code } = await connect(db.pool, "fake-plain");
  await owner.query("REVOKE INSERT ON notice FROM rp_app");
  try {
    expect(await send(code, write(report()))).toBe(503);
  } finally {
    await owner.query("GRANT INSERT ON notice TO rp_app");
  }
  const nudge = async () => Promise.reject(new Error("queue is down"));
  expect(await send(code, write(report()), {}, { nudge })).toBe(200); // saved, so the sweep has it
  expect(await read()).toBe(1);
});

/** The rules alone, in memory: what the database should end up with. */
function onPaper(facts: Fact[]) {
  const known: Known[] = [];
  const held: Fact[] = [];
  for (const fact of facts) {
    const said: Decision = decide(fact, known, held);
    if (said.do === "ask") held.push(fact);
    else if (said.do === "new") known.push({ payment: fact.id, facts: [fact] });
    else known.find(({ payment }) => payment === said.payment)?.facts.push(fact);
  }
  return {
    groups: known
      .map(({ facts: f }) =>
        f
          .map(({ id }) => id)
          .sort()
          .join(),
      )
      .sort(),
    held: held.map(({ id }) => id).sort(),
  };
}

const PATIENT = { timeout: 20_000, interval: 100 };
test("the database decides exactly as the rules do, on random weeks", async () => {
  let seed = 7;
  const pick = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const seen = { joined: 0, held: 0 };
  for (let week = 0; week < 12; week++) {
    await owner.query("TRUNCATE connection, notice, evidence, payment CASCADE");
    // Two providers and an unsigned tool, whose word must never decide against theirs.
    const kinds = ["fake-signed", "fake-signed", "fake-plain"];
    const sources = await Promise.all(kinds.map((kind) => connect(db.pool, kind)));
    const facts: Fact[] = [];
    const batches: [string, string][] = [];
    for (let i = 0; i < 12; i++) {
      const source = sources[pick(3)] as (typeof sources)[0];
      const made = Array.from({ length: 1 + pick(4) }, () => {
        // Half the time, someone else's report of money we have already seen.
        const seenBefore = pick(2) ? facts[pick(Math.max(1, facts.length))] : undefined;
        if (seenBefore && seenBefore.connection !== source.id)
          return report({
            amount: seenBefore.amount,
            from: seenBefore.from,
            to: seenBefore.to,
            references: pick(2) ? seenBefore.references : [],
            account: "0123456789",
            payer: seenBefore.payer,
          });
        const day = pick(4) === 0;
        const from = day ? Date.UTC(2026, 11, 1 + pick(8)) : NOON + pick(8 * 288) * 300_000;
        const ref = pick(3) === 0 ? [{ scheme: "nip-session", value: `REF000${pick(9)}` }] : [];
        return report({
          amount: BigInt([5000, 7500, 7450][pick(3)] as number) * 100n,
          fee: pick(5) === 0 ? 5000n : undefined,
          from,
          to: day ? from + 86_399_000 : from,
          references: ref,
          account: pick(2) ? "012****789" : undefined,
          payer: ["Ada Obi", "OBI ADA", "Musa Bello", undefined][pick(4)],
        });
      });
      batches.push([source.code, write(...made)]);
      for (const r of made)
        facts.push({
          ...{ ...r, id: r.record, connection: source.id },
          trust: source === sources[2] ? "claimed" : "reported",
        });
    }
    // The rules on paper see each message in turn, so each must be read before the next is sent. On a
    // busy computer the database may say "try again", as it may to a provider and to the worker.
    for (const [code, body] of batches) {
      await expect.poll(() => signed(code, body), PATIENT).toBe(200);
      await expect
        .poll(async () => {
          await read();
          return unread(db.pool, undefined);
        }, PATIENT)
        .toEqual([]);
    }
    const groups = await rows(`SELECT string_agg(record_id, ',' ORDER BY record_id COLLATE "C") AS g
      FROM payment_evidence JOIN evidence e ON e.id = evidence_id GROUP BY payment_id`);
    const held = await rows(`SELECT record_id FROM evidence e WHERE NOT EXISTS
      (SELECT 1 FROM payment_evidence WHERE evidence_id = e.id)`);
    const paper = onPaper(facts);
    expect(groups.map(({ g }) => g).sort(), `week ${week}`).toEqual(paper.groups);
    expect(held.map((h) => h.record_id).sort(), `week ${week}`).toEqual(paper.held);
    seen.joined += paper.groups.filter((g) => g.includes(",")).length;
    seen.held += paper.held.length;
  }
  expect(seen.joined).toBeGreaterThan(5);
  expect(seen.held).toBeGreaterThan(20);
}, 60_000);
