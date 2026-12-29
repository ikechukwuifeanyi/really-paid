import { expect, test } from "vitest";
import { readWhen, showWhen } from "../src/core/when.ts";

const at = (iso: string) => ({ from: Date.parse(iso), to: Date.parse(iso) });
const day = (iso: string) => {
  const from = Date.parse(`${iso}T00:00:00+01:00`);
  return { from, to: from + 86_399_999 };
};

test.each([
  ["2026-12-01T09:00:00Z", at("2026-12-01T09:00:00Z")],
  ["2026-12-01T09:00:00.123456+01:00", at("2026-12-01T08:00:00Z")],
  ["2026-12-01 09:00", at("2026-12-01T08:00:00Z")], // no zone: Nigerian time
  ["2026-12-01T09:00:00-0500", at("2026-12-01T14:00:00Z")],
  ["1796115600", at("2026-12-01T09:00:00Z")],
  ["1796115600000", at("2026-12-01T09:00:00Z")],
  ["01/12/2026 9:00 PM", at("2026-12-01T20:00:00Z")],
  ["01/12/2026 12:05 AM", at("2026-11-30T23:05:00Z")],
  ["1-Dec-2026 14:30:15", at("2026-12-01T13:30:15Z")],
  ["1 December 2026", day("2026-12-01")],
  ["Dec 1, 2026", day("2026-12-01")],
  ["01-DEC-26", day("2026-12-01")],
  ["01/12/26", day("2026-12-01")],
  ["2026-12-01", day("2026-12-01")],
  ["2026-12-01 00:00:00", day("2026-12-01")], // a spreadsheet's way of writing a date alone
  ["29/02/2028", day("2028-02-29")],
])("%s", (text, expected) => {
  expect(readWhen(text)).toEqual(expected);
});

test("the order of day and month is a choice, never a guess", () => {
  expect(readWhen("01/12/2026", "month first")).toEqual(day("2026-01-12"));
  expect(readWhen("13/12/2026", "month first")).toBeUndefined();
  expect(readWhen("12/13/2026")).toBeUndefined();
});

test.each([
  "",
  "today",
  "31/02/2026",
  "29/02/2026",
  "00/12/2026",
  "2026-13-01",
  "01/12/2026 25:00",
  "01/12/2026 13:00 PM",
  "1 Dexember 2026",
  "1 Decimal 2026",
  "20261201",
  "12345",
  "01/12",
])("%j is not a date", (text) => {
  expect(readWhen(text)).toBeUndefined();
});

test("it is shown in Nigerian time, with the month in words", () => {
  expect(showWhen(at("2026-12-01T23:30:00Z"))).toBe("2 December 2026, 00:30");
  expect(showWhen(day("2026-12-01"))).toBe("1 December 2026");
});
