import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import shop from "../connectors/woocommerce/connector.ts";
import samples from "../connectors/woocommerce/samples.ts";
import { copyFile, sheetOf } from "../src/app/settings/customers/file/copy.ts";
import { fits, inBytes, readSought, type Sought } from "../src/core/customer.ts";
import { saveChats } from "../src/db/chats.ts";
import { openConnection } from "../src/db/connections.ts";
import {
  copyOfCustomer,
  eraseCustomer,
  findCustomer,
  namelessSince,
  type Piece,
} from "../src/db/customers.ts";
import { listPayments } from "../src/db/ledger.ts";
import { keepFile, listNow, openImportFile } from "../src/db/lists.ts";
import { keepOrderFile, openMessage } from "../src/db/messages.ts";
import { changeOrder, listOrders, openOrder } from "../src/db/orders.ts";
import { finishReading, setAi, startReading } from "../src/db/readings.ts";
import { openFile } from "../src/db/sent.ts";
import { fillDemo } from "../src/demo/fill.ts";
import { readWorkbook } from "../src/importer/xlsx.ts";
import { saveFile } from "../src/receiving/files.ts";
import { receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { connect, desk, message, report, write } from "./fake.ts";
import { PURCHASE_ORDER } from "./made-files.ts";
import { ME } from "./shop.ts";

const KEY = "a-made-up-master-key-that-is-long-enough";
let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
  await fillDemo(db.pool, { setupCode: "a-made-up-setup-code", masterKey: KEY });
});
afterAll(async () => {
  await owner.end();
  await db.drop();
});

/** Every column of every table, also the ones that nobody thought of. Files are looked through as bytes. */
async function traces(pattern: RegExp): Promise<string[]> {
  const { rows: columns } = await owner.query<{ s: string; t: string; c: string; bytes: boolean }>(
    `SELECT n.nspname AS s, c.relname AS t, a.attname AS c, a.atttypid = 'bytea'::regtype AS bytes
     FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')`,
  );
  expect(columns.length).toBeGreaterThan(200);
  const found: string[] = [];
  for (const { s, t, c, bytes } of columns) {
    const text = bytes ? `encode("${c}", 'escape')` : `"${c}"::text`;
    const { rowCount } = await owner.query(
      `SELECT 1 FROM "${s}"."${t}" WHERE ${text} ~* $1 LIMIT 1`,
      [pattern.source],
    );
    if (rowCount) found.push(`${t}.${c}`);
  }
  return found.sort();
}
const look = async (name: string, phone = "") => {
  const read = readSought(name, phone);
  if ("problem" in read) throw new Error(read.problem);
  return { sought: read.sought, ...(await findCustomer(db.pool, read.sought)) };
};
const erase = (picks: Piece[], sought: Sought) => eraseCustomer(db.pool, picks, sought, ME);
/** All that money and orders come to. None of it may move. */
const books = async () =>
  JSON.stringify(
    [
      await listPayments(db.pool, 1, 200),
      (await listOrders(db.pool, 1, 200)).orders.map(({ customer: _, ...rest }) => rest),
      (await owner.query("SELECT * FROM order_line ORDER BY version_id, place")).rows,
      (await owner.query("SELECT * FROM order_match ORDER BY id")).rows,
      (await owner.query("SELECT * FROM payment_now ORDER BY id")).rows,
      (await owner.query("SELECT id, amount_minor, occurred_at, trust FROM evidence ORDER BY id"))
        .rows,
      (await owner.query("SELECT import_id, place, amount_minor FROM list_line ORDER BY 1, 2"))
        .rows,
    ],
    (key, value) =>
      key === "payer" || key === "words" ? null : typeof value === "bigint" ? `${value}` : value,
  );

test("a customer who paid twice, was on every list and in a file: nothing of them is left", async () => {
  // Also in an old list, a changed order, and a file that was sent and never used.
  await keepFile(db.pool, "customers", Buffer.from("Name\nNgozi Ali\nUju Eke\n"), ME);
  const mine = (await listOrders(db.pool, 1, 200)).orders.find((o) => o.customer === "Ngozi Ali");
  const id = mine?.id as string;
  const { now } = (await openOrder(db.pool, id)) as NonNullable<
    Awaited<ReturnType<typeof openOrder>>
  >;
  await changeOrder(db.pool, id, 1, { ...now, note: "Ngozi's sister collects it" }, ME);

  expect(await traces(/ngozi/)).toEqual(
    [
      ...["evidence.payer", "import_file.body", "list_line.name", "notice.body"],
      ...["order_version.customer", "order_version.note", "evidence.words"],
    ].sort(),
  );
  const before = await books();
  const { sought, pieces, more } = await look("ngozi  ALI");
  expect(more).toBe(false);
  const count = (kind: string) => pieces.filter((p) => p.kind === kind).length;
  expect([count("order"), count("payment"), count("line")]).toEqual([1, 2, 1]);
  expect(pieces.filter((p) => p.kind !== "original").every(({ sure }) => sure)).toBe(true);

  const gone = await erase(pieces, sought);
  // Two alerts, and the bank's statement that holds them too.
  expect(gone).toMatchObject({ orders: 1, payments: 2, lines: 1, originals: 3 });
  expect(gone?.elsewhere).toEqual(["Bank alerts", "Main account"]);
  expect(await traces(/ngozi/)).toEqual([]);
  expect(await books()).toBe(before);
  expect((await look("Ngozi Ali")).pieces).toEqual([]);

  // Everyone else is as they were.
  const { orders } = await listOrders(db.pool, 1, 200);
  expect(orders.find((o) => o.id === id)?.customer).toBe("Removed customer");
  expect(orders.filter((o) => o.customer === "Removed customer")).toHaveLength(1);
  expect((await listNow(db.pool, "customers"))?.lines.map(({ name }) => name)).toEqual([
    ...["Removed customer", "Musa Bello", "Chidi Eze", "Funke Ade", "Bayo Cole", "Grace Udo"],
    ...["Halima Sani", "Kemi Bright"],
  ]);
  const sent = await openFile(db.pool, 1);
  expect(sent.map(({ customer }) => customer)).toEqual(["Removed customer", "Musa Bello"]);
  expect(await namelessSince(db.pool, id)).toMatchObject({ at: expect.any(Date) });
  expect(
    (
      await owner.query(
        "SELECT actor, action FROM event WHERE subject_id = $1 ORDER BY at DESC LIMIT 1",
        [id],
      )
    ).rows,
  ).toEqual([{ actor: ME, action: "order.customer_removed" }]);
});

test("a chat, a PDF and what AI made of them go too, found by the phone number", async () => {
  const { rows } = await owner.query("SELECT id FROM connection WHERE label LIKE 'Shop WhatsApp%'");
  await saveChats(
    db.pool,
    rows[0].id,
    [
      {
        record: "late",
        customer: "2348035550101",
        name: "Uju Eke",
        phone: "+2348035550101",
        words: "Is it ready?",
        at: Date.now(),
      },
    ] as never,
    100,
  );
  const file = {
    body: PURCHASE_ORDER,
    words: "For Uju Eke, 0803 555 0101\nRice 2",
    kind: "application/pdf",
    pages: 1,
    bare: 0,
  } as const;
  const id = (await keepOrderFile(db.pool, file, ME)) as string;
  await setAi(
    db.pool,
    () => KEY,
    { company: "anthropic", model: "a-made-up-model", limitCents: 100, key: "made-up-key" },
    ME,
  );
  const setting = (await owner.query("SELECT id FROM ai_setting")).rows[0].id;
  const read = async () => {
    const started = await startReading(db.pool, { message: id, setting, prompt: 1, held: 5n }, ME);
    if (typeof started !== "object") throw new Error(started);
    return started.id;
  };
  await finishReading(db.pool, await read(), {
    answer: { customer: "Uju Eke" } as never,
    cost: 3n,
  });

  const { sought, pieces } = await look("", "+234 803 555 0101");
  expect(pieces.map(({ kind, sure }) => [kind, sure])).toEqual([
    ["message", false],
    ["chat", true],
  ]);
  const copy = await copyOfCustomer(db.pool, pieces, sought);
  if (copy === "large") throw new Error("large");
  expect(copy.messages.map(({ body }) => body).sort()).toEqual([file.words, "Is it ready?"].sort());
  expect(copy.files.map(({ kind, body }) => [kind, body.equals(PURCHASE_ORDER)])).toEqual([
    ["application/pdf", true],
  ]);
  expect(await erase(pieces, sought)).toMatchObject({ messages: 2, orders: 0 });
  expect(await traces(/uju eke|8035550101|803 555/)).toEqual([]);
  expect(await openMessage(db.pool, id)).toMatchObject({
    file: null,
    sender: null,
    before: undefined,
  });
  // What it cost still counts for the month.
  expect((await owner.query("SELECT cost_nano, problem, answer FROM ai_reading")).rows).toEqual([
    { cost_nano: "3", problem: "erased", answer: null },
  ]);
});

test("an answer that AI gives after the removal is not kept", async () => {
  const body = {
    words: "Rice for Wale Ojo",
    body: PURCHASE_ORDER,
    kind: "application/pdf",
    pages: 1,
    bare: 0,
  } as const;
  const id = (await keepOrderFile(db.pool, body, ME)) as string;
  const setting = (await owner.query("SELECT id FROM ai_setting")).rows[0].id;
  const started = await startReading(db.pool, { message: id, setting, prompt: 1, held: 5n }, ME);
  if (typeof started !== "object") throw new Error(started);
  const { sought, pieces } = await look("Wale Ojo");
  await erase(pieces, sought);
  await finishReading(db.pool, started.id, { answer: { customer: "Wale Ojo" } as never });
  expect(await traces(/wale/)).toEqual([]);
});

const first = JSON.parse(samples.messages[0]?.body as string);
const ours = () =>
  desk(db.pool, {
    connectors: new Map([[shop.name, shop]]),
    secrets: async () => samples.secrets,
  });
const say = async (code: string, given: object) => {
  const body = JSON.stringify({ ...first, ...given });
  const answer = await receive(
    ours(),
    code,
    message(body, samples.sign?.(body, samples.secrets, 0)),
  );
  expect(answer.status).toBe(200);
  await sweep(ours());
};
const at = (minute: number) => ({ date_modified_gmt: `2026-12-01T12:${minute}:00` });

test("a shop that sends the order again doesn't bring the name back, and its changes still count", async () => {
  const { id, code } = await connect(db.pool, shop.name);
  await owner.query("UPDATE connection SET created_at = '2026-11-30' WHERE id = $1", [id]);
  await say(code, {});
  // The same again a little later: read, and not worth a line of its own.
  await say(code, { ...at(10), number: "727", customer_note: "Ask for Ada Obi" });
  const { sought, pieces } = await look("Ada Obi");
  const order = pieces.find(({ kind }) => kind === "order") as Piece;
  const copy = await copyOfCustomer(db.pool, pieces, sought);
  if (copy === "large") throw new Error("large");
  // The shop's own words, with the address that we never read.
  expect(copy.files.length).toBeGreaterThan(0);
  expect(JSON.parse(`${copy.files[0]?.body}`)).toHaveProperty("billing");
  const gone = await erase(pieces, sought);
  expect(gone?.elsewhere).toContain("Made-up");
  expect(await traces(/ada obi/)).toEqual(["person.name"]);

  await say(code, {
    ...at(20),
    ...{ total: "88500.75", customer_note: "Ask for Ada Obi" },
    line_items: [{ ...first.line_items[0], quantity: 1, total: "85000.75" }],
  });
  const now = await openOrder(db.pool, order.id);
  expect(now?.now).toMatchObject({
    customer: "Removed customer",
    note: undefined,
    total: 8850075n,
  });
  // The owner of the made-up shop has the same name, and stays.
  expect(await traces(/ada obi/)).toEqual(["person.name"]);
  expect((await look("Ada Obi")).pieces.filter(({ kind }) => kind === "order")).toEqual([]);
  // The very same message a third time is still known.
  const notices = async () =>
    (await owner.query("SELECT count(*)::int AS n FROM notice")).rows[0].n;
  const had = await notices();
  await say(code, {});
  expect(await notices()).toBe(had);
});

test("an order that never became one here goes too, and doesn't come back with its name", async () => {
  const { id, code } = await connect(db.pool, shop.name);
  await owner.query("UPDATE connection SET created_at = '2026-11-30' WHERE id = $1", [id]);
  const billing = { ...first.billing, first_name: "Ebele", last_name: "Ukaegbu" };
  await say(code, { id: 801, number: "801", status: "pending", billing });
  await say(code, { id: 802, number: "802", currency: "USD", billing }); // waits as a message
  const { sought, pieces } = await look("Ebele Ukaegbu");
  expect(pieces.map(({ kind }) => kind).sort()).toEqual(["message", "original", "original"]);
  await erase(pieces, sought);
  expect(await traces(/ebele|ukaegbu/)).toEqual([]);
  for (const one of ["801", "802"])
    await say(code, { ...at(30), id: Number(one), number: one, billing });
  expect(await traces(/ebele|ukaegbu/)).toEqual([]);
  const { orders } = await listOrders(db.pool, 1, 200);
  expect(orders.filter(({ customer }) => customer === "Removed customer").length).toBeGreaterThan(
    1,
  );
});

test("a payment that is told of again stays without its name, and someone else's is only offered", async () => {
  const { id } = await connect(db.pool, "fake-plain");
  const at = desk(db.pool);
  const tell = async (more: object, trust = "reported") => {
    await owner.query("INSERT INTO notice (connection_id, body, trust) VALUES ($1, $2, $3)", [
      ...[id, Buffer.from(write(report({ record: "again", payer: "Sade Lawal", ...more })))],
      trust,
    ]);
    await sweep(at);
  };
  await tell({});
  const { sought, pieces } = await look("Sade Lawal");
  const paid = pieces.find(({ kind }) => kind === "payment") as Piece;

  // She paid for an order of someone else. Theirs is ticked, and hers is only shown beside it.
  const { orders } = await listOrders(db.pool, 1, 200);
  const other = orders.find(({ customer }) => customer === "Bayo Cole");
  await owner.query(
    "INSERT INTO order_match (order_id, payment_id, currency, amount_minor, matched_by) VALUES ($1, $2, 'NGN', 1, $3)",
    [...[other?.id, paid.id, ME]],
  );
  const his = await look("Bayo Cole");
  expect(his.pieces.find((p) => p.id === paid.id)).toMatchObject({ sure: false });
  const copy = await copyOfCustomer(
    db.pool,
    his.pieces.filter((p) => p.id === other?.id),
    his.sought,
  );
  expect(copy !== "large" && copy.payments).toEqual([]);

  await erase(pieces, sought);
  expect(await traces(/sade lawal/)).toEqual([]);
  await tell({ words: "From Sade Lawal" }); // the same, in other words
  // Someone is looking at a list just then. It is not wiped.
  const list = Buffer.from("Name\nTobi Ade\n");
  const file = (await keepFile(db.pool, "customers", list, ME)) as string;
  await tell({}, "confirmed");
  expect(await traces(/sade lawal/)).toEqual([]);
  expect(await openImportFile(db.pool, "customers", file)).toEqual(list);
  // The original is still known by its fingerprint, so that each look-up doesn't save it again.
  const { rows } = await owner.query(
    "SELECT 1 FROM notice WHERE connection_id = $1 AND trust = 'confirmed' AND fingerprint = sha256($2)",
    [id, Buffer.from(write(report({ record: "again", payer: "Sade Lawal" })))],
  );
  expect(rows.length).toBeGreaterThan(0);
});

test("a number is found in an original with the spaces that people put in it", async () => {
  const { id } = await connect(db.pool, "fake-plain");
  await owner.query("INSERT INTO notice (connection_id, body) VALUES ($1, $2)", [
    ...[id, Buffer.from(write(report({ record: "spaced", words: "Call 0809 555-01 77" })))],
  ]);
  await sweep(desk(db.pool));
  const { pieces } = await look("", "08095550177");
  expect(pieces.map(({ kind }) => kind).sort()).toEqual(["original", "payment"]);
});

test("only what was ticked goes, and one word finds more than it takes", async () => {
  const { sought, pieces } = await look("Musa");
  expect(pieces.every(({ sure }) => !sure)).toBe(true);
  const line = pieces.filter(({ kind }) => kind === "line");
  expect(line).toHaveLength(1);
  expect(await erase(line, sought)).toMatchObject({
    orders: 0,
    payments: 0,
    lines: 1,
    originals: 0,
  });
  const { orders } = await listOrders(db.pool, 1, 200);
  expect(orders.some(({ customer }) => customer === "Musa Bello")).toBe(true);
  expect(await erase([], { name: "" })).toBeUndefined();
  const made_up = { ...line[0], id: randomUUID(), kind: "order" } as Piece;
  expect(await erase([made_up], sought)).toBeUndefined();
});

test("a statement that was never counted can be forgotten, and sent again", async () => {
  const { rows } = await owner.query("SELECT id FROM connection WHERE label LIKE 'Main account%'");
  const [bank] = rows;
  const body = Buffer.from("Date,Narration,Debit,Credit\n01/12/2026,TRF FROM YEMI OLA,,500\n");
  const file = (await saveFile(db.pool, bank.id, body)) as string;
  const { sought, pieces } = await look("Yemi Ola");
  expect(pieces.map(({ kind, id }) => [kind, id])).toEqual([["original", file]]);
  await erase(pieces, sought);
  expect(await traces(/yemi ola/)).toEqual([]);
  expect(await saveFile(db.pool, bank.id, body)).not.toBe(file);
  expect((await openConnection(db.pool, bank.id))?.id).toBe(bank.id);
});

test("a message that nobody has read yet is not thrown away", async () => {
  const { id } = await connect(db.pool, "anything");
  await owner.query("UPDATE connection SET needs_format = true WHERE id = $1", [id]);
  await owner.query("INSERT INTO notice (connection_id, body) VALUES ($1, $2)", [
    id,
    Buffer.from('{"from":"Zainab Umar","amount":500}'),
  ]);
  expect((await look("Zainab Umar")).pieces).toEqual([]);
});

test("a name in an original is found with its accents, in capitals, and as JSON writes it", async () => {
  const has = async (name: string, body: string) =>
    (
      await owner.query("SELECT lower(encode($1::bytea, 'escape')) ~ $2 AS yes", [
        Buffer.from(body),
        inBytes(name),
      ])
    ).rows[0].yes;
  for (const body of [
    '{"first_name":"Ọlá","last_name":"Adé"}',
    String.raw`{"first_name":"\u1eccl\u00e1","last_name":"Ad\u00e9"}`,
    "TRF FROM OLA ADE/POS",
    "ỌLÁ ADÉ",
    "Ọlá\nAdé".normalize("NFD"),
    "ADE, OLA",
  ])
    expect(await has("Ọlá Adé", body), body).toBe(true);
  for (const body of ["Olaoluwa Adeyemi", "Ola", "OLATUNDE", `Ola ${"x".repeat(80)} Ade`])
    expect(await has("Ọlá Adé", body), body).toBe(false);
  expect(await has("C++ .* (Shop)", "anything at all")).toBe(false);
});

test("which names are the same, and which only may be", () => {
  expect(fits("ada obi", "Ada  OBI")).toBe("same");
  expect(fits("Ada Obi", "Adá Obi")).toBe("same");
  expect(fits("Ada Obi", "OBI ADA NKEM")).toBe("maybe");
  expect(fits("Ada Nkem Obi", "Ada Obi")).toBe("maybe");
  expect(fits("Ada", "Ada Obi")).toBe("maybe");
  for (const other of ["Adaeze Obi", "Musa Obi", "Ada", "", "Removed customer"])
    expect(fits("Ada Obi", other), other).toBeUndefined();
});

test("what is typed to look for someone", () => {
  expect(readSought(" Ada  Obi ", "0803 123 4567")).toEqual({
    sought: { name: "Ada Obi", phone: "+2348031234567" },
  });
  for (const [name, phone] of [
    ["", ""],
    ["A", ""],
    ["...", ""],
    ["Ada", "12"],
    ["removed customer", ""],
  ] as const)
    expect(readSought(name, phone), name).toHaveProperty("problem");
});

test("the app itself still can't change the history, and can't put words back in", async () => {
  for (const change of [
    "UPDATE order_version SET customer = 'Someone else'",
    "UPDATE evidence SET payer = 'Someone else'",
    "UPDATE evidence SET amount_minor = 1",
    "UPDATE notice SET body = 'x'",
    "UPDATE order_message SET body = 'x'",
    "DELETE FROM order_nameless",
  ])
    await expect(db.pool.query(change), change).rejects.toThrow(/permission denied/);
  await expect(
    db.pool.query(
      "UPDATE ai_reading SET answer = '{}', problem = NULL WHERE finished_at IS NOT NULL",
    ),
  ).rejects.toThrow(/finished once/);
});

test("the copy to download opens as one sheet, with the files beside it", async () => {
  const { sought, pieces } = await look("Funke Ade");
  const kept = await copyOfCustomer(db.pool, pieces, sought);
  if (kept === "large") throw new Error("large");
  const rows = readWorkbook(sheetOf(kept));
  expect(rows[0]?.slice(0, 5)).toEqual(["What", "Date", "Order", "Name", "Phone"]);
  const kinds = new Set(rows.slice(1).map(([what]) => what));
  expect(kinds).toContain("Order");
  expect(kinds).toContain("On a customer list");
  // Only the message that her order came from has no name in it.
  const nameless = rows.slice(1).filter((row) => !row.some((cell) => /funke ade/i.test(cell)));
  expect(nameless.map(([what]) => what)).toEqual(["Message"]);

  const alone = copyFile({ ...kept, files: [] });
  expect(alone.name).toBe("customer.xlsx");
  const files: typeof kept.files = [
    { kind: "application/pdf", body: Buffer.from("%PDF-made-up") },
    { kind: "original", body: Buffer.from('{"made":"up"}') },
  ];
  const both = copyFile({ ...kept, files });
  expect(both.name).toBe("customer.zip");
  for (const name of ["customer.xlsx", "files/1-sent.pdf", "files/2-as-it-came.json"])
    expect(both.body.includes(name), name).toBe(true);
});

test("the ticks decide: an original that was not chosen, and no chosen money came from, stays", async () => {
  const { sought, pieces } = await look("Halima Sani");
  const raw = pieces.filter(({ kind }) => kind === "original");
  expect(raw.length).toBeGreaterThan(0);
  expect(raw.every(({ sure }) => sure)).toBe(true);
  const line = pieces.filter(({ kind }) => kind === "line");
  expect(line.length).toBeGreaterThan(0);
  expect(await erase(line, sought)).toMatchObject({ originals: 0, lines: line.length });
  expect((await look("Halima Sani")).pieces.map(({ id }) => id)).toEqual(
    expect.arrayContaining(raw.map(({ id }) => id)),
  );
  // One word can be many people, so nothing is chosen for the owner.
  expect((await look("Halima")).pieces.some(({ sure }) => sure)).toBe(false);
});
