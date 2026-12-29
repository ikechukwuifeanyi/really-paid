import { expect, test } from "vitest";
import {
  checkStatementFormat,
  guessColumns,
  headerOf,
  readStatement,
  type StatementFormat,
  statementFormat,
} from "../src/connections/statement.ts";
import { MOST_LINES, openTable } from "../src/core/table.ts";

const bytes = (text: string) => new Uint8Array(Buffer.from(text));
const rowsOf = (raw: Uint8Array) => {
  const table = openTable(raw);
  return "rows" in table ? table.rows : table.problem;
};
/** As an owner would accept it: the guessed columns, and one word for lump sums. */
function setUp(text: string, rest: Partial<StatementFormat> = {}): StatementFormat {
  const rows = rowsOf(bytes(text)) as string[][];
  const header = rows[headerOf(rows) ?? -1] as string[];
  const made = statementFormat(header, guessColumns(header), {
    dates: "day first",
    lumps: ["settlement"],
    skip: [],
    ...rest,
  });
  if ("problem" in made) throw new Error(made.problem);
  return made;
}
const read = (text: string, format = setUp(text)) => readStatement(bytes(text), format);

const BANK = `MADE-UP BANK PLC,,,,,
Account name:,ADA STORES LTD,,,,
Account number:,0123456789,,,,

Trans Date,Reference,Narration,Debit,Credit,Balance
01/12/2026,,Opening balance,,,"100,000.00"
01/12/2026,S1,"TRF FROM MUSA BELLO, 000013261201090000123456789012",,"5,000.50","105,000.50"
01/12/2026,S2,"POS SETTLEMENT
01-12-2026",,"250,000.00","355,000.50"
02/12/2026,S3,TRF TO SUPPLIER,"55,000.50",,"300,000.00"
02/12/2026,,TRF FROM ADA OBI,,"2,000.00","302,000.00"
02/12/2026,,TRF FROM ADA OBI,,"2,000.00","304,000.00"
,,Total,"55,000.50","259,000.50",
`;

test("a bank's file is read past its heading, and its balance proves the reading", () => {
  const { reports, problems, summary } = read(BANK);
  expect(reports.map((r) => [r.kind, r.amount])).toEqual([
    ["payment", 500050n],
    ["settlement", 25000000n],
    ["payment", 200000n],
    ["payment", 200000n],
  ]);
  expect(reports[0]?.references).toEqual([
    { scheme: "nip-session", value: "000013261201090000123456789012" },
  ]);
  expect(summary).toMatchObject({
    payments: 3,
    total: 900050n,
    lumps: 1,
    out: 1,
    balanceBreaks: 0,
  });
  expect(problems).toHaveLength(1); // the total has an amount and no date, so it is never money
});

test("two lines that say the same are two payments, with numbers that stay the same", () => {
  const records = (text: string) => read(text, setUp(BANK)).reports.map((r) => r.record);
  const all = records(BANK);
  expect(new Set(all).size).toBe(4);
  // The next export starts later, words it with other spacing, and has other balances.
  const head = BANK.split("\n").slice(4, 5);
  const later = [
    ...head,
    "02/12/2026,,TRF  FROM ADA OBI,,2000,9.00",
    "02/12/2026,, TRF FROM ADA OBI ,,2000.00,8.00",
    "03/12/2026,,TRF FROM ADA OBI,,2000,7.00",
  ].join("\n");
  const next = records(later);
  expect(next.slice(0, 2)).toEqual(all.slice(2));
  expect(all).not.toContain(next[2]);
});

test("a line that was lost or misread breaks the balance", () => {
  const lines = BANK.split("\n");
  const without = lines.filter((l) => !l.includes("SUPPLIER")).join("\n");
  expect(read(without).summary.balanceBreaks).toBe(1);
  const newestFirst = [...lines.slice(0, 5), ...lines.slice(6, 7), ...lines.slice(9, 12)];
  const flipped = [...newestFirst.slice(0, 5), ...lines.slice(9, 12).reverse()].join("\n");
  expect(read(flipped).summary.balanceBreaks).toBe(0);
  const wrongWay = { ...setUp(BANK) };
  const { in: a, out: b } = wrongWay.columns;
  wrongWay.columns = { ...wrongWay.columns, in: b as number, out: a as number };
  expect(readStatement(bytes(BANK), wrongWay).summary.balanceBreaks).toBeGreaterThan(2);
});

const ONE = "Date;Type;Amount;Details\n";
test.each([
  ["1/12/2026;CR;5000;x", 500000n],
  ["1/12/2026;Credit;+5,000.00;x", 500000n],
  ["1/12/2026;DR;5000;x", "out"],
  ["1/12/2026;CR;-5000;x", "problem"],
  ["1/12/2026;DR;(5000);x", "out"],
  ["1/12/2026;?;5000;x", "problem"],
  ["1/12/2026;CR;5.000;x", "problem"],
  ["31/02/2026;CR;5000;x", "problem"],
  ["1/12/2026;CR;$5000;x", "problem"],
  ["1/12/2026;CR;0.00;x", "nothing"],
])("one amount for both: %s", (line, expected) => {
  const format = setUp(`${ONE}1/12/2026;CR;1;x`);
  const { reports, problems, summary } = read(ONE + line, format);
  const got =
    reports[0]?.amount ?? (summary.out ? "out" : problems[0]?.line ? "problem" : "nothing");
  expect(got).toBe(expected);
});

test("money both in and out on one line is a question, and a negative credit is money out", () => {
  const head = "Date,Debit,Credit\n";
  const format = setUp(`${head}1/12/2026,,1`);
  expect(read(`${head}1/12/2026,5,5`, format)).toMatchObject({
    problems: [{ line: 2, why: expect.stringContaining("both") }],
    summary: { out: 0 },
  });
  expect(read(`${head}1/12/2026,,-5`, format).summary.out).toBe(1);
  expect(read(`${head}1/12/2026,0.00,5`, format).reports).toHaveLength(1);
});

test("an amount that says both minus and CR is a question", () => {
  const head = "Date,Amount,Details\n";
  const format = setUp(`${head}1/12/2026,1,x`);
  expect(read(`${head}1/12/2026,-5 CR,x`, format)).toMatchObject({
    problems: [{ line: 2 }],
    summary: { out: 0 },
  });
  expect(read(`${head}1/12/2026,5 DR,x`, format).summary.out).toBe(1);
  expect(read(`${head}1/12/2026,5 CR,x`, format).reports).toHaveLength(1);
});

test("money in that is not a customer paying is left out, and counted out loud", () => {
  const { summary } = read(BANK, { ...setUp(BANK), skip: ["from  ada"] });
  expect(summary).toMatchObject({ payments: 1, skipped: 2 });
});

test("money taken back is pointed out, because it is not read yet", () => {
  const text = "Date,Description,Debit,Credit\n1/12/2026,RVSL TRF MUSA,5000,\n1/12/2026,TRF,,1\n";
  expect(read(text).summary.reversals).toBe(1);
});

test("a file whose columns have changed is refused, not guessed at", () => {
  const swapped = BANK.replace("Debit,Credit", "Credit,Debit");
  const { reports, problems } = read(swapped, setUp(BANK));
  expect(reports).toEqual([]);
  expect(problems[0]?.why).toContain("Choose them again");
});

test("dates follow the order that was chosen", () => {
  const text = "Date,Debit,Credit\n12/01/2026,,5\n";
  const month = (r: ReturnType<typeof read>) => new Date(r.reports[0]?.to ?? 0).getUTCMonth() + 1;
  expect(month(read(text))).toBe(1);
  expect(month(read(text, setUp(text, { dates: "month first" })))).toBe(12);
});

test.each([
  [
    "quotes, commas and line breaks",
    'a,"b, ""c""\nd",e\n1,2,3',
    [
      ["a", 'b, "c"\nd', "e"],
      ["1", "2", "3"],
    ],
  ],
  [
    "old Mac and Windows line ends",
    "a,b,c\r1,2,3\r\n4,5,6",
    [
      ["a", "b", "c"],
      ["1", "2", "3"],
      ["4", "5", "6"],
    ],
  ],
  [
    "tabs",
    "a\tb\tc\n1,5\t2\t3",
    [
      ["a", "b", "c"],
      ["1,5", "2", "3"],
    ],
  ],
])("%s", (_, text, expected) => {
  expect(rowsOf(bytes(text))).toEqual(expected);
});

test("Excel's Unicode text and older Windows files open too", () => {
  const wide = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from("a\tb\tc\n1\t2\t3", "utf16le"),
  ]);
  expect(rowsOf(new Uint8Array(wide))).toEqual([
    ["a", "b", "c"],
    ["1", "2", "3"],
  ]);
  const old = Buffer.from("name,b,c\nJos\xe9,2,3", "latin1");
  expect(rowsOf(new Uint8Array(old))).toEqual([
    ["name", "b", "c"],
    ["José", "2", "3"],
  ]);
});

test.each([
  ["an Excel file", Buffer.from("PK\u0003\u0004…"), "Save As"],
  ["an old Excel file", Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), "Save As"],
  ["a PDF", Buffer.from("%PDF-1.7"), "PDF"],
  ["a picture", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), "not a CSV"],
  ["nothing", Buffer.from(""), "not a CSV"],
  ["a letter", Buffer.from("Dear customer"), "no columns"],
  [
    "an open quotation mark",
    Buffer.from('a,b,c\n1,2,3\n1,"2,3\n4,5,6'),
    "quotation mark is missing",
  ],
  ["too many lines", Buffer.from("a,b,c\n".repeat(MOST_LINES + 1)), "more than"],
])("%s is refused in plain words", (_, raw, words) => {
  expect(rowsOf(new Uint8Array(raw))).toContain(words);
});

test("only a sound format is accepted", () => {
  const good = setUp(BANK);
  expect(checkStatementFormat(JSON.parse(JSON.stringify(good)))).toEqual(good);
  for (const bad of [
    null,
    {},
    { ...good, dates: "any" },
    { ...good, columns: { date: 0 } },
    { ...good, columns: { ...good.columns, in: 99 } },
    { ...good, columns: { ...good.columns, extra: 1 } },
    { ...good, lumps: [1] },
  ])
    expect(checkStatementFormat(bad)).toBeUndefined();
});
