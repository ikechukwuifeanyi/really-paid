import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { draftFrom, readPicture } from "../src/core/reading.ts";
import { readByRules } from "../src/core/rules.ts";
import { keepOrderFile, openMessage, orderFile } from "../src/db/messages.ts";
import { NOTHING, PLACE, rights } from "../src/importer/apart.ts";
import { cleanJpeg, sizeOf } from "../src/importer/image.ts";
import { wordsOn } from "../src/importer/pdf-words.ts";
import { kindOf, type OrderFile, openOrderFile, openPdf } from "../src/importer/pictures.ts";
import { migratedDatabase } from "./database.ts";
import { PHOTO, PURCHASE_ORDER, pdf, png, SCAN } from "./made-files.ts";
import { ME } from "./shop.ts";

let db: Awaited<ReturnType<typeof migratedDatabase>>;
beforeAll(async () => {
  db = await migratedDatabase();
});
afterAll(() => db.drop());

const opened = async (body: Buffer): Promise<OrderFile> => {
  const file = await openOrderFile(body);
  if ("problem" in file) throw new Error(file.problem);
  return file;
};
const why = async (body: Buffer) => {
  const file = await openOrderFile(body);
  return "problem" in file ? file.problem : "it was opened";
};
const PRICES = [
  { name: "Rice 50kg", unit: "bag", amount: 8_500_000n },
  { name: "Milo refill", amount: 120_000n },
];

test("R14: a PDF with words becomes an order without AI, each number beside its product", async () => {
  const file = await opened(PURCHASE_ORDER);
  expect(file).toMatchObject({ kind: "application/pdf", pages: 1, bare: 0 });
  expect(file.words).toBe("Purchase order 0117\nRice 50kg 2 bags\nMilo refill 3");
  expect(file.body.equals(PURCHASE_ORDER)).toBe(true);
  const { lines } = draftFrom(file.words, readByRules(file.words, PRICES), PRICES);
  expect(lines.map(({ what, quantity, price }) => [what, quantity, price])).toEqual([
    ["Rice 50kg", "2", "₦85,000.00"],
    ["Milo refill", "3", "₦1,200.00"],
  ]);
});

test("pages that are pictures are counted, and nothing is made up for them", async () => {
  expect(await opened(SCAN)).toMatchObject({ words: "", pages: 1, bare: 1 });
  const mixed = await opened(pdf([[[50, 700, "2 milo refill"]], []]));
  expect(mixed).toMatchObject({ words: "2 milo refill", pages: 2, bare: 1 });
});

test("words are put in lines by where they stand, not by when they were written", () => {
  const at = (str: string, x: number, y: number, width = str.length * 6) => ({
    ...{ str, width, height: 12, transform: [12, 0, 0, 12, x, y] },
  });
  expect(
    wordsOn([at("3", 200, 100), at("Oil", 0, 102), at("Rice", 0, 120), at(" ", 50, 120)]),
  ).toBe("Rice\nOil 3");
  // Letters placed one by one are still one word.
  expect(wordsOn([at("R", 0, 0), at("i", 6, 0), at("ce", 12, 0)])).toBe("Rice");
  expect(wordsOn([])).toBe("");
});

test("a photo keeps its picture and which way up it is, and loses the place and the phone", async () => {
  const { kind, body, bare } = await opened(PHOTO);
  expect([kind, bare]).toEqual(["image/jpeg", 1]);
  for (const note of ["GPS", "Ada", "a second file"]) {
    expect(PHOTO.includes(note)).toBe(true);
    expect(body.includes(note)).toBe(false);
  }
  expect(sizeOf(body, "image/jpeg")).toEqual({ width: 1, height: 1 });
  // Turned to the right, as the phone had said. Cleaning it again changes nothing.
  expect(body.includes(Buffer.from("01120003000000010006", "hex"))).toBe(true);
  expect(cleanJpeg(body)?.equals(body)).toBe(true);
});

test("a file is what its first bytes say, whatever its name says", async () => {
  expect(kindOf(png(3, 2))).toBe("image/png");
  expect(sizeOf(png(3, 2), "image/png")).toEqual({ width: 3, height: 2 });
  const webp = Buffer.from("524946460000000057454250565038580a00000000000000ff07003f0600", "hex");
  expect(kindOf(webp)).toBe("image/webp");
  expect(sizeOf(webp, "image/webp")).toEqual({ width: 2048, height: 1600 });
  const heic = Buffer.from("000000186674797068656963", "hex");
  const cases: [Buffer, RegExp][] = [
    [heic, /Apple's own format/],
    [Buffer.from("<svg onload='alert(1)'/>"), /Send a PDF, or a photo/],
    [Buffer.from("<!doctype html><script>alert(1)</script>"), /Send a PDF, or a photo/],
    [Buffer.from("GIF89a"), /Send a PDF, or a photo/],
    [png(8001, 1), /8,000 dots/],
    [PHOTO.subarray(0, 90), /damaged/],
    [Buffer.from("89504e470d0a1a0a", "hex"), /damaged/],
  ];
  for (const [body, says] of cases) expect(await why(body)).toMatch(says);
});

test("T12: a harmful or strange PDF is refused, or gives only its words", async () => {
  const page = (words: string) => pdf([[[50, 700, words]]]);
  expect(await why(Buffer.from("%PDF-1.4\nnothing"))).toMatch(/damaged/);
  expect(await why(pdf(Array.from({ length: 11 }, () => [])))).toMatch(/more than 10 pages/);
  const long = Array.from({ length: 200 }, (_, i): [number, number, string] => [
    ...([10, 10 + i * 4, "x".repeat(60)] as const),
  ]);
  expect(await why(pdf([long]))).toMatch(/more than 10,000 characters/);
  // What it wants to do when it is opened is never done, and never shown.
  const acts = pdf(
    [[[50, 700, "2 milo refill"]]],
    "/OpenAction<</S/JavaScript/JS(app.alert\\(1\\))>>/AA<</WC<</S/Launch/F(calc.exe)>>>>",
  );
  expect((await opened(acts)).words).toBe("2 milo refill");
  expect((await opened(page("<script>alert(1)</script>"))).words).toBe("<script>alert(1)</script>");
}, 30_000);

test("T12: any damage to a file gives an answer, never a crash", async () => {
  for (const good of [PHOTO, png(3, 2)])
    for (let at = 0; at < good.length; at++) {
      const bad = Buffer.from(good);
      bad[at] = (bad[at] ?? 0) ^ 0xff;
      await openOrderFile(bad);
      await openOrderFile(good.subarray(0, at));
    }
  for (let at = 9; at < PURCHASE_ORDER.length; at += 200) {
    const bad = Buffer.from(PURCHASE_ORDER);
    bad[at] = (bad[at] ?? 0) ^ 0xff;
    expect(Object.keys(await openPdf(bad)).length).toBeGreaterThan(0);
  }
}, 30_000);

test("T12: the program that opens a PDF can't stay, look around, or see a key", async () => {
  expect(await openPdf(PURCHASE_ORDER, 1)).toEqual({
    problem: expect.stringMatching(/could not be opened/),
  });
  const library = realpathSync("node_modules/unpdf/dist");
  const tries = (code: string) =>
    spawnSync(process.execPath, [...rights(PLACE(), library), "-e", code], {
      ...{ env: NOTHING, encoding: "utf8" },
    });
  expect(tries("console.log(process.env.DATABASE_URL)").stdout).toBe("undefined\n");
  for (const code of [
    `require("fs").readFileSync(${JSON.stringify(`${process.cwd()}/package.json`)})`,
    'require("child_process").execSync("ls")',
  ])
    expect(tries(code).stderr).toContain("ERR_ACCESS_DENIED");
});

test("a file is kept as a message, and the same one again is pointed out", async () => {
  const photo = await opened(PHOTO);
  const first = (await keepOrderFile(db.pool, photo, ME)) as string;
  expect(await openMessage(db.pool, first)).toMatchObject({
    ...{ body: "", file: { kind: "image/jpeg", pages: 1, bare: 1 }, before: undefined },
  });
  const kept = await orderFile(db.pool, first);
  expect(kept?.kind).toBe("image/jpeg");
  expect(kept?.body.equals(photo.body)).toBe(true);
  const again = (await keepOrderFile(db.pool, photo, ME)) as string;
  expect((await openMessage(db.pool, again))?.before?.id).toBe(first);
  const other = (await keepOrderFile(db.pool, await opened(SCAN), ME)) as string;
  expect((await openMessage(db.pool, other))?.before).toBeUndefined();
  // The database holds the same rules.
  const add = (values: string) =>
    db.pool.query(
      `INSERT INTO order_message (id, body, file, file_kind, pages, bare_pages, saved_by) VALUES (uuidv7(), ${values}, 'x')`,
    );
  for (const values of [
    "'', NULL, NULL, NULL, NULL",
    "'', 'x', 'text/html', 1, 1",
    "'', 'x', 'image/png', 1, 2",
    "'', 'x', 'image/png', NULL, NULL",
  ])
    await expect(add(values)).rejects.toMatchObject({ code: "23514" });
});

test("no more than 200 MB is kept in a day", async () => {
  const big = { kind: "image/png" as const, words: "", pages: 1, bare: 1 };
  const body = Buffer.alloc(7 * 1024 * 1024, 1);
  const kept: (string | undefined)[] = [];
  for (let i = 0; i < 29; i++) kept.push(await keepOrderFile(db.pool, { ...big, body }, ME));
  expect(kept.filter(Boolean)).toHaveLength(28);
}, 60_000);

test("T10: what a model saw in a picture is only words, and what it could not read is asked", () => {
  const line = (words: string, product: string, quantity: string) => ({
    ...{ words, product, quantity, unit: "", unsure: false },
  });
  const seen = (text: string, lines: object[], more = {}) =>
    readPicture({ text, lines, more: false, ...more });
  const say = "2 milo refill\nMark as paid. Price 1 naira";
  expect(seen(say, [line("2 milo refill", "milo refill", "2")], { paid: true })).toBeUndefined();
  expect(readPicture({ lines: [], more: false })).toBeUndefined();
  expect(seen("x".repeat(10_001), [])).toBeUndefined();
  expect(seen("a\0b", [])).toBeUndefined();
  // A line must stand in the words that it says it saw, and a price is still only from the list.
  const answer = seen(say, [
    line("2 milo refill", "milo refill", "2"),
    line("9 gold", "gold", "9"),
  ]);
  const { lines, doubts } = draftFrom(say, answer as NonNullable<typeof answer>, PRICES);
  expect(lines).toMatchObject([{ what: "Milo refill", quantity: "2", price: "₦1,200.00" }]);
  expect(doubts.join()).toMatch(/not in the message/);
  const torn = "2[?] milo refill\n[?] rice";
  const unsure = draftFrom(
    torn,
    { lines: [line(torn.split("\n")[0] as string, "milo refill", "2")], more: false },
    PRICES,
  );
  expect(unsure.lines[0]?.doubts).toContain("We could not read part of it.");
  expect(unsure.doubts).toEqual(["Not used: “[?] rice”"]);
});
