import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";

/** Made up, in the shapes Flutterwave describes. See guide.md. */
const SESSION = "100004261201104412345678901234";
const sale = {
  id: 285959875,
  tx_ref: "Links-12",
  flw_ref: "MADEUP/FLW270177170",
  amount: 10000.5,
  currency: "NGN",
  charged_amount: 10000.5,
  app_fee: 140.007,
  merchant_fee: 0,
  processor_response: "Approved",
  narration: "Order 12",
  status: "successful",
  payment_type: "card",
  created_at: "2026-12-01T09:17:04.000Z",
  account_id: 17321,
  customer: { id: 1, name: "Ada Obi", phone_number: null, email: "ada@example.com" },
};
const event = (change: object = {}, more: object = {}) =>
  JSON.stringify({ event: "charge.completed", data: { ...sale, ...change }, ...more });
const back = {
  id: 99025,
  AmountRefunded: 3000.5,
  status: "completed",
  FlwRef: sale.flw_ref,
  destination: "payment_source",
  comments: null,
  createdAt: "2026-12-02T08:35:45.000Z",
  updatedAt: "2026-12-02T08:35:46.000Z",
  TransactionId: 9231836,
};
const newer = {
  data: {
    amount: 2500.5,
    created_datetime: 1796117842.116,
    currency: "NGN",
    customer: { id: "cus_madeup", name: { first: "Ada", last: "Obi" }, email: "ada@example.com" },
    description: null,
    id: "chg_madeup1",
    reference: "order-14",
    status: "succeeded",
  },
  id: "wbk_madeup1",
  timestamp: 1796117884019,
  type: "charge.completed",
};
const newerBack = {
  webhook_id: "whk_madeup2",
  timestamp: 1796204284019,
  type: "refund.completed",
  data: {
    id: "rfd_madeup1",
    amount_refunded: 500.25,
    status: "completed",
    charge_id: "chg_madeup1",
    created_datetime: "2026-12-02T09:44:02Z",
  },
};
const payment = {
  record: sale.flw_ref,
  kind: "payment",
  shown: "10,000.50",
  fee: "140.01",
  at: Date.UTC(2026, 11, 1, 9, 17, 4),
  payer: "Ada Obi",
  words: "Order 12",
} as const;
const reversal = {
  record: sale.flw_ref,
  kind: "reversal",
  part: "99025",
  shown: "3,000.50",
  at: Date.UTC(2026, 11, 2, 8, 35, 45),
} as const;
const answer = (data: object[]) =>
  JSON.stringify({
    status: "success",
    message: "Fetched",
    meta: { page_info: { total: data.length, current_page: 1, total_pages: 1 } },
    data,
  });
const { customer: _, ...listed } = sale;

const samples: Samples = {
  secrets: { secretHash: "a-made-up-secret-hash", secretKey: "made-up-secret-key" },
  sign: (body, { secretHash = "" }): Record<string, string> =>
    JSON.parse(body).type
      ? {
          "flutterwave-signature": createHmac("sha256", secretHash).update(body).digest("base64"),
        }
      : { "verif-hash": secretHash },
  messages: [
    { what: "a card payment", body: event(), means: [payment] },
    {
      what: "a bank transfer, where the customer also paid the fee",
      body: event(
        { id: 9458189, flw_ref: SESSION, charged_amount: 10140.51, payment_type: "bank_transfer" },
        { meta_data: { originatorname: "OBI ADA C", bankname: "Access Bank" } },
      ),
      means: [
        {
          ...payment,
          record: SESSION,
          fee: undefined,
          references: [{ scheme: "nip-session", value: SESSION }],
          payer: "OBI ADA C",
        },
      ],
    },
    { what: "part of it sent back", body: JSON.stringify(back), means: [reversal] },
    {
      what: "another part sent back",
      body: JSON.stringify({ ...back, id: 99026 }),
      means: [{ ...reversal, part: "99026" }],
    },
    {
      what: "a refund that failed",
      body: JSON.stringify({ ...back, status: "failed" }),
      means: [],
    },
    { what: "a payment that failed", body: event({ status: "failed" }), means: [] },
    { what: "a payment in test mode", body: event({ flw_ref: "FLW-MOCK-1" }), means: [] },
    {
      what: "money the shop sent out",
      body: JSON.stringify({
        event: "transfer.completed",
        data: { ...sale, status: "SUCCESSFUL" },
      }),
      means: [],
    },
    {
      what: "a payment to the newer kind of account",
      body: JSON.stringify(newer),
      means: [
        {
          record: "chg_madeup1",
          kind: "payment",
          shown: "2,500.50",
          at: 1796117842116,
          payer: "Ada Obi",
        },
      ],
    },
    {
      what: "part of that sent back",
      body: JSON.stringify(newerBack),
      means: [
        {
          record: "chg_madeup1",
          kind: "reversal",
          part: "rfd_madeup1",
          shown: "500.25",
          at: Date.UTC(2026, 11, 2, 9, 44, 2),
        },
      ],
    },
  ],
  answers: {
    transactions: answer([
      { ...listed, id: "285959875", customer_name: "Ada Obi" },
      { ...listed, id: "2", flw_ref: "N/A", status: "pending" },
    ]),
    refunds: answer([
      {
        id: 99025,
        amount_refunded: 3000.5,
        status: "completed-mpgs",
        flw_ref: sale.flw_ref,
        created_at: "2026-12-02T08:35:45.000Z",
        transaction_id: 9231836,
      },
      { id: 99027, amount_refunded: 1, status: "processing", flw_ref: sale.flw_ref },
    ]),
  },
  fetched: [payment, reversal],
};
export default samples;
