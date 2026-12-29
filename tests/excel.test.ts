import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";
import { openTable } from "../src/core/table.ts";
import { workbook, zip } from "../src/core/workbook.ts";
import { NOTHING, PLACE, rights } from "../src/importer/apart.ts";
import { fromExcel, openExcel } from "../src/importer/excel.ts";
import { readWorkbook } from "../src/importer/xlsx.ts";

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const link = (id: string, type: string, target: string) =>
  `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`;
/** The parts of a file as Excel itself writes them, with shared words and date styles. */
const parts = (sheet: string, more: Record<string, string> = {}) => ({
  "_rels/.rels": `<Relationships>${link("rId1", "officeDocument", "xl/workbook.xml")}</Relationships>`,
  "xl/workbook.xml": `<workbook><sheets><sheet name="List" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships>${link("rId1", "worksheet", "worksheets/sheet1.xml")}${link("rId2", "sharedStrings", "sharedStrings.xml")}${link("rId3", "styles", "/xl/styles.xml")}</Relationships>`,
  "xl/sharedStrings.xml": `<sst><si><t>Item</t></si><si><r><t>Rice, </t></r><r><t xml:space="preserve">50 kg</t></r><rPh><t>sound</t></rPh></si><si><t>a &lt;b&gt; &amp; &#8358;_x000D_</t></si></sst>`,
  "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\-mmm&quot;x&quot;"/><numFmt numFmtId="165" formatCode="[Red]#,##0 &quot;days&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="22"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`,
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
  ...more,
});
const file = (sheet: string, more?: Record<string, string>) => zip(parts(sheet, more));
const why = (raw: Buffer) => {
  try {
    readWorkbook(raw);
  } catch (error) {
    return (error as Error).message;
  }
  return "it was read";
};

test("words, numbers, dates and gaps come out as Excel shows them", () => {
  const rows = readWorkbook(
    file(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Price</t></is></c></row>
      <row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>2</v></c><c r="C3"><v>85000.5</v></c>
        <c r="D3" s="1"><v>46379.7</v></c><c r="E3" s="2"><v>46379</v></c><c r="F3" s="3"><v>46379</v></c>
        <c r="G3"><v>0.30000000000000004</v></c><c r="H3"><v>8.031234567E9</v></c><c r="I3" t="b"><v>1</v></c>
        <c r="J3"><f>1+1</f><v>2</v></c><c r="K3" t="e"><v>#REF!</v></c><c r="L3"/></row>`),
  );
  expect(rows).toEqual([
    ["Item", "", "Price"],
    [],
    [
      ...["Rice, 50 kg", "a <b> & ₦\r", "85000.5", "2026-12-23 16:48:00", "2026-12-23"],
      ...["46379", "0.3", "8031234567", "TRUE", "2"],
    ],
  ]);
});

test("dates from an old Mac, and before Excel's own mistake in 1900", () => {
  const old = `<workbook><workbookPr date1904="1"/><sheets><sheet name="L" r:id="rId1"/></sheets></workbook>`;
  const day = `<row><c s="1"><v>1</v></c><c s="1"><v>61</v></c><c s="1"><v>0.5</v></c></row>`;
  expect(readWorkbook(file(day))).toEqual([["1900-01-01", "1900-03-01", "12:00:00"]]);
  expect(readWorkbook(file(day, { "xl/workbook.xml": old }))[0]?.[0]).toBe("1904-01-02");
});

test("what we write, we read back the same, and a formula stays words", () => {
  const says = [
    "=1+1",
    "+234",
    "@SUM(A1)",
    "-5",
    '=HYPERLINK("http://x")',
    "_x0041_",
    "<é>\n&",
    " a ",
  ];
  const raw = workbook(
    "Orders",
    [{ title: "Says", width: 10 }],
    says.map((s) => [s, { minor: -123_456_789n }, { milli: 2500n }]),
  );
  expect(readWorkbook(raw)).toEqual([["Says"], ...says.map((s) => [s, "-1234567.89", "2.5"])]);
  // T13: nothing in it is a formula, and Excel is told that each is text, also after it is edited.
  expect(
    raw.equals(
      workbook(
        "Orders",
        [{ title: "Says", width: 10 }],
        says.map((s) => [s, { minor: -123_456_789n }, { milli: 2500n }]),
      ),
    ),
  ).toBe(true);
});

test("an Excel file becomes the same lines in CSV, in a program of its own", async () => {
  const raw = workbook(
    "L",
    [
      { title: "Item", width: 9 },
      { title: "Price", width: 9 },
    ],
    [
      ['Rice; "big" bag, 50 kg\nnew', { minor: 8_500_000n }],
      ["Beans|brown", { minor: 100n }],
    ],
  );
  const made = await fromExcel(raw);
  if ("problem" in made) throw new Error(made.problem);
  expect(openTable(made.body, 1)).toEqual({
    rows: [
      ["Item", "Price"],
      ['Rice; "big" bag, 50 kg\nnew', "85000"],
      ["Beans|brown", "1"],
    ],
  });
  const csv = Buffer.from("a,b\n1,2");
  expect(await fromExcel(csv)).toEqual({ body: csv });
});

test("T12: a harmful or strange file is refused, with a reason", async () => {
  const row = `<row><c t="s"><v>1</v></c></row>`;
  const twice = zip({ ...parts(row), "XL/WORKBOOK.XML": "<workbook/>" });
  const locked = Buffer.from(file(row));
  locked[locked.indexOf(Buffer.from("PK\x01\x02")) + 8] = 1;
  const lying = Buffer.from(file(row));
  lying.writeUInt32LE(0xffffff, lying.indexOf(Buffer.from("PK\x01\x02")) + 20);
  const bomb = file("", { "xl/sharedStrings.xml": " ".repeat(61 * 1024 * 1024) });
  expect(bomb.length).toBeLessThan(100_000);
  const entity = `<!DOCTYPE x [<!ENTITY a "aaaa">]><worksheet><sheetData>${row}</sheetData></worksheet>`;
  const two = {
    "xl/workbook.xml": `<workbook><sheets><sheet name="June" r:id="rId1"/><sheet name="July" state="hidden" r:id="rId4"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${link("rId1", "worksheet", "worksheets/sheet1.xml")}${link("rId4", "worksheet", "worksheets/sheet1.xml")}${link("rId2", "sharedStrings", "sharedStrings.xml")}</Relationships>`,
  };
  const cases: [Buffer, RegExp][] = [
    [bomb, /too large when it is opened/],
    [file("", { "xl/worksheets/sheet1.xml": entity }), /damaged/],
    [twice, /damaged/],
    [locked, /password/],
    [lying, /damaged/],
    [file(row).subarray(0, 900), /damaged/],
    [zip({ "word/document.xml": "<w/>" }), /not an Excel file/],
    [file(""), /empty/],
    [file(`<row r="1048576"><c r="A1048576"><v>1</v></c></row>`), /more than 10000 lines/],
    [file(`<row r="1"><c r="XFD1"><v>1</v></c></row>`), /more than 200 columns/],
    [file(`<row r="0"><c r="A0"><v>1</v></c></row>`), /damaged/],
    [file(`<row><c t="s"><v>99</v></c></row>`), /damaged/],
    [file(`<row><c><f>1+1</f></c></row>`), /formulas without an answer/],
    [file(`<row><c t="str"><v>${"x".repeat(5001)}</v></c></row>`), /very long text/],
    [file("<row><c><v>1"), /not|damaged|empty/],
    [file(row, two), /“June” and “July”/],
  ];
  for (const [raw, says] of cases) expect(why(raw)).toMatch(says);
  // The same through the other program, where a reason still comes back.
  expect(await fromExcel(bomb)).toEqual({ problem: expect.stringMatching(/too large/) });
  expect(await fromExcel(Buffer.from("d0cf11e0a1b11ae1", "hex"))).toEqual({
    problem: expect.stringMatching(/old Excel file, or one with a password/),
  });
});

test("T12: any damage gives a reason, never a crash", () => {
  const good = file(`<row><c t="s"><v>1</v></c><c s="1"><v>46379.7</v></c></row>`);
  for (let at = 0; at < good.length; at += 3) {
    const bad = Buffer.from(good);
    bad[at] = (bad[at] ?? 0) ^ 0xff;
    try {
      readWorkbook(bad);
    } catch (error) {
      expect((error as Error).constructor.name).toBe("NotRead");
    }
  }
});

test("T12: the program that opens it can't stay, look around, or see a key", async () => {
  const raw = file(`<row><c><v>1</v></c></row>`);
  expect(await openExcel(raw, 1)).toEqual({
    problem: expect.stringMatching(/could not be opened/),
  });
  const tries = (code: string) =>
    spawnSync(process.execPath, [...rights(PLACE()), "-e", code], {
      ...{ env: NOTHING, encoding: "utf8" },
    });
  expect(tries("console.log(Object.keys(process.env).join())").stdout).toMatch(/NODE_ENV/);
  expect(tries("console.log(process.env.DATABASE_URL)").stdout).toBe("undefined\n");
  for (const code of [
    `require("fs").readFileSync(${JSON.stringify(`${process.cwd()}/package.json`)})`,
    'require("fs").writeFileSync("/tmp/really-paid-made-up", "x")',
    'require("child_process").execSync("ls")',
    'new (require("worker_threads").Worker)("1", { eval: true })',
  ])
    expect(tries(code).stderr).toContain("ERR_ACCESS_DENIED");
});
