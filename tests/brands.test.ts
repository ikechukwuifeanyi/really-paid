import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Connector } from "../src/connections/contract.ts";
import type { GoingSamples } from "../src/connections/going.ts";
import type { Samples } from "../src/connections/samples.ts";
import { addConnection, turnOffConnection } from "../src/db/connections.ts";
import { listPlaces, outOf } from "../src/db/out.ts";
import { codeHash, receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { desk, message } from "./fake.ts";
import { approved, place } from "./places.ts";

/** Q11: adding a brand changes its own folder and the list of connections. Nothing else. */
const ROOT = join(import.meta.dirname, "..");
const LIST = "src/receiving/connectors.ts";
const brands = readdirSync(join(ROOT, "connectors"));
const program = ["src", "migrations", "scripts"].flatMap((folder) =>
  readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => relative(ROOT, join(file.parentPath, file.name))),
);
const named = (text: string) =>
  brands.filter((brand) => brand !== "example" && text.toLowerCase().includes(brand));

test("no other file of the program knows a brand by name", () => {
  expect(program.length).toBeGreaterThan(50);
  const known = program.filter((file) => named(readFileSync(join(ROOT, file), "utf8")).length);
  expect(known).toEqual([LIST]);
  // It is not passing because it can't see: a brand treated differently somewhere is found.
  expect(named('if (connector === "paystack") return "special";')).toEqual(["paystack"]);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db?.drop());

/** For one that orders go to: from a person's yes to one order there. */
async function goesOutOnce(connector: Connector, samples: GoingSamples) {
  // One that was tried before this must not take the order too.
  for (const { id } of await listPlaces(db.pool)) await turnOffConnection(db.pool, id, "test");
  const there = await place(db.pool, connector, samples);
  const id = await approved(db.pool);
  await there.send();
  await there.send();
  expect(there.account.holds()).toHaveLength(1);
  expect(await outOf(db.pool, id)).toMatchObject([{ state: "there", otherTotal: null }]);
}

describe.each(brands)("%s", (name) => {
  test("goes from a message to a stored fact with nothing else changed", async () => {
    const { default: connector }: { default: Connector } = await import(
      `../connectors/${name}/connector.ts`
    );
    const { default: samples }: { default: Samples } = await import(
      `../connectors/${name}/samples.ts`
    );
    if (connector.takes) return goesOutOnce(connector, samples as unknown as GoingSamples);
    const code = `code-for-${name}`;
    const given = { connector: name, label: name, needsFormat: false, codeHash: codeHash(code) };
    const id = await addConnection(db.pool, given, "test");
    // The samples happened before today, and a shop's earlier orders are not brought in.
    const owner = new Client({ connectionString: db.owner });
    await owner.connect();
    await owner.query("UPDATE connection SET created_at = '2026-01-01' WHERE id = $1", [id]);
    await owner.end();
    const ours = desk(db.pool, {
      connectors: new Map([[name, connector]]),
      secrets: async () => samples.secrets,
    });
    const facts = async () =>
      (
        await db.pool.query(
          `SELECT DISTINCT record_id, kind::text FROM evidence WHERE connection_id = $1
           UNION SELECT record_id, 'order' FROM order_from WHERE connection_id = $1
           UNION SELECT id::text, 'chat' FROM chat_line WHERE connection_id = $1`,
          [id],
        )
      ).rows.length;

    for (const { body } of samples.messages) {
      const signed = samples.sign?.(body, samples.secrets, Date.now());
      const inside = signed && !Object.keys(signed).length;
      const refused = await receive(ours, code, message(inside ? `${body.slice(0, -1)} ` : body));
      if (connector.verify && !connector.unsigned) expect(refused.status).toBe(401);
      expect((await receive(ours, code, message(body, signed))).status).toBe(200);
    }
    await sweep(ours);
    const expected = new Set(
      samples.messages.flatMap(({ means, orders = [], chats = [] }) => [
        ...chats.map(({ record }) => `${record} chat`),
        ...means.map((m) => `${m.record} ${m.kind}`),
        ...orders.filter(({ state }) => state === "open").map((o) => `${o.record} order`),
      ]),
    );
    expect(expected.size).toBeGreaterThan(0);
    expect(await facts()).toBe(expected.size);
  });
});
