import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  guessColumns,
  headerOf,
  type StatementFormat,
  statementFormat,
} from "../src/connections/statement.ts";
import { openTable } from "../src/core/table.ts";
import { addConnection } from "../src/db/connections.ts";
import { listFiles } from "../src/db/files.ts";
import { CONNECTORS } from "../src/receiving/connectors.ts";
import { acceptFile, previewFile, saveFile } from "../src/receiving/files.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, message, report, sign, write } from "./fake.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
beforeAll(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
});
afterAll(async () => {
  await owner.end();
  await db.drop();
});
beforeEach(() => owner.query("TRUNCATE connection, notice, evidence, payment CASCADE"));

const OWNER = "person:test";
const HEAD = "Date,Narration,Debit,Credit,Balance";
/** Lines like "3 Ada 2000" become a statement whose balance adds up. */
function csv(...lines: string[]): Buffer {
  let balance = 1_000_000;
  const rows = lines.map((line) => {
    const [day, who, amount] = line.split(" ");
    balance += Number(amount);
    return `${day}/12/2026,TRF FROM ${who},,${amount}.00,${balance}.00`;
  });
  return Buffer.from([HEAD, ...rows].join("\n"));
}
const format = (raw: Buffer): StatementFormat => {
  const table = openTable(raw) as { rows: string[][] };
  const header = table.rows[headerOf(table.rows) ?? -1] as string[];
  const rest = { dates: "day first", lumps: ["settlement"], skip: [] } as const;
  return statementFormat(header, guessColumns(header), {
    ...rest,
    lumps: [...rest.lumps],
    skip: [],
  }) as StatementFormat;
};
const FORMAT = format(csv("1 Ada 1"));
const account = () =>
  addConnection(
    db.pool,
    { connector: "statement", label: "Main account", needsFormat: true, needsApproval: true },
    OWNER,
  );
const read = () =>
  sweep(desk(db.pool, { connectors: new Map([...CONNECTORS, ...desk(db.pool).connectors]) }));
async function load(id: string, raw: Buffer, sure = false) {
  const notice = (await saveFile(db.pool, id, raw)) as string;
  const preview = await previewFile(db.pool, id, raw, FORMAT);
  const answer = await acceptFile(db.pool, id, notice, FORMAT, sure, OWNER);
  await read();
  return { notice, answer, ...preview };
}
const lines = async (id: string) =>
  (
    await db.pool.query(
      `SELECT count(*)::int AS n, coalesce(sum(p.amount_minor), 0)::float AS total FROM payment_now p
       WHERE p.id IN (SELECT payment_id FROM payment_evidence pe JOIN evidence e ON e.id = pe.evidence_id
         WHERE e.connection_id = $1 AND pe.undone_at IS NULL)`,
      [id],
    )
  ).rows[0];

test("nothing counts until the owner accepts it", async () => {
  const id = await account();
  const raw = csv("1 Ada 5000", "2 Musa 700");
  const notice = (await saveFile(db.pool, id, raw)) as string;
  await read();
  expect(await lines(id)).toEqual({ n: 0, total: 0 });
  expect(await acceptFile(db.pool, id, notice, FORMAT, false, OWNER)).toBe("accepted");
  await read();
  expect(await lines(id)).toEqual({ n: 2, total: 570000 });
  const { rows } = await db.pool.query(
    "SELECT DISTINCT trust FROM evidence WHERE connection_id = $1",
    [id],
  );
  expect(rows).toEqual([{ trust: "confirmed" }]);
});

test("the same file twice adds nothing", async () => {
  const id = await account();
  const raw = csv("1 Ada 5000", "1 Ada 5000");
  const first = await load(id, raw);
  const second = await load(id, raw);
  expect(second.notice).toBe(first.notice);
  expect(second).toMatchObject({ answer: "already", fresh: 0, known: 2 });
  expect(await lines(id)).toEqual({ n: 2, total: 1000000 }); // two identical real lines both count
});

test("each file is read with the columns it was accepted with, whatever is accepted next", async () => {
  const id = await account();
  const first = csv("1 Ada 5000");
  const second = Buffer.from(
    "Narration,Date,Credit,Debit,Balance\nTRF FROM Musa,2/12/2026,700.00,,700.00",
  );
  const kept = [
    [await saveFile(db.pool, id, first), FORMAT],
    [await saveFile(db.pool, id, second), format(second)],
  ] as const;
  for (const [notice, columns] of kept)
    expect(await acceptFile(db.pool, id, notice as string, columns, false, OWNER)).toBe("accepted");
  await read(); // only now: the worker was busy, or was started again
  expect(await lines(id)).toEqual({ n: 2, total: 570000 });
});

test("the preview counts a line as new when only another kind of it is here", async () => {
  const id = await account();
  const raw = csv("1 Ada 5000");
  await load(id, raw);
  const lumps = { ...FORMAT, lumps: ["ada"] } as StatementFormat;
  expect(await previewFile(db.pool, id, raw, lumps)).toMatchObject({ fresh: 1, known: 0 });
});

test("overlapping statements add only what is new", async () => {
  const id = await account();
  await load(id, csv("1 Ada 5000", "2 Musa 700", "3 Ada 900", "3 Ada 900"));
  const next = await load(
    id,
    csv("2 Musa 700", "3 Ada 900", "3 Ada 900", "3 Ada 900", "4 Bola 50"),
  );
  expect(next).toMatchObject({ answer: "accepted", fresh: 2, known: 3, warnings: [] });
  expect(await lines(id)).toEqual({ n: 6, total: (5000 + 700 + 900 * 3 + 50) * 100 });
});

test("the same account exported in another way is stopped before it counts twice", async () => {
  const id = await account();
  await load(id, csv("1 Ada 5000", "2 Musa 700", "3 Ada 900"));
  // Another export of the same days names the customer differently.
  const other = csv("1 Ada 5000", "2 MUSA-BELLO 700", "3 Ada 900");
  const tried = await load(id, other);
  expect(tried).toMatchObject({ answer: "not sure", fresh: 1 });
  expect(tried.warnings.join()).toContain("counted twice");
  expect(await lines(id)).toMatchObject({ n: 3 });
  expect((await load(id, other, true)).answer).toBe("accepted");
});

test("a doubtful file needs a second yes", async () => {
  const id = await account();
  const text = csv("1 Ada 5000", "2 Musa 700", "3 Ada 900").toString().split("\n");
  const missing = Buffer.from([text[0], text[1], text[3]].join("\n"));
  expect((await load(id, missing)).warnings.join()).toContain("does not add up in 1 place");
  const lump = Buffer.from(`${HEAD}\n1/12/2026,POS STLMT 0112,,900.00,900.00`);
  expect((await load(id, lump)).warnings.join()).toContain("lump sum");
  const unclear = Buffer.from(`${HEAD}\n1/12/2026,x,,9.000,\n1/12/2026,y,,9,`);
  expect((await load(id, unclear)).warnings.join()).toContain("1 line could not be read");
  expect(await lines(id)).toEqual({ n: 0, total: 0 });
  expect((await load(id, Buffer.from(`${HEAD}\n1/12/2026,x,5,,`))).answer).toBe("nothing");
  const back = Buffer.from(`${HEAD}\n1/12/2026,RVSL ADA,5,,\n1/12/2026,TRF,,9,`);
  expect((await load(id, back)).warnings.join()).toContain("money taken back");
  // Once accepted, it is never asked about again.
  expect((await load(id, back, true)).answer).toBe("accepted");
  expect((await load(id, back)).answer).toBe("already");
});

test("a statement confirms what the POS reported, and is counted once", async () => {
  const id = await account();
  const pos = await connect(db.pool, "fake-signed");
  const session = "000013261207090000123456789012";
  const body = write(
    report({
      amount: 777000n,
      from: Date.UTC(2026, 11, 7, 9),
      to: Date.UTC(2026, 11, 7, 9),
      references: [{ scheme: "nip-session", value: session }],
    }),
  );
  await receive(desk(db.pool), pos.code, message(body, { "x-signature": sign(body) }));
  await read();
  await load(id, Buffer.from(`${HEAD}\n7/12/2026,NIP ${session} ADA,,"7,770.00",7770`));
  const { rows } = await db.pool.query(
    "SELECT trust, evidence_count FROM payment_now WHERE amount_minor = 777000",
  );
  expect(rows).toEqual([{ trust: "confirmed", evidence_count: 2 }]);
});

test("the list says a file is counted only once its lines are in", async () => {
  const id = await account();
  const raw = csv("1 Ada 5000", "2 Musa 700");
  const notice = (await saveFile(db.pool, id, raw)) as string;
  const status = async () =>
    (await listFiles(db.pool, id)).map(({ approved, lines }) => ({ approved, lines }));
  expect(await status()).toEqual([{ approved: false, lines: null }]);
  await acceptFile(db.pool, id, notice, FORMAT, false, OWNER);
  // A worker that doesn't know this kind of file leaves it waiting, and says so.
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  await sweep({ pool: db.pool, connectors: new Map() });
  expect(said.mock.calls.join()).toContain("unknown_connector");
  said.mockRestore();
  expect(await status()).toEqual([{ approved: true, lines: null }]);
  await read();
  expect(await status()).toEqual([{ approved: true, lines: 2 }]);
});

test("a file can't be accepted through another connection", async () => {
  const [a, b] = [await account(), await account()];
  const notice = (await saveFile(db.pool, a, csv("1 Ada 1"))) as string;
  expect(await acceptFile(db.pool, b, notice, FORMAT, true, OWNER)).toBe("gone");
});

test("a very large statement is read in seconds", async () => {
  const id = await account();
  const pos = await connect(db.pool, "fake-plain");
  const many = (n: number, make: (i: number) => string) =>
    Array.from({ length: n }, (_, i) => make(i));
  // 9,000 POS reports in the same three weeks, so that the rules have something to compare with.
  const at = (i: number) => Date.UTC(2026, 11, 1 + (i % 21), 9, i % 60);
  for (let part = 0; part < 9; part++) {
    const reports = Array.from({ length: 1000 }, (_, i) =>
      report({ amount: BigInt(1_000_000 + part * 1000 + i) * 100n, from: at(i), to: at(i) }),
    );
    await receive(desk(db.pool), pos.code, message(write(...reports)));
  }
  await read();
  const raw = csv(...many(9_900, (i) => `${1 + (i % 21)} P${i} ${2_000 + i}`));
  const notice = (await saveFile(db.pool, id, raw)) as string;
  expect(await acceptFile(db.pool, id, notice, FORMAT, true, OWNER)).toBe("accepted");
  const started = Date.now();
  let [last, longest] = [started, 0];
  const pulse = setInterval(() => {
    longest = Math.max(longest, Date.now() - last);
    last = Date.now();
  }, 10);
  await read();
  clearInterval(pulse);
  const took = Date.now() - started;
  expect((await lines(id)).n).toBe(9_900);
  // Messages and pages must still get through. The limits leave room for a slow computer.
  expect(longest, "longest freeze in ms").toBeLessThan(2_000);
  expect(took, "ms in all").toBeLessThan(30_000);
}, 90_000);
