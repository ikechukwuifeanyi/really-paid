import { afterAll, beforeAll, expect, test } from "vitest";
import { onlyHere } from "../src/config.ts";
import { FIRST_STEPS, type Happened, starting } from "../src/core/starting.ts";
import { turnOffConnection } from "../src/db/connections.ts";
import { listMatches, undoMatch } from "../src/db/matches.ts";
import { whatHappened } from "../src/db/starting.ts";
import { SHOPS } from "../src/receiving/connectors.ts";
import { migratedDatabase } from "./database.ts";
import { connect } from "./fake.ts";
import { ME, shop } from "./shop.ts";

const NEW: Happened = {
  connected: false,
  paid: false,
  ordered: false,
  matched: false,
  priced: false,
  invited: false,
};

test("the next step is the first that has not happened, whatever happened after it", () => {
  expect(starting(NEW)).toEqual({ next: "connected", done: [], extras: ["priced", "invited"] });
  expect(starting({ ...NEW, connected: true })?.next).toBe("paid");
  expect(starting({ ...NEW, ordered: true })).toMatchObject({
    next: "connected",
    done: ["ordered"],
  });
  expect(starting({ ...NEW, priced: true })?.extras).toEqual(["invited"]);
});

test("the guide goes once one order has met its payment, also without the extras", () => {
  const all = Object.fromEntries(FIRST_STEPS.map((step) => [step, true]));
  expect(starting({ ...NEW, ...all })).toBeUndefined();
  for (const step of FIRST_STEPS)
    expect(starting({ ...NEW, ...all, priced: true, invited: true, [step]: false })?.next).toBe(
      step,
    );
});

test("a copy on one computer is told that no payment company can reach it", () => {
  const at = (APP_URL: string) => onlyHere({ NODE_ENV: "test", APP_URL });
  expect(at("http://localhost:3000")).toBe(true);
  expect(at("http://127.0.0.1:3000")).toBe(true);
  expect(at("https://paid.example.com")).toBe(false);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db?.drop());

test("each step is ticked by what really happened, and an undo never brings the guide back", async () => {
  const { pay, order, match } = shop(db.pool);
  const now = async () => starting(await whatHappened(db.pool, SHOPS));
  expect(await now()).toMatchObject({ next: "connected", done: [] });

  // No money can arrive through a shop.
  for (const name of SHOPS) await connect(db.pool, name);
  expect(SHOPS.length).toBeGreaterThan(1);
  expect(await now()).toMatchObject({ next: "connected", done: [] });

  await connect(db.pool, "fake-signed");
  expect(await now()).toMatchObject({ next: "paid", done: ["connected"] });
  const payment = await pay(5_000);
  expect(await now()).toMatchObject({ next: "ordered" });
  const made = await order("Ada Obi", 5_000);
  expect(await now()).toMatchObject({ next: "matched" });
  await match(made, payment.id);
  expect(await now()).toBeUndefined();

  const { live } = await listMatches(db.pool, { order: made });
  await undoMatch(db.pool, live[0]?.id ?? "", ME);
  const { rows } = await db.pool.query<{ id: string }>("SELECT id FROM connection");
  expect(rows.length).toBeGreaterThan(1);
  for (const { id } of rows) await turnOffConnection(db.pool, id, ME);
  expect(await now()).toBeUndefined();
});
