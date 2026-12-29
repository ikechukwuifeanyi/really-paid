import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import chat from "../connectors/whatsapp-business/connector.ts";
import samples from "../connectors/whatsapp-business/samples.ts";
import type { Connector } from "../src/connections/contract.ts";
import { faults } from "../src/connections/samples.ts";
import { type Kept, mayBeOrder, type Said, saidProblem, together } from "../src/core/chats.ts";
import type { ListLine } from "../src/core/lists.ts";
import { listTalk, sortChats, talkIsOrder } from "../src/db/chats.ts";
import { addConnection } from "../src/db/connections.ts";
import { listMessages, openMessage } from "../src/db/messages.ts";
import { codeHash, greet, readNotice, receive, sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { desk, message } from "./fake.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const PRODUCTS = ["Rice 50 kg", "Garri", "Beans"].map((name) => ({ name })) as ListLine[];

describe("what may be an order", () => {
  test.each([
    "2 bags of rice",
    "abeg send me garri",
    "Good morning\ntwo cartons indomie",
    "I want to order something",
    "garri",
    "5kg semo to Yaba",
    "a bag of cement please",
  ])("%s", (words) => expect(mayBeOrder(words, PRODUCTS)).toBe(true));
  test.each([
    "Good morning",
    "How much is garri?",
    "I have paid for my order",
    "Where is my order",
    "thanks, God bless",
    "👍",
    "[sent a voice note]",
    "Call me on 0803 000 0000",
  ])("not: %s", (words) => expect(mayBeOrder(words, PRODUCTS)).toBe(false));
  test("without a price list, a counted thing is enough", () => {
    expect(mayBeOrder("3 bags beans", [])).toBe(true);
    expect(mayBeOrder("beans", [])).toBe(false);
  });
});

const kept = (customer: string, received: number, words = "x"): Kept => ({
  ...{ customer, received, words, sure: false },
});
test("a customer is left to finish, but never for ever", () => {
  const now = 100 * MINUTE;
  const lines = [
    ...[kept("ada", now - 5 * MINUTE), kept("ada", now - 1 * MINUTE)],
    ...[kept("obi", now - 4 * MINUTE), kept("obi", now - 2 * MINUTE)],
    ...[kept("eze", now - 11 * MINUTE), kept("eze", now)],
  ];
  const found = together(lines, now).map((said) => [said[0]?.customer, said.length]);
  expect(found).toEqual([
    ["obi", 2],
    ["eze", 2],
  ]);
});
test("a very long talk is cut between messages, and nothing is lost", () => {
  const lines = Array.from({ length: 9 }, (_, i) => kept("ada", 0, String(i).repeat(4900)));
  const parts = together(lines, DAY);
  expect(parts.flat()).toEqual(lines);
  for (const part of parts)
    expect(part.map(({ words }) => words).join("\n").length).toBeLessThan(10_000);
});

const said: Said = { record: "1", customer: "ada", at: Date.now(), words: "hello" };
test.each<Partial<Said>>([
  ...[{ record: "" }, { customer: "" }, { customer: "x".repeat(201) }, { at: Number.NaN }],
  ...[{ at: 0 }, { at: Date.now() + 2 * DAY }, { words: " " }, { words: "a\0b" }],
  ...[{ words: "x".repeat(5001) }, { name: "a\nb" }, { phone: "1".repeat(41) }],
])("an impossible message is refused: %j", (part) => {
  expect(saidProblem(said)).toBeUndefined();
  expect(saidProblem({ ...said, ...part })).toBeTypeOf("string");
});

const change = (how: (one: Said) => Partial<Said>): Partial<Connector> => ({
  translate: (raw, saved, arrived) => {
    const read = chat.translate(raw, saved, arrived);
    return { ...read, chats: (read.chats ?? []).map((one) => ({ ...one, ...how(one) })) };
  },
});
test.each<[string, string, Partial<Connector>]>([
  ["changes the words", "misreads the chat", change(() => ({ words: "x" }))],
  ["an impossible time", "impossible chat", change(() => ({ at: 0 }))],
  ["does not say that it brings chats", "doesn't say so", { brings: undefined as never }],
  ["accepts every signature", "edited", { verify: () => true }],
  [
    "hears something in a broken message",
    "out of a broken message",
    { translate: () => ({ reports: [], chats: [said], problems: [] }) },
  ],
])("a chat connection with this fault is caught: %s", async (_, expected, broken) => {
  expect((await faults({ ...chat, ...broken }, samples)).join("\n")).toContain(expected);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db?.drop());

async function connected() {
  const code = randomBytes(12).toString("hex");
  const id = await addConnection(
    db.pool,
    { connector: chat.name, label: "Shop line", needsFormat: false, codeHash: codeHash(code) },
    "test",
  );
  const ours = desk(db.pool, {
    connectors: new Map([[chat.name, chat]]),
    secrets: async () => samples.secrets,
  });
  return { id, code, ours };
}
let count = 0;
type Wrote = [who: string, words: string];
const write = (wrote: Wrote[], ids = wrote.map(() => `wamid.${++count}`)) =>
  JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              contacts: wrote.map(([wa_id]) => ({ wa_id, profile: { name: `N${wa_id}` } })),
              messages: wrote.map(([from, body], i) => ({
                ...{ from, id: ids[i], type: "text", text: { body } },
                timestamp: String(Math.floor(Date.now() / 1000) + i),
              })),
            },
          },
        ],
      },
    ],
  });
const send = ({ ours, code }: Awaited<ReturnType<typeof connected>>, body: string) =>
  receive(ours, code, message(body, samples.sign?.(body, samples.secrets, 0)));
const from = async (id: string) =>
  (
    await db.pool.query<{ id: string; body: string; sender: string }>(
      "SELECT id, body, sender FROM order_message WHERE saved_by = $1 ORDER BY saved_at, body",
      [`connection:${id}`],
    )
  ).rows;
const stored = async (id: string) =>
  JSON.stringify([
    (await db.pool.query("SELECT * FROM chat_line WHERE connection_id = $1", [id])).rows,
    (
      await db.pool.query(
        "SELECT convert_from(body, 'UTF8') FROM notice WHERE connection_id = $1",
        [id],
      )
    ).rows,
    (
      await db.pool.query(
        "SELECT problems FROM notice_read r JOIN notice n ON n.id = r.notice_id WHERE connection_id = $1",
        [id],
      )
    ).rows,
  ]);

test("several short messages make one that waits, and talk is erased after a day", async () => {
  const line = await connected();
  const [ada, obi] = ["2348030000001", "2348030000002"];
  const body = write([
    [ada, "Good morning"],
    [obi, "Is the shop open today?"],
    [ada, "2 bags of rice"],
    [ada, "to Yaba"],
  ]);
  expect((await send(line, body)).status).toBe(200);
  await sweep(line.ours);
  await sortChats(db.pool, Date.now() + MINUTE);
  expect(await from(line.id)).toEqual([]); // they may still be writing

  // Two copies of the program at once, as during an update.
  const later = Date.now() + 3 * MINUTE;
  await Promise.all([sortChats(db.pool, later), sortChats(db.pool, later)]);
  const made = await from(line.id);
  expect(made).toMatchObject([
    { body: "Good morning\n2 bags of rice\nto Yaba", sender: `N${ada}, +${ada}` },
  ]);
  expect((await listMessages(db.pool, 100)).shown.map(({ id }) => id)).toContain(made[0]?.id);
  expect(await openMessage(db.pool, made[0]?.id as string)).toMatchObject({
    ...{ pasted: false, by: "Shop line", sender: `N${ada}, +${ada}` },
  });
  expect(await stored(line.id)).not.toContain(ada);

  // The same again, alone and among others: nothing is doubled.
  expect((await send(line, body)).status).toBe(200);
  await sortChats(db.pool, later);
  expect(await from(line.id)).toHaveLength(1);

  expect(await listTalk(db.pool, line.id)).toMatchObject([{ words: "Is the shop open today?" }]);
  await sortChats(db.pool, later + DAY - MINUTE);
  expect(await listTalk(db.pool, line.id)).toHaveLength(1);
  await sortChats(db.pool, later + DAY + MINUTE);
  expect(await listTalk(db.pool, line.id)).toEqual([]);
  const left = await stored(line.id);
  for (const word of [ada, obi, "shop open", "rice"]) expect(left).not.toContain(word);
  // The fingerprints stay as long as the provider may repeat itself, and then go too.
  expect((await send(line, body)).status).toBe(200);
  await sortChats(db.pool, later + 2 * DAY);
  expect(await from(line.id)).toHaveLength(1);
  await sortChats(db.pool, later + 10 * DAY);
  const { rows } = await db.pool.query("SELECT 1 FROM chat_line WHERE connection_id = $1", [
    line.id,
  ]);
  expect(rows).toEqual([]);
});

test("a person can say that talk is an order, once", async () => {
  const line = await connected();
  await send(line, write([["2348030000003", "The usual for tomorrow"]]));
  await sortChats(db.pool, Date.now() + 3 * MINUTE);
  const [talk] = await listTalk(db.pool, line.id);
  const id = talk?.id as string;
  const other = await connected();
  expect(await talkIsOrder(db.pool, other.id, id, "person:x")).toBeUndefined();
  const both = await Promise.all([1, 2].map(() => talkIsOrder(db.pool, line.id, id, "person:x")));
  expect(both.filter(Boolean)).toHaveLength(1);
  expect(await from(line.id)).toMatchObject([{ body: "The usual for tomorrow" }]);
  expect(await listTalk(db.pool, line.id)).toEqual([]);
});

test("a cart is an order, whatever its words are", async () => {
  const line = await connected();
  await send(line, samples.messages.find(({ what }) => what === "a cart")?.body as string);
  await sortChats(db.pool, Date.now() + 3 * MINUTE);
  expect(await from(line.id)).toMatchObject([{ body: "2 × RICE50\nBefore noon" }]);
});

test("what is not for us is not kept, and a forged message changes nothing", async () => {
  const line = await connected();
  const read = samples.messages.at(-1)?.body as string;
  expect((await send(line, read)).status).toBe(200);
  const forged = await receive(line.ours, line.code, message(write([["1234567", "2 bags rice"]])));
  expect(forged.status).toBe(401);
  expect(JSON.parse(await stored(line.id))).toEqual([[], [], []]);
});

test("a message that can't be read is reported, without its words", async () => {
  const line = await connected();
  const body = JSON.stringify({ secret: "Ada 08030000000" });
  expect((await send(line, body)).status).toBe(200);
  await sweep({ ...line.ours });
  const left = await stored(line.id);
  expect(left).toContain("not a message from WhatsApp");
  expect(left).not.toContain("0803");
  const { rows } = await db.pool.query("SELECT id FROM notice WHERE connection_id = $1", [line.id]);
  expect(await readNotice(line.ours, rows[0]?.id)).toBe(false); // read once
});

test("a large message is taken, and too many are put off without losing any", async () => {
  const line = await connected();
  const large = write(Array.from({ length: 300 }, (_, i) => [`23480${i}`, "a".repeat(4800)]));
  expect(large.length).toBeGreaterThan(1024 * 1024);
  expect((await send(line, large)).status).toBe(200);
  const next = write([["2348030000009", "2 bags rice"]]);
  expect((await send(line, next)).status).toBe(429);
  expect((await send(line, "x".repeat(3 * 1024 * 1024 + 1))).status).toBe(413);
});

test("the address says hello to the provider, and to nobody else", async () => {
  const { ours, code } = await connected();
  const ask = async (address: string, query: string) => {
    const answer = await greet(ours, address, `https://shop.example/in/x?${query}`);
    return [answer.status, await answer.text()];
  };
  const good = "hub.mode=subscribe&hub.verify_token=any&hub.challenge=";
  expect(await ask(code, `${good}1158201444`)).toEqual([200, "1158201444"]);
  for (const [address, query] of [
    ["another", `${good}1158201444`],
    [code, `${good}<script>`],
    [code, "hub.challenge=1"],
    [code, ""],
  ] as const)
    expect((await ask(address, query))[0]).toBe(404);
});
