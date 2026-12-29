import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import sheets from "../connectors/google-sheets/connector.ts";
import sheetSamples, { account as sheetAccount } from "../connectors/google-sheets/samples.ts";
import zoho from "../connectors/zoho-books/connector.ts";
import zohoSamples, { account as zohoAccount } from "../connectors/zoho-books/samples.ts";
import { type Connector, NotAnswered } from "../src/connections/contract.ts";
import {
  type Asked,
  type GoingSamples,
  goingFaults,
  madeUpClient,
} from "../src/connections/going.ts";
import { troubles } from "../src/core/health.ts";
import { addConnection, turnOffConnection } from "../src/db/connections.ts";
import { healthFacts } from "../src/db/health.ts";
import { addOrder, cancelOrder, changeOrder } from "../src/db/orders.ts";
import { leaveOut, listPlaces, outOf, outTo, sendTo, takeNext, tryNow } from "../src/db/out.ts";
import { migratedDatabase } from "./database.ts";
import { approve, approved, place, typed } from "./places.ts";
import { ME } from "./shop.ts";

type Database = Awaited<ReturnType<typeof migratedDatabase>>;
let db: Database;
let owner: Client;
vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
  return async () => {
    await owner.end();
    await db.drop();
  };
});
afterAll(() => vi.restoreAllMocks());

/** Time passes for what waits. */
const later = () =>
  owner.query("UPDATE order_out SET next_at = now() - interval '1 second' WHERE state = 'waiting'");
const states = async (id: string) => (await outOf(db.pool, id)).map(({ state }) => state);

const BOTH: [string, Connector, GoingSamples][] = [
  ["Google Sheets", sheets, sheetSamples],
  ["Zoho Books", zoho, zohoSamples],
];
describe.each(BOTH)("%s", (_, connector, samples) => {
  test("whatever goes wrong at whichever call, one order is there in the end", async () => {
    const there = await place(db.pool, connector, samples);
    const calls: string[] = [];
    const first = await approved(db.pool, "Counted");
    await there.send(({ method, url }) => void calls.push(`${method} ${url.pathname}`));
    expect(calls.length).toBeGreaterThan(1);
    expect(await states(first)).toEqual(["there"]);
    let orders = 1;
    for (const trouble of ["lost", "unreachable", "key", "down", "busy", "page"] as const)
      for (let at = 0; at < calls.length; at++) {
        const id = await approved(db.pool, `Someone ${trouble} ${at}`);
        orders++;
        let n = 0;
        // Without a pass from before, so that asking for one can fail too.
        await there.send(() => (n++ === at ? trouble : undefined), { passes: new Map() });
        // Pressing again at once must not write it twice either.
        await there.send();
        await tryNow(db.pool, there.id);
        await there.send();
        for (let i = 0; i < 3; i++) {
          await later();
          await there.send();
        }
        expect(await states(id), `${trouble} at ${calls[at]}`).toEqual(["there"]);
        expect(there.account.holds(), `${trouble} at ${calls[at]}`).toHaveLength(orders);
      }
  });

  test("two programs at once, as during an update, write each order once", async () => {
    const there = await place(db.pool, connector, samples);
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push(await approved(db.pool, `Customer ${i}`));
    await Promise.all([there.send(), there.send(), there.send(undefined, { passes: new Map() })]);
    expect(there.account.holds()).toHaveLength(6);
    for (const id of ids) expect(await states(id)).toEqual(["there"]);
  });

  test("a change goes there after its own approval, and the old one is pointed out", async () => {
    const there = await place(db.pool, connector, samples);
    const id = await approved(db.pool);
    await there.send();
    await changeOrder(db.pool, id, 1, typed("Ada Obi", "80,000"), ME);
    await there.send();
    expect(there.account.holds()).toHaveLength(1);
    expect(await outOf(db.pool, id)).toMatchObject([{ version: 1, state: "there", old: true }]);
    await approve(db.pool, id);
    await there.send();
    expect(there.account.holds().map(({ naira }) => naira)).toEqual([170_000, 160_000]);
    expect(await outOf(db.pool, id)).toMatchObject([
      { version: 2, state: "there", old: false },
      { version: 1, state: "there", old: true },
    ]);
    expect((await outTo(db.pool, there.id)).shown).toHaveLength(2);
  });
});

test("only what was approved after it was joined goes out by itself", async () => {
  const before = await approved(db.pool, "Before");
  const there = await place(db.pool, sheets, sheetSamples);
  const typedOnly = randomUUID();
  await addOrder(db.pool, typedOnly, typed("Not approved"), ME);
  await there.send();
  expect(there.account.holds()).toEqual([]);
  // A person can send an earlier one, and pressing twice sends it once.
  expect(await sendTo(db.pool, before, there.id, ME)).toBe(true);
  expect(await sendTo(db.pool, before, there.id, ME)).toBe(false);
  expect(await sendTo(db.pool, typedOnly, there.id, ME)).toBe(false);
  await there.send();
  expect(there.account.holds()).toHaveLength(1);
  expect(await sendTo(db.pool, before, there.id, ME)).toBe(false);
});

test("cancelled before it went: it is not written", async () => {
  const there = await place(db.pool, zoho, zohoSamples);
  const id = await approved(db.pool);
  await cancelOrder(db.pool, id, 1, true, ME);
  await there.send();
  expect(there.account.holds()).toEqual([]);
  expect(await states(id)).toEqual(["left"]);
});

test("cancelled after a lost reply: it is looked for, never written, and pointed out", async () => {
  const there = await place(db.pool, zoho, zohoSamples);
  const lost = ({ method, url }: { method: string; url: URL }) =>
    method === "POST" && url.pathname.endsWith("/estimates") ? ("lost" as const) : undefined;
  const written = await approved(db.pool, "Written");
  await there.send(lost);
  expect(await outOf(db.pool, written)).toMatchObject([{ state: "waiting", unsure: true }]);
  expect(await leaveOut(db.pool, written, there.id, ME)).toBe(false);
  await cancelOrder(db.pool, written, 1, true, ME);
  await later();
  await there.send();
  expect(await outOf(db.pool, written)).toMatchObject([
    { state: "there", old: true, cancelled: true },
  ]);
  // This one never reached it.
  const not = await approved(db.pool, "Not written");
  await there.send(({ method, url }) =>
    lost({ method, url }) ? ("unreachable" as const) : undefined,
  );
  await cancelOrder(db.pool, not, 1, true, ME);
  await later();
  await there.send();
  expect(await states(not)).toEqual(["left"]);
  expect(there.account.holds()).toHaveLength(1);
});

test("a change waits until it is known what became of the version before it", async () => {
  const there = await place(db.pool, sheets, sheetSamples);
  const id = await approved(db.pool);
  await there.send(({ method }) => (method === "POST" ? "lost" : undefined));
  await changeOrder(db.pool, id, 1, typed("Ada Obi", "80,000"), ME);
  await approve(db.pool, id);
  await there.send();
  expect(there.account.holds()).toHaveLength(0);
  await later();
  await there.send();
  await there.send();
  // The first was never asked for: its pass was lost. So only the change is there.
  expect(await states(id)).toEqual(["there", "left"]);
  expect(there.account.holds().map(({ naira }) => naira)).toEqual([160_000]);
});

test("an order that is refused waits for a person, says so, and holds up no other", async () => {
  const account = zohoAccount();
  const picky = {
    ...account,
    answer: (asked: Asked) =>
      asked.method === "POST" &&
      asked.url.pathname.endsWith("/contacts") &&
      asked.body.includes("Refused")
        ? { status: 400, body: '{"code":15,"message":"No"}' }
        : account.answer(asked),
  };
  const there = await place(db.pool, zoho, zohoSamples, picky);
  const bad = await approved(db.pool, "Refused");
  const good = await approved(db.pool, "Good");
  await there.send();
  expect(await outOf(db.pool, bad)).toMatchObject([{ state: "refused", problem: "refused_15" }]);
  expect(await states(good)).toEqual(["there"]);
  const facts = async () =>
    (await healthFacts(db.pool)).flatMap(({ facts }) => troubles(facts, Date.now()));
  expect(await facts()).toEqual([{ what: "stuck", code: "refused_15", count: 1 }]);
  await later();
  await there.send();
  expect(await states(bad)).toEqual(["refused"]);
  // Tried again by a person, and refused again.
  expect(await sendTo(db.pool, bad, there.id, ME)).toBe(true);
  expect(await facts()).toEqual([]);
  await there.send();
  expect(await facts()).toHaveLength(1);
  expect(await leaveOut(db.pool, bad, there.id, ME)).toBe(true);
  expect(await facts()).toEqual([]);
});

test("a key that stops working is said, and what waited goes out once it is replaced", async () => {
  const there = await place(db.pool, zoho, zohoSamples);
  const id = await approved(db.pool);
  for (let i = 0; i < 3; i++) {
    await later();
    await there.send(() => "key");
  }
  expect((await healthFacts(db.pool)).flatMap(({ facts }) => troubles(facts, Date.now()))).toEqual([
    { what: "stuck", code: "key", count: 1 },
  ]);
  await there.send();
  expect(await states(id)).toEqual(["waiting"]);
  await tryNow(db.pool, there.id);
  await there.send();
  expect(await states(id)).toEqual(["there"]);
});

test("one pass serves many orders, because only a few are given in ten minutes", async () => {
  const there = await place(db.pool, zoho, zohoSamples);
  for (let i = 0; i < 5; i++) await approved(db.pool, `Customer ${i}`);
  let passes = 0;
  await there.send(({ url }) => {
    if (url.pathname.endsWith("/token")) passes++;
    return undefined;
  });
  await approved(db.pool, "One more");
  await there.send(({ url }) => {
    if (url.pathname.endsWith("/token")) passes++;
    return undefined;
  });
  expect(passes).toBe(1);
  expect(there.account.holds()).toHaveLength(6);
});

test("a total that is another there is shown", async () => {
  const there = await place(db.pool, zoho, zohoSamples, zohoAccount({ tax: 100 }));
  const id = await approved(db.pool);
  await there.send();
  expect(await outOf(db.pool, id)).toMatchObject([{ state: "there", otherTotal: 170_100_00n }]);
});

test("turned off, nothing more goes out", async () => {
  const there = await place(db.pool, sheets, sheetSamples);
  const id = await approved(db.pool);
  await turnOffConnection(db.pool, there.id, ME);
  await there.send();
  expect(there.account.holds()).toEqual([]);
  expect(await listPlaces(db.pool)).toEqual([]);
  expect(await outOf(db.pool, id)).toEqual([]);
  await approved(db.pool);
  expect(await takeNext(db.pool, there.id)).toBeUndefined();
});

test("not set up yet: no order is put in line for it", async () => {
  const given = { connector: "google-sheets", label: "New", needsFormat: false, takesOrders: true };
  await addConnection(db.pool, given, ME);
  expect(await outOf(db.pool, await approved(db.pool))).toEqual([]);
});

test("the database itself refuses what was not approved, and to forget what is there", async () => {
  const there = await place(db.pool, sheets, sheetSamples);
  const id = randomUUID();
  await addOrder(db.pool, id, typed(), ME);
  await expect(
    db.pool.query("INSERT INTO order_out (order_id, version, connection_id) VALUES ($1, 1, $2)", [
      ...[id, there.id],
    ]),
  ).rejects.toThrow(/foreign key/);
  await approve(db.pool, id);
  await there.send();
  await expect(
    db.pool.query("UPDATE order_out SET state = 'waiting', name = NULL, done_at = NULL"),
  ).rejects.toThrow(/stays there/);
  await expect(db.pool.query("DELETE FROM order_out")).rejects.toThrow(/permission denied/);
});

describe("joining", () => {
  const join = (connector: Connector, given: Record<string, string>, account = {}, saved = {}) =>
    connector.joins?.(
      madeUpClient({ ...sheetAccount(), ...account })(connector.operations),
      given,
      saved,
    );
  test.each([
    ["not shared", { shared: false }, "Share the sheet with orders@made-up-shop"],
    ["no tab called Orders", { tab: "Sheet1" }, "no tab called Orders"],
    ["a tab with something else", { cells: [["Expenses"]] }, "already has something in it"],
  ])("a sheet with %s says what to do", async (_, how, says) => {
    const answer = await join(sheets, { ...sheetSamples.given }, sheetAccount(how));
    expect(answer).toMatchObject({ problem: expect.stringContaining(says) });
  });
  test("the key file itself is not kept, and the sheet can be joined again", async () => {
    const account = sheetAccount();
    const joined = await join(sheets, { ...sheetSamples.given }, account);
    const keep = joined && "keep" in joined ? joined.keep : {};
    expect(Object.keys(keep).sort()).toEqual(["email", "robot", "sheet"]);
    expect(keep.robot).not.toContain("PRIVATE KEY");
    expect(keep.robot?.length).toBeLessThan(2000);
    const again = await join(sheets, { sheet: sheetSamples.given.sheet ?? "" }, account, keep);
    expect(again).toEqual({ keep: { sheet: keep.sheet } });
  });
  test("of several businesses the owner names one, and one not in naira is refused", async () => {
    const two = zohoAccount({ businesses: ["111", "222"] });
    const given = { ...zohoSamples.given };
    expect(await join(zoho, given, two)).toMatchObject({
      problem: expect.stringContaining("several businesses"),
    });
    const named = await join(
      ...[zoho, { ...given, business: "222" }, zohoAccount({ businesses: ["111", "222"] })],
    );
    expect(named).toMatchObject({ keep: { business: "222", lasting: "1000.last" } });
    expect(await join(zoho, given, zohoAccount({ currency: "USD" }))).toMatchObject({
      problem: expect.stringContaining("naira"),
    });
  });
});

/** One deliberately bad connection for each thing that can go wrong. */
const takes = zoho.takes as NonNullable<Connector["takes"]>;
const BAD: [string, string, Partial<Connector>][] = [
  ["can't be joined", "must be able to join", { joins: undefined } as never],
  [
    "says an order is missing when it can't tell",
    'not there when the answer is "down"',
    { takes: { ...takes, find: (...given) => takes.find(...given).catch(() => undefined) } },
  ],
  [
    "never finds what it wrote",
    "does not find what it wrote",
    { takes: { ...takes, find: async () => undefined } },
  ],
  [
    "takes any order for this one",
    "takes another order for this one",
    {
      takes: {
        ...takes,
        find: (call, secrets, pass) => takes.find(call, secrets, pass, "RP-117-1-3f9a2c41"),
      },
    },
  ],
  [
    "loses the discount",
    "the total is another there",
    {
      takes: {
        ...takes,
        put: (call, secrets, pass, order) =>
          takes.put(call, secrets, pass, {
            ...order,
            lines: order.lines.filter(({ amount }) => amount > 0n),
          }),
      },
    },
  ],
  [
    "writes it twice",
    "exactly one order",
    {
      takes: {
        ...takes,
        put: async (...given) => {
          await takes.put(...given);
          return takes.put(...given);
        },
      },
    },
  ],
  [
    "gives up when it is down",
    'gives up on an order when the answer is "down"',
    {
      takes: {
        ...takes,
        find: (...given) =>
          takes.find(...given).catch(() => Promise.reject(new NotAnswered("refused"))),
      },
    },
  ],
  ["does not say what to know", "what the owner must know", { limits: [] }],
  [
    "lists something else",
    "sends no alerts",
    {
      operations: zoho.operations.map((one) =>
        one.name === "add-quote-com" ? { ...one, effect: "alert" } : one,
      ),
    },
  ],
];
test.each(BAD)("a place with this fault is caught: %s", async (_, expected, broken) => {
  const found = await goingFaults({ ...zoho, ...broken }, zohoSamples);
  expect(found.join("\n")).toContain(expected);
});
