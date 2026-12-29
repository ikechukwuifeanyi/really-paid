import { createHmac } from "node:crypto";
import { ARRIVED, type Samples } from "../../src/connections/samples.ts";

/** Made up, in the shape Paystack describes. See guide.md. */
const REFERENCE = "madeup_412829_4b18075d_c7had";
const customer = { first_name: "Ada", last_name: "Obi", email: "ada@example.com" };
const sale = {
  id: 1504248187,
  domain: "live",
  status: "success",
  reference: REFERENCE,
  amount: 1000050,
  gateway_response: "Successful",
  paid_at: "2026-12-01T09:00:00.000Z",
  created_at: "2026-12-01T08:58:10.000Z",
  channel: "card",
  currency: "NGN",
  fees: 25001,
  customer,
  authorization: { channel: "card", sender_name: null },
};
const back = {
  status: "processed",
  transaction_reference: REFERENCE,
  refund_reference: "RF-MADE-UP-1",
  amount: "300050", // as text, as in Paystack's own example
  currency: "NGN",
  processor: "instant-transfer",
  customer,
  integration: 412829,
  domain: "live",
};
const write = (event: string, data: object) => JSON.stringify({ event, data });
const payment = {
  record: REFERENCE,
  kind: "payment",
  shown: "10,000.50",
  fee: "250.01",
  at: Date.UTC(2026, 11, 1, 9),
  payer: "Ada Obi",
} as const;
const reversal = {
  record: REFERENCE,
  kind: "reversal",
  part: "RF-MADE-UP-1",
  shown: "3,000.50",
  at: ARRIVED,
} as const;

const inside = { kind: "payment", record: REFERENCE, amount: 1000050n, fee: 25001n } as const;
const taken = { kind: "reversal", record: REFERENCE, part: "31", amount: 300050n } as const;
/** ₦10,000.50 − ₦250.01 − ₦3,000.50 = ₦6,749.99 */
const lump = {
  id: 3090024,
  domain: "live",
  status: "success",
  currency: "NGN",
  integration: 412829,
  total_amount: 674999,
  effective_amount: 674999,
  total_fees: 25001,
  total_processed: 1000050,
  deductions: null,
  settlement_date: "2026-12-02T00:00:00.000Z",
  settled_by: null,
  createdAt: "2026-12-02T01:04:08.000Z",
  updatedAt: "2026-12-02T08:12:01.000Z",
};
const lumpKept = {
  ...lump,
  payments: [{ reference: REFERENCE, amount: 1000050, fees: 25001 }],
  refunds: [{ id: 31, transaction_reference: REFERENCE, amount: 300050, deducted_amount: 300050 }],
};
const lumpSum = {
  record: "3090024",
  kind: "settlement",
  shown: "6,749.99",
  at: [Date.UTC(2026, 11, 1, 23), Date.UTC(2026, 11, 2, 23) - 1],
  includes: [inside, taken],
} as const;
const listed = {
  id: 31,
  integration: 412829,
  domain: "live",
  transaction: 1504248187,
  dispute: null,
  settlement: 3090024,
  amount: 300050,
  deducted_amount: 300050,
  fully_deducted: 1,
  currency: "NGN",
  status: "processed",
  refunded_at: "2026-12-01T15:00:00.000Z",
  createdAt: "2026-12-01T14:00:00.000Z",
  transaction_reference: REFERENCE,
};
const answer = (data: object[]) =>
  JSON.stringify({ status: true, message: "Found", data, meta: { page: 1, pageCount: 1 } });

const samples: Samples = {
  secrets: { signingSecret: "whsec_made-up", secretKey: "sk_made-up" },
  sign: (body, { signingSecret = "" }, now) => {
    const t = Math.floor(now / 1000);
    const right = createHmac("sha512", signingSecret).update(`${t}.${body}`).digest("hex");
    return { "paystack-signature": `t=${t},v1=whk_3f9a1c2e:${right}` };
  },
  messages: [
    { what: "a card payment", body: write("charge.success", sale), means: [payment] },
    {
      what: "a transfer to an account made for one customer",
      body: write("charge.success", {
        ...sale,
        channel: "dedicated_nuban",
        fees: null,
        authorization: {
          sender_name: "OBI ADA C",
          sender_bank_account_number: "XXXXXX4057",
          receiver_bank_account_number: "9930000000",
          narration: "INVOICE 12",
        },
      }),
      means: [
        {
          record: REFERENCE,
          kind: "payment",
          shown: "10,000.50",
          at: Date.UTC(2026, 11, 1, 9),
          payer: "OBI ADA C",
          account: "9930000000",
          words: "INVOICE 12",
        },
      ],
    },
    { what: "part of it sent back", body: write("refund.processed", back), means: [reversal] },
    {
      what: "another part sent back",
      body: write("refund.processed", { ...back, refund_reference: "RF-MADE-UP-2" }),
      means: [{ ...reversal, part: "RF-MADE-UP-2" }],
    },
    {
      what: "a refund that has only been asked for",
      body: write("refund.pending", { ...back, status: "pending", refund_reference: null }),
      means: [],
    },
    { what: "a refund that failed", body: write("refund.failed", back), means: [] },
    {
      what: "a payment in test mode",
      body: write("charge.success", { ...sale, domain: "test" }),
      means: [],
    },
    { what: "money the shop sent out", body: write("transfer.success", sale), means: [] },
    {
      what: "a lump sum we looked up",
      body: JSON.stringify({ looked_up: "settlement", data: lumpKept }),
      means: [{ ...lumpSum, includes: [...lumpSum.includes] }],
    },
    { what: "a test of the address", body: write("ping", {}), means: [] },
  ],
  answers: {
    payments: answer([sale, { ...sale, id: 2, reference: "never-paid", status: "abandoned" }]),
    refunds: answer([listed, { ...listed, id: 32, status: "pending" }]),
    settlements: answer([lump, { ...lump, id: 3090025, status: "pending" }]),
    settled: answer([sale]),
  },
  fetched: [
    payment,
    { ...reversal, part: "31", at: Date.UTC(2026, 11, 1, 15) },
    { ...lumpSum, includes: [...lumpSum.includes] },
  ],
};
export default samples;
