import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { CallRefused, guardedClient } from "../src/connections/client.ts";
import type { Call } from "../src/connections/contract.ts";
import { keepMessage, keepOrderFile, sayMessage } from "../src/db/messages.ts";
import { aiInUse, readingOf, setAi, spentNano, turnOffAi } from "../src/db/readings.ts";
import { COMPANIES, checkKey, MODELS, type Model, modelOf, mostCost } from "../src/reader/ask.ts";
import type { Picture } from "../src/reader/company.ts";
import { readMessage } from "../src/reader/read.ts";
import { migratedDatabase } from "./database.ts";
import { PHOTO, PURCHASE_ORDER, SCAN } from "./made-files.ts";
import { answering, COUNTS, KEYS, REPLIES, wrongKey } from "./replies.ts";
import { ME } from "./shop.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db.drop());
const master = () => "a-made-up-master-key-that-is-long-enough";
const KEY = KEYS.anthropic as string;
const OPUS = modelOf("claude-opus-5-6") as Model;
const WORDS = "2 bags rice. Call 0803 123 4567";

const ANSWER = {
  lines: [{ words: "2 bags rice", product: "rice", quantity: "2", unit: "bags", unsure: false }],
  more: false,
};
const usage = { input_tokens: 1000, output_tokens: 200 };
const COST = 1000n * OPUS.input + 200n * OPUS.output;
/** Shaped like the provider's published answer. Saved by hand, so it proves nothing about a model. */
const reply = (more: object = {}) => ({
  ...{ type: "message", stop_reason: "end_turn", usage },
  content: [
    { type: "thinking", thinking: "", signature: "x" },
    { type: "text", text: JSON.stringify(ANSWER) },
  ],
  ...more,
});
let sent: Parameters<Call>[] = [];
beforeEach(() => {
  sent = [];
});
const says = (body: unknown, status = 200): Call => answering(sent, body, status);
const on = (limitCents = 1_000_000, { id, company }: Model = OPUS) =>
  setAi(
    db.pool,
    master,
    { company: company.id, model: id, limitCents, key: KEYS[company.id] as string },
    ME,
  );
async function message(body = WORDS) {
  const id = randomUUID();
  await keepMessage(db.pool, id, body, ME);
  return id;
}
const ask = (id: string, call: Call) =>
  readMessage({ pool: db.pool, master, client: () => call }, id, ME);

test("R12: off by default, and then nothing is sent", async () => {
  expect(await aiInUse(db.pool)).toBeUndefined();
  expect(await ask(await message(), says(reply()))).toBe("off");
  expect(sent).toEqual([]);
});

test("one reading sends only the words, and changes nothing but its own record", async () => {
  await on();
  const id = await message();
  const count = async () =>
    (
      await db.pool.query(
        `SELECT (SELECT count(*) FROM customer_order) AS orders, (SELECT count(*) FROM order_approval) AS approvals,
                (SELECT count(*) FROM list_line) AS lines, (SELECT count(*) FROM payment) AS payments`,
      )
    ).rows[0];
  const before = await count();
  expect(await ask(id, says(reply()))).toBe("read");
  expect(await count()).toEqual(before);
  expect(sent).toHaveLength(1);
  const [name, given] = sent[0] ?? [];
  expect(name).toBe("ask");
  expect(given?.headers).toEqual({
    authorization: `Bearer ${KEY}`,
    "anthropic-version": "2026-10-21",
  });
  const body = given?.body as { messages: unknown; tools?: unknown };
  expect(body.messages).toEqual([{ role: "user", content: "2 bags rice. Call [number hidden]" }]);
  expect(body.tools).toBeUndefined();
  expect((await readingOf(db.pool, id))?.answer).toEqual(ANSWER);
  // It is not read, or paid for, a second time.
  expect(await ask(id, says(reply()))).toBe("reading");
  expect(sent).toHaveLength(1);
});

test("a message that is an order, was put aside or is not there is not sent", async () => {
  await on();
  const aside = await message();
  await sayMessage(db.pool, aside, false, ME);
  expect(await ask(aside, says(reply()))).toBe("gone");
  expect(await ask(randomUUID(), says(reply()))).toBe("gone");
  expect(sent).toEqual([]);
});

/** Every way it can go wrong: what we say, and what we count as spent. Undefined: the most it could be. */
const text = (value: string) => ({ content: [{ type: "text", text: value }] });
const FAILURES: [string, Call, string, bigint | undefined][] = [
  ["a wrong key", says({}, 401), "key", 0n],
  ["a key without the right", says({}, 403), "key", 0n],
  ["no money left", says({}, 402), "money", 0n],
  ["a model that is gone", says({}, 404), "refused", 0n],
  ["too many requests", says({}, 429), "busy", 0n],
  ["a broken server", says({}, 500), "busy", undefined],
  ["an overloaded server", says({}, 529), "busy", undefined],
  ["a page instead of an answer", says("<html>"), "strange", undefined],
  ["an empty answer", says("null"), "strange", undefined],
  ["a refusal", says(reply({ stop_reason: "refusal" })), "declined", COST],
  ["an answer cut short", says(reply({ stop_reason: "max_tokens" })), "cut_short", COST],
  [
    "an answer that broke the format",
    says(reply({ stop_reason: "schema_enforcement_failed" })),
    "strange",
    COST,
  ],
  ["no words", says(reply({ content: [] })), "strange", COST],
  ["broken JSON", says(reply(text('{"lines":['))), "strange", COST],
  ["another shape", says(reply(text('{"lines":[],"more":false,"paid":true}'))), "strange", COST],
  [
    "a strange count",
    says(reply({ usage: { input_tokens: -5, output_tokens: "x" } })),
    "read",
    undefined,
  ],
  [
    "no answer in time",
    async () => {
      throw new CallRefused("too_slow");
    },
    "too_slow",
    undefined,
  ],
  [
    "no way to reach it",
    async () => {
      throw new CallRefused("unreachable");
    },
    "unreachable",
    undefined,
  ],
];
test.each(FAILURES)(
  "Q6: %s is said plainly, and the cost is counted",
  async (_, call, said, cost) => {
    await on();
    const id = await message();
    const before = await spentNano(db.pool);
    expect(await ask(id, call)).toBe(said);
    const most = mostCost(OPUS, "2 bags rice. Call [number hidden]");
    expect((await spentNano(db.pool)) - before).toBe(cost ?? most);
    if (said === "read") return;
    expect((await readingOf(db.pool, id))?.answer).toBeNull();
    // Typing goes on, and it can be asked again.
    expect(await ask(id, says(reply()))).toBe("read");
  },
);

test("R12: many at once can't pass the monthly limit", async () => {
  const most = mostCost(OPUS, "2 bags rice. Call [number hidden]");
  const spent = await spentNano(db.pool);
  // Room for two and a half.
  const cents = Number((spent + (most * 5n) / 2n) / 10_000_000n);
  await on(cents);
  const ids = await Promise.all(Array.from({ length: 6 }, () => message()));
  const slow: Call = async (...given) => {
    await new Promise((done) => setTimeout(done, 100));
    return says(reply({ usage: undefined }))(...given);
  };
  const answers = await Promise.all(ids.map((id) => ask(id, slow)));
  expect(answers.filter((a) => a === "read")).toHaveLength(2);
  expect(answers.filter((a) => a === "limit")).toHaveLength(4);
  expect(sent).toHaveLength(2);
  expect(await spentNano(db.pool)).toBeLessThanOrEqual(BigInt(cents) * 10_000_000n);
});

test("two people asking at once send one message once", async () => {
  await on();
  const id = await message();
  const answers = await Promise.all([ask(id, says(reply())), ask(id, says(reply()))]);
  expect(answers.sort()).toEqual(["read", "reading"]);
  expect(sent).toHaveLength(1);
});

test("the key is sealed, kept through a change, and erased when AI is turned off", async () => {
  await on(500);
  const { rows } = await db.pool.query("SELECT sealed FROM ai_setting WHERE ended_at IS NULL");
  expect(rows[0].sealed.toString("latin1")).not.toContain(KEY);
  const [company, sonnet] = ["anthropic", "claude-sonnet-5-6"];
  expect(await setAi(db.pool, master, { company, model: sonnet, limitCents: 900 }, ME)).toBe(true);
  expect(await aiInUse(db.pool)).toMatchObject({ model: sonnet, limitCents: 900 });
  await ask(await message(), says(reply()));
  expect(sent[0]?.[1]?.headers?.authorization).toBe(`Bearer ${KEY}`);
  await turnOffAi(db.pool, ME);
  await turnOffAi(db.pool, ME);
  expect(await aiInUse(db.pool)).toBeUndefined();
  const left = await db.pool.query("SELECT 1 FROM ai_setting WHERE sealed IS NOT NULL");
  expect(left.rowCount).toBe(0);
  expect(await setAi(db.pool, master, { company, model: OPUS.id, limitCents: 100 }, ME)).toBe(
    false,
  );
});

test("a changed master key is said as a key problem, and nothing is sent", async () => {
  await on();
  const desk = { pool: db.pool, master: () => "another-master-key-that-is-long-enough" };
  const id = await message();
  expect(await readMessage({ ...desk, client: () => says(reply()) }, id, ME)).toBe("key");
  expect(sent).toEqual([]);
});

test("the app can't rewrite what a model said, or raise a limit in place", async () => {
  await on();
  const id = await message();
  await ask(id, says(reply()));
  const no = (sql: string) => expect(db.pool.query(sql)).rejects.toThrow();
  await no("UPDATE ai_reading SET answer = '{}'");
  await no("UPDATE ai_setting SET limit_cents = 1000000");
  await no("UPDATE ai_setting SET ended_at = NULL");
  await no("DELETE FROM ai_reading");
});

test("the owner has a real choice, and none is favoured or picked for them", () => {
  expect(COMPANIES.map(({ id }) => id)).toEqual(["openai", "google", "deepseek", "anthropic"]);
  for (const { models } of COMPANIES) expect(models.length).toBeGreaterThan(1);
  expect(new Set(MODELS.map(({ id }) => id)).size).toBe(MODELS.length);
});

const each = COMPANIES.map((company) => [company.id, company] as const);
describe.each(each)("%s", (id, company) => {
  const model = MODELS.find((one) => one.company === company) as Model;
  const key = KEYS[id] as string;
  const form = REPLIES[id] as (typeof REPLIES)[string];
  const good = form(JSON.stringify(ANSWER));
  const cost = BigInt(COUNTS.input) * model.input + BigInt(COUNTS.output) * model.output;

  test("may only ask and check a key, at one fixed address", () => {
    expect(() => guardedClient(company.operations)).not.toThrow();
    expect(company.operations.map(({ name, method }) => [name, method])).toEqual([
      ["ask", "POST"],
      ["check-key", "GET"],
    ]);
    expect(new Set(company.operations.map(({ url }) => new URL(url).host)).size).toBe(1);
    // A header that is not listed would be refused, and only a person with a real key would see it.
    for (const { headers = [] } of company.operations)
      expect(["authorization", ...headers]).toEqual(
        expect.arrayContaining(Object.keys(company.headers(key))),
      );
  });

  test("gets only the words, without numbers, and nothing to keep or to use", async () => {
    await on(1_000_000, model);
    const message_ = await message();
    expect(await ask(message_, says(good))).toBe("read");
    expect((await readingOf(db.pool, message_))?.answer).toEqual(ANSWER);
    const body = sent[0]?.[1]?.body as Record<string, unknown>;
    const whole = JSON.stringify(body);
    expect(whole).toContain("2 bags rice. Call [number hidden]");
    expect(whole).not.toMatch(/0803|Obi|₦/);
    expect(whole).not.toContain(key);
    expect(body.model).toBe(model.id);
    for (const power of ["tools", "background", "previous_response_id", "previous_interaction_id"])
      expect(body).not.toHaveProperty(power);
    // These two keep every request for weeks unless they are told not to.
    if (id === "openai" || id === "google") expect(body.store).toBe(false);
  });

  test("Q6: what went wrong is said plainly, and the cost is counted", async () => {
    await on(1_000_000, model);
    const most = mostCost(model, "2 bags rice. Call [number hidden]");
    const said = JSON.stringify(ANSWER);
    const cases: [string, Call, string, bigint][] = [
      ["read", says(good), "read", cost],
      ["wrong key", says(...(wrongKey(id).toReversed() as [unknown, number])), "key", 0n],
      ["cut short", says(form(said, "cut")), "cut_short", cost],
      ["another shape", says(form('{"lines":[],"more":false,"paid":true}')), "strange", cost],
      ["broken JSON", says(form('{"lines":[')), "strange", cost],
      ["only spaces", says(form("   ")), "strange", cost],
      ["nothing in it", says({}), "strange", most],
      ["no count", says({ ...good, usage: undefined }), "read", most],
      ["too many", says({}, 429), "busy", 0n],
      ["a broken server", says("<html>", 503), "busy", most],
    ];
    if (id !== "google") cases.push(["declined", says(form(said, "declined")), "declined", cost]);
    for (const [name, call, expected, spent] of cases) {
      const before = await spentNano(db.pool);
      expect([name, await ask(await message(), call)]).toEqual([name, expected]);
      expect([name, (await spentNano(db.pool)) - before]).toEqual([name, spent]);
    }
  });

  test("a key is checked without paying, and only a clear no stops it", async () => {
    expect(await checkKey(says({ data: [] }), company, key)).toBeUndefined();
    expect(sent[0]?.[0]).toBe("check-key");
    const [status, body] = wrongKey(id);
    expect(await checkKey(says(body, status), company, key)).toBe("key");
    expect(await checkKey(says({}, 503), company, key)).toBe("busy");
  });

  test("knows its own key from every other company's", () => {
    for (const [whose, one] of Object.entries(KEYS))
      expect([whose, company.key.shape.test(one)]).toEqual([whose, whose === id]);
    for (const admin of [`sk-ant-admin01-${"x".repeat(50)}`, `sk-admin-${"x".repeat(50)}`])
      expect(company.key.shape.test(admin)).toBe(false);
  });
});

/** How each company says that it wants a file: the part of the request that holds it, by its own documents. */
const code = (body: Buffer) => body.toString("base64");
const FILES: Record<string, { photo: object; scan?: object; at: (body: never) => unknown[] }> = {
  // https://developers.openai.com/api/docs/guides/images-vision and /file-inputs
  openai: {
    photo: {
      ...{ type: "input_image", detail: "auto" },
      image_url: `data:image/jpeg;base64,${code(PHOTO)}`,
    },
    scan: {
      ...{ type: "input_file", filename: "order.pdf" },
      file_data: `data:application/pdf;base64,${code(SCAN)}`,
    },
    at: (body: { input: [{ content: unknown[] }] }) => body.input[0].content,
  },
  // https://ai.google.dev/gemini-api/docs/image-understanding and /document-processing
  google: {
    photo: { type: "image", data: code(PHOTO), mime_type: "image/jpeg", resolution: "high" },
    scan: { type: "document", data: code(SCAN), mime_type: "application/pdf", resolution: "high" },
    at: (body: { input: unknown[] }) => body.input,
  },
  // https://api-docs.deepseek.com/guides/vision
  deepseek: {
    photo: {
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${code(PHOTO)}` },
    },
    at: (body: { messages: { content: unknown[] }[] }) => body.messages.at(-1)?.content ?? [],
  },
  // https://platform.claude.com/docs/en/build-with-claude/vision and /pdf-support
  anthropic: {
    photo: {
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: code(PHOTO) },
    },
    scan: {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: code(SCAN) },
    },
    at: (body: { messages: [{ content: unknown[] }] }) => body.messages[0].content,
  },
};
const sentFile = async (kind: Picture["kind"], body: Buffer, words = "", bare = 1) =>
  (await keepOrderFile(db.pool, { kind, body, words, pages: 1, bare }, ME)) as string;

describe.each(MODELS)("$id and a file", (model) => {
  const { company } = model;
  const form = FILES[company.id] as (typeof FILES)[string];
  const seen = { ...ANSWER, text: "2 bags rice" };
  const good = REPLIES[company.id]?.(JSON.stringify(seen)) as object;

  test("is sent whole, only when the company says that it can read it", async () => {
    await on(1_000_000, model);
    const cases = [
      ["image/jpeg", PHOTO, form.photo],
      ["application/pdf", SCAN, form.scan],
    ] as const;
    for (const [kind, file, part] of cases) {
      sent = [];
      const id = await sentFile(kind, file);
      const can = part && !model.wordsOnly;
      const no = model.wordsOnly ? "no_pictures" : "no_scans";
      expect(await ask(id, says(good))).toBe(can ? "read" : no);
      expect(sent).toHaveLength(can ? 1 : 0);
      if (!can) continue;
      const body = sent[0]?.[1]?.body as never;
      expect(form.at(body)[0]).toEqual(part);
      expect(form.at(body)).toHaveLength(2);
      expect((await readingOf(db.pool, id))?.answer).toEqual(seen);
      // An answer without the words it saw can't be looked at, so it is not used.
      const without = REPLIES[company.id]?.(JSON.stringify(ANSWER)) as object;
      expect(await ask(await sentFile(kind, file), says(without))).toBe("strange");
    }
  });

  test("costs no more than what is set aside, whatever its size in bytes", () => {
    const { tokens } = company.picture;
    const picture = (pages: number, size = 10) => ({
      ...{ kind: "image/jpeg" as const, body: Buffer.alloc(size), pages },
    });
    expect(mostCost(model, picture(1, 5_000_000))).toBe(mostCost(model, picture(1)));
    expect(mostCost(model, picture(3)) - mostCost(model, picture(1))).toBe(
      2n * BigInt(tokens) * model.input,
    );
  });
});

test("a PDF with words sends only its words, with the numbers hidden", async () => {
  await on();
  const id = await sentFile("application/pdf", PURCHASE_ORDER, WORDS, 0);
  expect(await ask(id, says(reply()))).toBe("read");
  const body = sent[0]?.[1]?.body as { messages: unknown };
  expect(body.messages).toEqual([{ role: "user", content: "2 bags rice. Call [number hidden]" }]);
});

test("the errors that only one company words in its own way", async () => {
  const cases: [string, unknown, number, string][] = [
    ["openai", { error: { code: "credit_balance_exhausted" } }, 429, "money"],
    ["openai", { error: { code: "project_spend_limit_exceeded" } }, 429, "money"],
    ["openai", { error: { type: "insufficient_quota" } }, 429, "money"],
    ["openai", { error: { code: "slow_down" } }, 429, "busy"],
    ["google", { error: { code: "safety" } }, 400, "declined"],
    ["google", { error: { code: "invalid_request" } }, 400, "refused"],
    ["deepseek", { error: {} }, 402, "money"],
  ];
  for (const [id, body, status, said] of cases) {
    await on(
      1_000_000,
      MODELS.find(({ company }) => company.id === id),
    );
    expect([id, body, await ask(await message(), says(body, status))]).toEqual([id, body, said]);
  }
  const openai = COMPANIES[0] as (typeof COMPANIES)[number];
  // A key that may only ask can't list models. It is the better key, so it must not be refused.
  expect(await checkKey(says({}, 403), openai, "k")).toBeUndefined();
});

test("one company's key is never kept for, or sent to, another", async () => {
  await on();
  const other = { company: "openai", model: "gpt-6-luna", limitCents: 900 };
  expect(await setAi(db.pool, master, other, ME)).toBe(false);
  expect(await aiInUse(db.pool)).toMatchObject({ company: "anthropic", model: OPUS.id });
  expect(await setAi(db.pool, master, { ...other, key: KEYS.openai as string }, ME)).toBe(true);
  expect(await aiInUse(db.pool)).toMatchObject(other);
  await ask(await message(), says(REPLIES.openai?.(JSON.stringify(ANSWER))));
  expect(sent[0]?.[1]?.headers).toEqual({ authorization: `Bearer ${KEYS.openai}` });
  const left = await db.pool.query("SELECT company FROM ai_setting WHERE sealed IS NOT NULL");
  expect(left.rows).toEqual([{ company: "openai" }]);
});
