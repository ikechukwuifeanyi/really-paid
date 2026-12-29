import { type Cell, type Column, workbook, zip } from "../../../../core/workbook.ts";
import type { Kept } from "../../../../db/customers.ts";

const COLUMNS: Column[] = [
  { title: "What", width: 18 },
  { title: "Date", width: 18 },
  { title: "Order", width: 10 },
  { title: "Name", width: 28 },
  { title: "Phone", width: 18 },
  { title: "Words", width: 60 },
  { title: "Quantity", width: 10 },
  { title: "Price for one (NGN)", width: 20 },
  { title: "Amount (NGN)", width: 16 },
];
/** "2026-12-23 16:48", in Nigeria. */
const LAGOS = new Intl.DateTimeFormat("sv-SE", {
  ...{ dateStyle: "short", timeStyle: "short", timeZone: "Africa/Lagos" },
});
const LISTS = { customers: "On a customer list", balances: "Owed", products: "" };

/** Everything in one sheet, so that a person can read it and another program can too. */
export const sheetOf = ({ orders, payments, messages, lines }: Kept): Buffer =>
  workbook("Kept", COLUMNS, [
    ...orders.map((o): Cell[] => [
      ...["Order", LAGOS.format(o.at), o.number, o.customer, ""],
      o.place === 1 && o.note ? `${o.what} (note: ${o.note})` : o.what,
      ...[{ milli: o.milli }, { minor: o.price }, { minor: o.amount }],
    ]),
    ...payments.map((p): Cell[] => [
      ...["Payment", LAGOS.format(p.at), "", p.payer ?? "", ""],
      [p.words, `(${p.from})`].filter(Boolean).join(" "),
      ...["", "", { minor: p.amount }],
    ]),
    ...messages.map((m): Cell[] => [
      ...["Message", LAGOS.format(m.at), "", m.sender ?? "", "", m.body, "", "", ""],
    ]),
    ...lines.map((l): Cell[] => [
      ...[LISTS[l.list], LAGOS.format(l.at), "", l.name, l.phone ?? "", "", "", ""],
      l.amount === null ? "" : { minor: l.amount },
    ]),
  ]);

const ENDING: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const endingOf = ({ kind, body }: Kept["files"][number]) =>
  ENDING[kind] ?? (/^\s*[[{]/.test(body.subarray(0, 20).toString()) ? "json" : "txt");

/** The sheet alone, or together with the files the customer sent. */
export function copyFile(kept: Kept): { body: Buffer; type: string; name: string } {
  const sheet = sheetOf(kept);
  if (!kept.files.length)
    return {
      body: sheet,
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      name: "customer.xlsx",
    };
  const files = kept.files.map((file, i) => {
    const what = file.kind === "original" ? "as-it-came" : "sent";
    return [`files/${i + 1}-${what}.${endingOf(file)}`, file.body] as const;
  });
  return {
    body: zip({ "customer.xlsx": sheet, ...Object.fromEntries(files) }),
    type: "application/zip",
    name: "customer.zip",
  };
}
