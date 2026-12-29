import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";

/** Made up, in the shapes Squad describes. See guide.md. */
const SESSION = "000001261201104412345678901234";
const sale = {
  amount: 1000050,
  transaction_ref: "SQMADEUP1",
  gateway_ref: "SQMADEUP1_1_18_1",
  transaction_status: "Success",
  email: "ada@example.com",
  merchant_id: "MADEUP",
  currency: "NGN",
  transaction_type: "Card",
  merchant_amount: 988050,
  created_at: "2026-12-01T10:45:38.994",
  meta: {},
  payment_information: { payment_type: "card", pan: "424242******4242|0830", card_type: "verve" },
  is_recurring: false,
};
const event = (change: Partial<typeof sale> = {}) => {
  const Body = { ...sale, ...change };
  return JSON.stringify({ Event: "charge_successful", TransactionRef: Body.transaction_ref, Body });
};
const inflow = {
  transaction_reference: "REF20261201S1_M1_9013151600",
  virtual_account_number: "9013151600",
  principal_amount: "5000.50",
  settled_amount: "4995.50",
  fee_charged: "5.00",
  transaction_date: "2026-12-01T11:29:10+01:00",
  customer_identifier: "ada1",
  transaction_indicator: "C",
  remarks: "Order 13",
  currency: "NGN",
  channel: "virtual-account",
  sender_name: "ADA OBI",
  meta: { freeze_transaction_ref: null, reason_for_frozen_transaction: null },
  session_id: SESSION,
  version: "v3",
};
const { version: _, session_id: __, ...older } = inflow;
const paid = {
  record: "REF20261201S1_M1_9013151600",
  kind: "payment",
  shown: "5,000.50",
  fee: "5.00",
  at: Date.UTC(2026, 11, 1, 10, 29, 10),
  references: [{ scheme: "nip-session", value: SESSION }],
  payer: "ADA OBI",
  account: "9013151600",
  words: "Order 13",
} as const;

const samples: Samples = {
  secrets: { secretKey: "made-up-secret-key" },
  sign: (body, { secretKey = "" }) => {
    const hash = (words: string) => createHmac("sha512", secretKey).update(words).digest("hex");
    const m = JSON.parse(body);
    if (m.Event) return { "x-squad-encrypted-body": hash(body).toUpperCase() };
    if (!m.version) return { "x-squad-signature": hash(body) };
    const names = "transaction_reference virtual_account_number currency principal_amount".split(
      " ",
    );
    const six = [...names, "settled_amount", "customer_identifier"].map((name) => m[name]);
    return { "x-squad-signature": hash(six.join("|")) };
  },
  neverGives: ["reversal"],
  messages: [
    {
      what: "a card payment, with a time that names no zone",
      body: event(),
      means: [
        {
          record: "SQMADEUP1",
          kind: "payment",
          shown: "10,000.50",
          fee: "120.00",
          at: [Date.UTC(2026, 11, 1, 8, 45, 38), Date.UTC(2026, 11, 1, 10, 45, 38)],
        },
      ],
    },
    {
      what: "a USSD payment, with a time that names its zone",
      body: event({
        transaction_ref: "SQMADEUP2",
        transaction_type: "MerchantUssd",
        merchant_amount: 990050,
        created_at: "2026-12-01T16:21:52.8850061+00:00",
      }),
      means: [
        {
          record: "SQMADEUP2",
          kind: "payment",
          shown: "10,000.50",
          fee: "100",
          at: Date.UTC(2026, 11, 1, 16, 21, 52),
        },
      ],
    },
    {
      what: "a transfer to an account made for one customer",
      body: JSON.stringify(inflow),
      means: [{ ...paid, references: [...paid.references] }],
    },
    {
      what: "the same in the older form",
      body: JSON.stringify({ ...older, transaction_reference: "REF2026120110_1" }),
      means: [{ ...paid, record: "REF2026120110_1", references: [] }],
    },
    {
      what: "money that Squad holds back",
      body: JSON.stringify({ ...inflow, meta: { freeze_transaction_ref: "HELD-1" } }),
      means: [],
    },
    { what: "a payment that failed", body: event({ transaction_status: "Failed" }), means: [] },
  ],
};
export default samples;
