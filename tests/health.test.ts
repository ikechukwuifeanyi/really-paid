import { afterEach, beforeEach, expect, test } from "vitest";
import { type Facts, troubles } from "../src/core/health.ts";
import { healthFacts, noteRefusal } from "../src/db/health.ts";
import { saveLookup } from "../src/db/lookups.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, message, NOON, report, sign, write } from "./fake.ts";

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const NOW = NOON;
const fine: Facts = {
  last: NOW - MINUTE,
  before: [20, 20, 20, 20],
  unreadable: 0,
  badSignature: undefined,
  keyNotOpened: undefined,
  untold: 0,
  lookup: undefined,
};
const told = (change: Partial<Facts>) => troubles({ ...fine, ...change }, NOW).map((t) => t.what);

test.each<[string, Partial<Facts>, string[]]>([
  ["all is well", {}, []],
  ["never used", { last: undefined, before: [] }, []],
  ["a busy hour with nothing", { last: NOW - HOUR }, ["quiet"]],
  ["almost an hour", { last: NOW - HOUR + 1 }, []],
  ["closed at this time every week", { last: NOW - 10 * HOUR, before: [0, 0, 0, 0] }, []],
  ["a slow shop, where chance explains it", { last: NOW - 2 * HOUR, before: [4, 4, 4, 4] }, []],
  ["one holiday among four weeks", { last: NOW - HOUR, before: [9, 0, 9, 9] }, ["quiet"]],
  ["two odd weeks", { last: NOW - HOUR, before: [9, 0, 1, 9] }, []],
  ["three weeks that agree", { last: NOW - HOUR, before: [9, 5, 9] }, ["quiet"]],
  ["too new to know", { last: NOW - 6 * DAY, before: [50, 50] }, []],
  ["a week of nothing", { last: NOW - 7 * DAY, before: [] }, ["quiet"]],
  ["a wrong key", { badSignature: NOW }, ["refused"]],
  ["a wrong key from the start", { last: undefined, badSignature: NOW }, ["refused"]],
  ["a stranger's message, then a good one", { badSignature: NOW - HOUR }, []],
  ["a key that does not open", { keyNotOpened: NOW, badSignature: NOW }, ["locked"]],
  ["a new format", { unreadable: 3 }, ["unreadable"]],
  ["payments no message told us", { untold: 2, last: NOW - 2 * HOUR }, ["untold"]],
  ["look-ups that fail", { lookup: "key" }, ["lookup"]],
])("%s", (_, change, wanted) => {
  expect(told(change)).toEqual(wanted);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeEach(async () => {
  db = await migratedDatabase();
});
afterEach(() => db.drop());

const wrong = async (at = Date.now()) =>
  (await healthFacts(db.pool, new Date(at))).flatMap(({ facts }) => troubles(facts, at));
const save = (id: string, body: string, trust: string, at: number) =>
  db.pool.query(
    "INSERT INTO notice (connection_id, body, trust, received_at) VALUES ($1, $2, $3, $4)",
    [id, Buffer.from(body), trust, new Date(at)],
  );

test("a provider that goes quiet is noticed after an hour, and a closed shop is not", async () => {
  const { id } = await connect(db.pool, "fake-signed");
  const now = Date.now();
  // Silence is judged by when messages arrived, so they are saved together and not read.
  const arrive = (times: number[]) =>
    db.pool.query(
      `INSERT INTO notice (connection_id, body, trust, received_at)
       SELECT $1, convert_to(at::text, 'UTF8'), 'reported', at FROM unnest($2::timestamptz[]) at`,
      [id, times.map((at) => new Date(at))],
    );
  const every6Minutes = (weeks: number[], from: number, to: number) =>
    weeks.flatMap((week) =>
      Array.from({ length: to - from }, (_, i) => now - week * 7 * DAY + (from + i) * 6 * MINUTE),
    );
  // Open for six hours until this moment, ten messages an hour, today and in the four weeks before.
  await arrive(every6Minutes([0, 1, 2, 3, 4], -59, 1));
  expect(await wrong(now)).toEqual([]);
  expect(await wrong(now + 59 * MINUTE)).toEqual([]);
  // It was always closed after this moment, so silence says nothing.
  expect(await wrong(now + 5 * HOUR)).toEqual([]);

  // Now the weeks before went on for another two hours.
  await arrive(every6Minutes([1, 2, 3, 4], 1, 21));
  expect(await wrong(now + 59 * MINUTE)).toEqual([]);
  expect(await wrong(now + HOUR)).toMatchObject([{ what: "quiet" }]);
});

test("a changed format is noticed at once, its originals are kept, and a good message ends it", async () => {
  const { id, code } = await connect(db.pool, "fake-signed");
  const tell = async (body: string) => {
    await receive(desk(db.pool), code, message(body, { "x-signature": sign(body) }));
    await sweep(desk(db.pool));
  };
  await tell(write(report()));
  expect(await wrong()).toEqual([]);
  await tell('{"payments": 1}');
  await tell('{"payments": 2}');
  expect(await wrong()).toEqual([{ what: "unreadable", count: 2 }]);
  const { rows } = await db.pool.query(
    "SELECT convert_from(body, 'UTF8') AS body FROM notice WHERE connection_id = $1 ORDER BY id",
    [id],
  );
  expect(rows.slice(1)).toEqual([{ body: '{"payments": 1}' }, { body: '{"payments": 2}' }]);
  await tell(write(report()));
  expect(await wrong()).toEqual([]);
});

test("refused messages are remembered once an hour, whoever sends them", async () => {
  const { id, code } = await connect(db.pool, "fake-signed");
  const at = desk(db.pool);
  for (let i = 0; i < 5; i++)
    expect((await receive(at, code, message(write(report())))).status).toBe(401);
  expect(await wrong()).toEqual([{ what: "refused" }]);
  const count = async () =>
    (await db.pool.query("SELECT count(*)::int AS n FROM event WHERE subject_id = $1", [id]))
      .rows[0].n;
  expect(await count()).toBe(1);

  const locked = async () => {
    throw Object.assign(new Error(), { code: "key_not_opened" });
  };
  const answer = await receive({ ...at, secrets: locked }, code, message(write(report())));
  expect(answer.status).toBe(503); // the provider tries again, so nothing is lost
  expect(await wrong()).toEqual([{ what: "locked" }]);

  const body = write(report());
  await receive(at, code, message(body, { "x-signature": sign(body) }));
  await sweep(at);
  expect(await wrong()).toEqual([]);
});

test("payments that only a look-up found mean the messages stopped", async () => {
  const { id } = await connect(db.pool, "fake-signed");
  const now = Date.now();
  const told = { record: "T-1", from: now + HOUR, to: now + HOUR };
  await save(id, write(report(told)), "reported", now);
  await save(id, write(report(told)), "confirmed", now);
  await sweep(desk(db.pool));
  expect(await wrong(now + 20 * MINUTE)).toEqual([]);
  const later = { record: "T-2", from: now + 2 * HOUR, to: now + 2 * HOUR };
  await save(id, write(report({ ...later, amount: 700n })), "confirmed", now);
  await sweep(desk(db.pool));
  expect(await wrong(now)).toEqual([]); // its message may still come
  expect(await wrong(now + 20 * MINUTE)).toEqual([{ what: "untold", count: 1 }]);

  await saveLookup(db.pool, id, {
    asked: new Date(),
    since: new Date(0),
    records: 0,
    problem: "key",
  });
  expect(await wrong(now)).toEqual([{ what: "lookup", code: "key" }]);
});

test("one that is turned off is left in peace", async () => {
  const { id } = await connect(db.pool, "fake-signed");
  await noteRefusal(db.pool, id, "message.bad_signature");
  expect(await wrong()).toHaveLength(1);
  await db.pool.query("UPDATE connection SET disabled_at = now() WHERE id = $1", [id]);
  expect(await wrong()).toEqual([]);
});
