import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";
import type { Incoming } from "../../src/core/arriving.ts";

/** Made up, in the shape WooCommerce describes. See guide.md. */
const order = {
  id: 727,
  parent_id: 0,
  number: "727",
  order_key: "wc_order_madeup",
  status: "on-hold",
  currency: "NGN",
  date_created: "2026-12-01T10:00:00",
  date_created_gmt: "2026-12-01T09:00:00",
  date_modified: "2026-12-01T10:00:05",
  date_modified_gmt: "2026-12-01T09:00:05",
  discount_total: "0.00",
  total: "173501.50",
  total_tax: "0.00",
  prices_include_tax: false,
  customer_note: "Please call first",
  billing: {
    ...{ first_name: "Ada", last_name: "Obi", company: "", address_1: "1 Made-up Street" },
    ...{ city: "Lagos", country: "NG", email: "ada@example.com", phone: "0800 000 0000" },
  },
  payment_method: "bacs",
  payment_method_title: "Direct bank transfer",
  transaction_id: "",
  line_items: [
    {
      ...{ id: 315, name: "Rice, 50 kg", quantity: 2, subtotal: "170001.50", total: "170001.50" },
      ...{ total_tax: "0.00", sku: "RICE50", price: 85000.75 },
    },
  ],
  shipping_lines: [
    { id: 317, method_title: "Lagos delivery", total: "3500.00", total_tax: "0.00" },
  ],
  fee_lines: [],
  coupon_lines: [],
  refunds: [],
};
const later = { date_modified_gmt: "2026-12-01T11:30:00", date_modified: "2026-12-01T12:30:00" };
const means = {
  ...{ record: "727", number: "727", currency: "NGN", total: "173501.50" },
  placed: Date.UTC(2026, 11, 1, 9),
  changed: Date.UTC(2026, 11, 1, 9, 0, 5),
  state: "open",
  typed: {
    customer: "Ada Obi",
    note: "Please call first\nPhone: 0800 000 0000\nChose to pay by: Direct bank transfer",
    lines: [
      { what: "Rice, 50 kg", quantity: "2", price: "85000.75" },
      { what: "Delivery: Lagos delivery", quantity: "1", price: "3500" },
    ],
  },
} satisfies Incoming;
const changed = Date.UTC(2026, 11, 1, 11, 30);

const samples: Samples = {
  secrets: {
    ...{ signingSecret: "madeupsigningsecret1", site: "shop.example" },
    ...{ key: "ck_madeup", secret: "cs_madeup" },
  },
  sign: (body, { signingSecret = "" }) => ({
    "x-wc-webhook-signature": createHmac("sha256", signingSecret).update(body).digest("base64"),
  }),
  messages: [
    {
      what: "placed, to be paid by transfer",
      body: JSON.stringify(order),
      means: [],
      orders: [means],
    },
    {
      what: "a discount and tax that don't divide evenly",
      body: JSON.stringify({
        ...{ ...order, id: 728, number: "A-728", total: "1000.01", customer_note: "" },
        ...{ status: "processing", transaction_id: "madeup_ref_1", shipping_lines: [] },
        line_items: [{ name: "Soap", quantity: 3, total: "930.24", total_tax: "69.77" }],
      }),
      means: [],
      orders: [
        {
          ...{ ...means, record: "728", number: "A-728", total: "1000.01" },
          reference: "madeup_ref_1",
          typed: {
            customer: "Ada Obi",
            note: "Phone: 0800 000 0000\nChose to pay by: Direct bank transfer",
            lines: [{ what: "3 × Soap", quantity: "1", price: "1000.01" }],
          },
        },
      ],
    },
    {
      what: "part of it was given back",
      body: JSON.stringify({
        ...{ ...order, ...later, status: "completed" },
        refunds: [{ id: 1, reason: "", total: "-3500.00" }],
      }),
      means: [],
      orders: [
        {
          ...{ ...means, changed },
          typed: { ...means.typed, note: `${means.typed.note}\nThe shop says it sent back 3500` },
        },
      ],
    },
    {
      what: "a checkout that is not finished",
      body: JSON.stringify({ ...order, status: "pending" }),
      means: [],
      orders: [{ ...means, state: "unfinished" }],
    },
    {
      what: "cancelled",
      body: JSON.stringify({ ...order, ...later, status: "cancelled" }),
      means: [],
      orders: [{ ...means, changed, state: "closed" }],
    },
  ],
  places: ({ number, at, who, lines }) => {
    const [first_name = "", ...rest] = who.split(" ");
    const time = new Date(at).toISOString().slice(0, 19);
    return JSON.stringify({
      ...{ id: number, number: String(number), status: "on-hold", currency: "NGN" },
      ...{ date_created_gmt: time, date_modified_gmt: time },
      total: String(lines.reduce((sum, { many, naira }) => sum + many * naira, 0)),
      billing: { first_name, last_name: rest.join(" ") },
      payment_method_title: "Direct bank transfer",
      line_items: lines.map(({ what, many, naira }) => ({
        ...{ name: what, quantity: many, total: String(many * naira), total_tax: "0" },
      })),
    });
  },
  answers: { orders: JSON.stringify([order]) },
  fetchedOrders: [means],
};
export default samples;
