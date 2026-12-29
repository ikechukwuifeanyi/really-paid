import { type Cell, type Column, workbook } from "../../../core/workbook.ts";
import type { SentLine } from "../../../db/sent.ts";

const COLUMNS: Column[] = [
  { title: "Order", width: 10 },
  { title: "New or changed", width: 28 },
  { title: "Customer", width: 28 },
  { title: "Line", width: 8 },
  { title: "Product", width: 32 },
  { title: "Quantity", width: 10 },
  { title: "Price for one (NGN)", width: 20 },
  { title: "Amount (NGN)", width: 16 },
  { title: "Note", width: 32 },
  { title: "Approved by", width: 20 },
  { title: "Approved on", width: 18 },
];
/** "2026-12-23 16:48", in Nigeria. */
const LAGOS = new Intl.DateTimeFormat("sv-SE", {
  ...{ dateStyle: "short", timeStyle: "short", timeZone: "Africa/Lagos" },
});

export const sheetOf = (lines: SentLine[]) =>
  workbook(
    "Orders",
    COLUMNS,
    lines.map((l): Cell[] => [
      l.order,
      l.replaces === null ? "New" : `Changed: replaces it in file ${l.replaces}`,
      l.customer,
      String(l.place),
      l.what,
      { milli: l.milli },
      { minor: l.price },
      { minor: l.amount },
      l.place === 1 ? (l.note ?? "") : "",
      l.approvedBy ?? "",
      LAGOS.format(l.approvedAt),
    ]),
  );
