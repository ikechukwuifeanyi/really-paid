import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type Call,
  type Connector,
  NotAnswered,
  SITE,
  type Translation,
} from "../../src/connections/contract.ts";
import { type Incoming, lineFor, plainAmount } from "../../src/core/arriving.ts";

type Fields = Record<string, unknown>;

/** Statuses in which the customer has not placed the order, or could not pay to place it. */
const UNFINISHED = ["pending", "failed", "draft", "auto-draft", "checkout-draft", "new"];
const CLOSED = ["cancelled", "refunded", "trash"];
const MOST_PAGES = 100;
const FULL = 100;
/** Kept from each order we look up. The rest is addresses, emails and how the customer browsed. */
const KEPT =
  "id number status currency date_created_gmt date_modified_gmt total customer_note transaction_id payment_method_title line_items shipping_lines fee_lines refunds billing".split(
    " ",
  );
const LINE = "name method_title quantity total total_tax".split(" ");
const WHO = "first_name last_name company phone".split(" ");

const fields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : []);
const words = (value: unknown, most = 200) =>
  typeof value === "string"
    ? value
        .replaceAll(/[^\P{Cc}\n]+/gu, " ")
        .trim()
        .slice(0, most)
    : "";
const only = (from: Fields, names: string[]): Fields =>
  Object.fromEntries(names.filter((n) => from[n] !== undefined).map((n) => [n, from[n]]));

/** Kobo, or nothing when it is no exact amount. */
function kobo(value: unknown): bigint | undefined {
  if (value === undefined || value === null || value === "") return 0n;
  const found = /^(-?)(\d{1,13})(?:\.(\d{1,2})0*)?$/.exec(String(value));
  if (!found) return undefined;
  const [, less, whole = "", part = ""] = found;
  const all = BigInt(whole) * 100n + BigInt(part.padEnd(2, "0"));
  return less ? -all : all;
}
/** The shop writes the time in UTC, and doesn't say so. */
const when = (value: unknown): number | undefined =>
  typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(value)
    ? Date.parse(`${value}Z`) || undefined
    : undefined;

function linesOf(order: Fields): Incoming["typed"]["lines"] | undefined {
  const all: { what: string; quantity: unknown; total: bigint | undefined }[] = [];
  const add = (what: string, quantity: unknown, { total, total_tax }: Fields) => {
    const [net, tax] = [kobo(total), kobo(total_tax)];
    all.push({
      what,
      quantity,
      total: net === undefined || tax === undefined ? undefined : net + tax,
    });
  };
  for (const one of list(order.line_items)) add(words(one.name) || "Item", one.quantity, one);
  for (const one of list(order.shipping_lines))
    if (kobo(one.total) !== 0n) add(`Delivery: ${words(one.method_title, 150)}`, 1, one);
  for (const one of list(order.fee_lines)) add(words(one.name) || "Fee", 1, one);
  let sum = 0n;
  const lines: Incoming["typed"]["lines"] = [];
  for (const { what, quantity, total } of all) {
    if (total === undefined) return undefined;
    sum += total;
    lines.push(lineFor(what, quantity, total));
  }
  // Tax is rounded once for each line there, so the total can be some kobo away.
  const left = (kobo(order.total) ?? sum) - sum;
  if (left && left < 100n && left > -100n) lines.push(lineFor("Rounding", 1, left));
  return lines;
}

function noteOf(order: Fields, phone: string): string {
  const back = list(order.refunds).reduce((sum, { total }) => sum - (kobo(total) ?? 0n), 0n);
  const how = words(order.payment_method_title, 80);
  return [
    words(order.customer_note, 700),
    phone && `Phone: ${phone}`,
    how && `Chose to pay by: ${how}`,
    back > 0n && `The shop says it sent back ${plainAmount(back)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Reads one order as the shop wrote it, or nothing when it isn't one. */
function orderFrom(order: Fields, arrived: number): Incoming | string {
  const { id, status } = order;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return "it is not an order";
  // When an order is thrown away, its number is all that is sent.
  if (Object.keys(order).length === 1)
    return {
      ...{ record: String(id), number: String(id), changed: arrived, state: "closed" },
      typed: { customer: "", note: "", lines: [] },
      ...{ currency: "NGN", total: "0" },
    };
  if (typeof status !== "string") return "it is not an order";
  const placed = when(order.date_created_gmt);
  const changed = when(order.date_modified_gmt) ?? placed;
  const lines = linesOf(order);
  if (!placed || !changed) return "an order has no usable date";
  if (!lines || kobo(order.total) === undefined || typeof order.currency !== "string")
    return "an order has an amount that is not clear";
  const who = fields(order.billing);
  const number = words(order.number, 100) || String(id);
  const name = words(`${words(who.first_name)} ${words(who.last_name)}`) || words(who.company);
  const reference = words(order.transaction_id);
  return {
    ...{ record: String(id), number, placed, changed },
    // A status that the shop made up itself, such as "packed", comes after the order was placed.
    state: UNFINISHED.includes(status) ? "unfinished" : CLOSED.includes(status) ? "closed" : "open",
    typed: {
      customer: name || `Customer of order ${number}`,
      note: noteOf(order, words(who.phone, 40)),
      lines,
    },
    ...{ currency: order.currency, total: String(order.total) },
    ...(reference && { reference }),
  };
}

const problem = (why: string): Translation => ({ reports: [], orders: [], problems: [{ why }] });

async function page(
  call: Call,
  { key = "", secret = "" }: Readonly<Record<string, string>>,
  query: Record<string, string>,
): Promise<Fields[]> {
  const authorization = `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`;
  const { status, body } = await call("orders", { query, headers: { authorization } });
  if (status === 401 || status === 403) throw new NotAnswered("key");
  if (status >= 500 || status === 429) throw new NotAnswered("down");
  let read: unknown;
  try {
    read = JSON.parse(Buffer.from(body).toString());
  } catch {
    throw new NotAnswered("strange");
  }
  if (status !== 200 || !Array.isArray(read)) throw new NotAnswered("strange");
  return read.map(fields);
}

const connector: Connector = {
  name: "woocommerce",
  title: "WooCommerce",
  brings: "orders",
  gives: "Every order from your website, with its products and prices. You approve each one.",
  logo: {
    from: [-3, -3],
    size: [30, 30],
    shapes: [
      { fill: "#873eff", path: "M-3-3h30v30h-30z" },
      {
        fill: "#ffffff",
        path: "M10.118 8.895c-.562 0-.928.183-1.255.797l-1.49 2.811v-2.496c0-.745-.353-1.111-1.007-1.111s-.928.222-1.255.85l-1.412 2.757v-2.47c0-.797-.327-1.137-1.124-1.137H.954C.34 8.895 0 9.183 0 9.706s.327.837.928.837h.667v3.15c0 .889.601 1.412 1.464 1.412s1.255-.34 1.686-1.137l.941-1.765v1.49c0 .876.575 1.412 1.451 1.412s1.203-.301 1.699-1.137l2.17-3.66c.471-.798.144-1.413-.901-1.413zm4.078 0c-1.778 0-3.124 1.321-3.124 3.112s1.359 3.098 3.124 3.098 3.111-1.32 3.124-3.098c0-1.791-1.359-3.112-3.124-3.112m0 4.301c-.667 0-1.124-.497-1.124-1.19s.458-1.203 1.124-1.203 1.124.51 1.124 1.203-.444 1.19-1.124 1.19m6.68-4.301c-1.765 0-3.124 1.32-3.124 3.111s1.359 3.098 3.124 3.098S24 13.784 24 12.006s-1.359-3.111-3.124-3.111m0 4.301c-.68 0-1.111-.497-1.111-1.19s.444-1.203 1.111-1.203S22 11.313 22 12.006s-.444 1.19-1.124 1.19",
      },
    ],
  },
  operations: [
    {
      name: "orders",
      method: "GET",
      url: `${SITE}/wp-json/wc/v3/orders`,
      query: "status modified_after dates_are_gmt orderby order per_page page _fields".split(" "),
      effect: "read",
      seconds: 60, // a small shop on shared hosting can be slow
    },
  ],
  site: "site",
  keys: [
    {
      name: "signingSecret",
      label: "Secret",
      hint: "The same one you typed in WooCommerce. It proves that an order is really from your shop.",
    },
    {
      name: "site",
      label: "Your shop's address",
      hint: "Optional, with the two keys below. Such as myshop.com, exactly as your browser shows it.",
      opens: "lookups",
      plain: true,
    },
    {
      name: "key",
      label: "Consumer key",
      hint: "Optional. It lets us check for orders we missed. Choose Read when you make it.",
      starts: "ck_",
      opens: "lookups",
    },
    {
      name: "secret",
      label: "Consumer secret",
      hint: "Optional. It is shown once, next to the consumer key.",
      starts: "cs_",
      opens: "lookups",
    },
  ],
  steps: [
    "In WordPress, open WooCommerce, then Settings, Advanced, Webhooks, and press Add webhook.",
    "Status: Active. Topic: Order created. Delivery URL: the address from step 1.",
    "Secret: make up a long one, with letters and numbers only. Use the same one in step 3.",
    "Save it. Then add a second webhook in the same way, with the topic Order updated.",
    "We also suggest this: under Advanced, REST API, add a key with the permission Read, and paste it in step 3. It helps us find missed orders.",
  ],
  limits: [
    "We do not add orders from before you connected your shop.",
    "We do not add an order if the customer did not finish the checkout.",
    "Even if your shop says an order is paid, we show it as unpaid until we see the money.",
    "WooCommerce stops sending if it fails too many times. With the optional keys, we still find those orders within the hour.",
  ],

  hello: (raw) => /^webhook_id=\d{1,20}$/.test(Buffer.from(raw.subarray(0, 64)).toString().trim()),

  verify(raw, headers, { signingSecret = "" }) {
    if (!signingSecret) return false;
    const given = Buffer.from(headers.get("x-wc-webhook-signature") ?? "", "base64");
    const right = createHmac("sha256", signingSecret).update(raw).digest();
    return given.length === right.length && timingSafeEqual(given, right);
  },

  translate(raw, _, arrived) {
    let read: unknown;
    try {
      read = JSON.parse(Buffer.from(raw).toString());
    } catch {
      return problem("it is not in a form we can read");
    }
    const order = orderFrom(fields(read), arrived);
    return typeof order === "string"
      ? problem(order)
      : { reports: [], orders: [order], problems: [] };
  },

  async check(call, secrets) {
    await page(call, secrets, { per_page: "1" });
  },

  async fetch(call, secrets, since) {
    const found: Uint8Array[] = [];
    for (let at = 1; at <= MOST_PAGES; at++) {
      const orders = await page(call, secrets, {
        status: "any",
        modified_after: since.toISOString().slice(0, 19),
        dates_are_gmt: "true",
        // By number, so that an order that changes meanwhile does not move to another page.
        ...{ orderby: "id", order: "asc" },
        ...{ per_page: String(FULL), page: String(at) },
        _fields: KEPT.join(","),
      });
      for (const order of orders) {
        const kept = only(order, KEPT);
        for (const name of ["line_items", "shipping_lines", "fee_lines"])
          kept[name] = list(order[name]).map((one) => only(one, LINE));
        kept.refunds = list(order.refunds).map((one) => only(one, ["total"]));
        kept.billing = only(fields(order.billing), WHO);
        found.push(new Uint8Array(Buffer.from(JSON.stringify(kept))));
      }
      if (orders.length < FULL) return found;
    }
    throw new NotAnswered("strange");
  },
};
export default connector;
