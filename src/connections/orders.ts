import { type Incoming, incomingProblem, lineFor, plainAmount } from "../core/arriving.ts";
import { readMoney } from "../core/money.ts";
import { readQuantity } from "../core/order.ts";
import { readWhen } from "../core/when.ts";
import {
  at,
  type Field,
  isObject,
  itemsOf,
  type Json,
  named,
  open,
  type Path,
} from "./anything.ts";
import type { Connector, Translation } from "./contract.ts";

/** What a field of an order can mean, in the owner's words. */
export const ORDER_ROLES = {
  number: "Order number: different for every order",
  customer: "Customer's name",
  phone: "Customer's phone",
  what: "Product",
  quantity: "How many",
  price: "Price for one, in naira",
  amount: "Price for that line, in naira",
  delivery: "Delivery charge, in naira",
  discount: "Discount, in naira",
  total: "Order total, in naira",
  words: "The whole order, as the customer wrote it",
  note: "Note",
  placed: "When it was ordered",
  changed: "When it was last changed",
  status: "Status: only add the order when it says the same as this one",
} as const;
export type OrderRole = keyof typeof ORDER_ROLES;
const OF_A_LINE = ["what", "quantity", "price", "amount"] as const;
type LineRole = (typeof OF_A_LINE)[number];

export type OrderFormat = {
  orders: true;
  fields: Partial<Record<Exclude<OrderRole, "status" | LineRole>, Path>>;
  /** Where the list of products is, and what is in each. No list: the order is for one product. */
  list?: Path | undefined;
  line: Partial<Record<LineRole, Path>>;
  status?: { path: Path; value: string };
};

const amount = (v: string) => readMoney(v, "NGN").ok;
const GUESSES: [OrderRole, RegExp, (value: string, inList: boolean) => boolean][] = [
  ["changed", /(updated|modified|changed)(_at|_on|_date)?$/i, (v) => readWhen(v) !== undefined],
  ["placed", /(_at|date|time|timestamp|when)$/i, (v) => readWhen(v) !== undefined],
  ["quantity", /^(quantity|qty|count|how_many)$/i, (v) => readQuantity(v) !== undefined],
  ["price", /^(unit_)?price$/i, amount],
  ["amount", /^(line_|sub_?)?(total|amount)$/i, (v, inList) => inList && amount(v)],
  [
    "what",
    /^(name|title|product|item|product_name|item_name|description)$/i,
    (_, inList) => inList,
  ],
  ["what", /^(product|item|product_name|item_name)$/i, () => true],
  ["delivery", /(delivery|shipping)(_fee|_cost|_price|_charge|_total)?$/i, amount],
  ["discount", /discount/i, amount],
  [
    "total",
    /^(grand_?|order_)?(total|amount)(_price|_amount)?$/i,
    (v, inList) => !inList && amount(v),
  ],
  ["phone", /phone|mobile|whatsapp/i, (v) => /\d{7}/.test(v.replaceAll(/\D/g, ""))],
  ["customer", /^(customer|buyer|full|your)?_?name$|^(customer|buyer)$/i, (_, inList) => !inList],
  ["words", /^(message|text|body|order|your_order|order_details)$/i, (v) => v.length > 5],
  ["note", /note|comment|instruction/i, () => true],
  ["status", /^(order_)?status$/i, (_, inList) => !inList],
  ["number", /^(id|number|reference|ref|order_?(id|no|number|ref))$/i, (_, inList) => !inList],
];

/** A path that goes through a list has its place in the list as one step: items, 0, name. */
const listIn = (path: Path) => {
  const i = path.lastIndexOf("0");
  return i < 0 ? undefined : { list: path.slice(0, i), inside: path.slice(i + 1) };
};

/** A first guess, to save typing. The owner sees and confirms every one. */
export function guessOrder(fields: Field[]): (OrderRole | "")[] {
  const taken = new Set<string>();
  const guessed = fields.map(({ path, value }): OrderRole | "" => {
    const inList = listIn(path) !== undefined;
    const found = GUESSES.find(
      ([role, looks, fits]) => !taken.has(role) && looks.test(named(path)) && fits(value, inList),
    );
    if (found) taken.add(found[0]);
    return found?.[0] ?? "";
  });
  // With products to choose from, the customer's own words are only a note.
  return guessed.map((role) =>
    role === "words" && taken.has("what") ? (taken.has("note") ? "" : "note") : role,
  );
}

export function orderFormatFrom(
  fields: Field[],
  roles: string[],
): OrderFormat | { problem: string } {
  const chosen = new Map<OrderRole, Field>();
  for (const [i, field] of fields.entries()) {
    const role = roles[i] as OrderRole;
    if (!role || !Object.hasOwn(ORDER_ROLES, role)) continue;
    if (chosen.has(role))
      return { problem: `Two fields have the same meaning: ${ORDER_ROLES[role]}` };
    chosen.set(role, field);
  }
  if (!chosen.has("number")) return { problem: "Choose the order number." };
  const priced = chosen.has("price") || chosen.has("amount") || chosen.has("total");
  if (chosen.has("words") && OF_A_LINE.some((role) => chosen.has(role)))
    return { problem: "Choose the products, or the whole order as it was written. Not both." };
  if (!chosen.has("words") && !(chosen.has("what") && priced))
    return {
      problem: "Choose the product and what it costs, or the whole order as it was written.",
    };
  const lines = OF_A_LINE.flatMap((role) => {
    const field = chosen.get(role);
    return field ? [{ role, path: field.path, at: listIn(field.path) }] : [];
  });
  const list = lines[0]?.at?.list;
  if (lines.some((l) => JSON.stringify(l.at?.list) !== JSON.stringify(list)))
    return { problem: "The product, how many and its price must be in the same list." };
  const status = chosen.get("status");
  return {
    orders: true,
    fields: Object.fromEntries(
      [...chosen].flatMap(([role, { path }]) =>
        role === "status" || OF_A_LINE.includes(role as LineRole) ? [] : [[role, path]],
      ),
    ),
    ...(list && { list }),
    line: Object.fromEntries(lines.map(({ role, path, at }) => [role, at?.inside ?? path])),
    ...(status && { status: { path: status.path, value: status.value } }),
  };
}

/** It comes back from a form or the database, so its shape is checked before it is used. */
export function checkOrderFormat(given: unknown): OrderFormat | undefined {
  const f = given as OrderFormat;
  const object = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v);
  const path = (p: unknown, least = 1) =>
    Array.isArray(p) && p.length >= least && p.length <= 7 && p.every((k) => typeof k === "string");
  if (!object(given) || f.orders !== true || !object(f.fields) || !object(f.line)) return undefined;
  for (const [role, p] of [...Object.entries(f.fields), ...Object.entries(f.line)])
    if (!Object.hasOwn(ORDER_ROLES, role) || !path(p, f.list && role in f.line ? 0 : 1))
      return undefined;
  if (!f.fields.number || !(f.fields.words || f.line.what)) return undefined;
  if (f.list !== undefined && !path(f.list, 0)) return undefined;
  if (f.status !== undefined && (!path(f.status?.path) || typeof f.status.value !== "string"))
    return undefined;
  return f;
}

/** Words that every tool uses for an order that is over. */
const OVER = /cancel|refund|void|trash|delete|reject/i;

function linesOf(item: Json, { list, line, fields }: OrderFormat) {
  const found = list ? list.reduce<Json | undefined>(inside, item) : [item];
  if (!Array.isArray(found) || !found.length) return "it has no products";
  const lines: Incoming["typed"]["lines"] = [];
  const kobo = (text: string | undefined) => {
    if (text === undefined) return 0n;
    const read = readMoney(text.replace(/^[-−]/, ""), "NGN");
    return read.ok ? read.money.minor : read.why === "zero" ? 0n : undefined;
  };
  for (const one of found) {
    const get = (role: LineRole) => at(one, line[role]);
    const [what, quantity = "1", price, whole] = [
      get("what"),
      get("quantity"),
      get("price"),
      // An order for one product may only say what it comes to.
      get("amount") ?? (list ? undefined : line.price ? undefined : at(item, fields.total)),
    ];
    if (!what) return "a product has no name";
    if (price !== undefined) lines.push({ what: what.slice(0, 200), quantity, price });
    else {
      const total = whole === undefined ? undefined : kobo(whole);
      if (total === undefined) return "a price is missing or not clear";
      lines.push(lineFor(what, Number(quantity), total));
    }
  }
  const [delivery, discount] = [kobo(at(item, fields.delivery)), kobo(at(item, fields.discount))];
  if (delivery === undefined || discount === undefined)
    return "its delivery charge or discount is unclear";
  if (delivery) lines.push(lineFor("Delivery", 1, delivery));
  if (discount) lines.push(lineFor("Discount", 1, -discount));
  return lines;
}
const inside = (value: Json | undefined, key: string): Json | undefined =>
  typeof value === "object" && value !== null && Object.hasOwn(value, key)
    ? (value as { [key: string]: Json })[key]
    : undefined;

function readOne(item: Json, format: OrderFormat, received: number): Incoming | string {
  const get = (role: keyof OrderFormat["fields"]) => at(item, format.fields[role]);
  const number = get("number");
  if (!number) return "its order number is missing";
  const status = format.status && at(item, format.status.path);
  if (format.status && status === undefined) return "its status is missing";
  const wanted = status?.toLowerCase() === format.status?.value.toLowerCase();
  const state = wanted ? "open" : OVER.test(status ?? "") ? "closed" : "unfinished";

  const dated = { placed: get("placed"), changed: get("changed") };
  const read = { placed: readWhen(dated.placed ?? ""), changed: readWhen(dated.changed ?? "") };
  if ((dated.placed && !read.placed) || (dated.changed && !read.changed))
    return "its date is unclear";
  const phone = get("phone");
  const customer = get("customer") ?? phone ?? `Customer of order ${number}`;
  const words = get("words");
  const lines = words || state !== "open" ? [] : linesOf(item, format);
  if (typeof lines === "string") return lines;
  const sum = () => {
    const each = lines.map(({ quantity, price }) => {
      const [many, cost] = [readQuantity(quantity), readMoney(price.replace(/^-/, ""), "NGN")];
      const size = cost.ok ? cost.money.minor : 0n;
      return ((many ?? 0n) * (price.startsWith("-") ? -size : size)) / 1000n;
    });
    return plainAmount(each.reduce((all, one) => all + one, 0n));
  };
  const one: Incoming = {
    ...{ record: number, number: number.slice(0, 100), state },
    // A day without a time lasts until it ends, so an order of today is not taken for an old one.
    ...(read.placed && { placed: Math.min(read.placed.to, received) }),
    changed: Math.min(read.changed?.to ?? received, received),
    typed: {
      customer: customer.slice(0, 200),
      note: [get("note")?.slice(0, 900), phone && `Phone: ${phone.slice(0, 40)}`]
        .filter(Boolean)
        .join("\n"),
      lines,
    },
    ...{ currency: "NGN", total: (get("total") ?? sum()).slice(0, 40) },
    ...(words && { words: words.slice(0, 9000) }),
  };
  return incomingProblem(one, received) ?? one;
}

export function readOrdersWith(
  raw: Uint8Array,
  format: OrderFormat,
  received: number,
): Translation & { orders: Incoming[] } {
  const items = itemsOf(open(raw));
  const orders: Incoming[] = [];
  const problems: Translation["problems"] = items.length ? [] : [{ why: "it is empty" }];
  for (const [i, item] of items.entries()) {
    const read = isObject(item)
      ? readOne(item, format, received)
      : "it is not in a form we can read";
    if (typeof read === "string")
      problems.push({ line: items.length > 1 ? i + 1 : undefined, why: read });
    else orders.push(read);
  }
  return { reports: [], orders, problems };
}

export const anyOrders: Connector = {
  name: "orders",
  title: "Any shop or form",
  brings: "orders",
  operations: [],
  needsFormat: true,
  translate(raw, saved, received = Date.now()) {
    const format = checkOrderFormat(saved);
    if (!format)
      return { reports: [], problems: [{ why: "nobody has said what its fields mean" }] };
    return readOrdersWith(raw, format, received);
  },
};
