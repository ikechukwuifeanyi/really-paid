import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";

/** Made up, in the shape OPay describes. See guide.md. */
const sale = {
  amount: "1000050",
  channel: "Web",
  country: "NG",
  currency: "NGN",
  displayedFailure: "",
  fee: "15001",
  feeCurrency: "NGN",
  instrumentType: "BankCard",
  reference: "shop-12",
  refunded: false,
  status: "SUCCESS",
  timestamp: "2026-12-01T09:20:46Z",
  token: "261201145660712931829",
  transactionId: "261201145660712931829",
  updated_at: "2026-12-01T10:20:46Z",
};
/** The signature travels inside the message, not in a header, so each sample is written with its own. */
const KEY = "a-made-up-private-key";
const words = (p: typeof sale) =>
  `{Amount:"${p.amount}",Currency:"${p.currency}",Reference:"${p.reference}",Refunded:${p.refunded ? "t" : "f"},Status:"${p.status}",Timestamp:"${p.timestamp}",Token:"${p.token}",TransactionID:"${p.transactionId}"}`;
const write = (change: Partial<typeof sale> = {}) => {
  const payload = { ...sale, ...change };
  const sha512 = createHmac("sha3-512", KEY).update(words(payload)).digest("hex");
  return JSON.stringify({ payload, sha512, type: "transaction-status" });
};

const samples: Samples = {
  secrets: { privateKey: KEY },
  sign: () => ({}),
  neverGives: ["fee", "reversal"],
  messages: [
    {
      what: "a card payment",
      body: write(),
      means: [
        {
          record: "261201145660712931829",
          kind: "payment",
          shown: "10,000.50",
          at: Date.UTC(2026, 11, 1, 9, 20, 46),
          words: "Order number shop-12",
        },
      ],
    },
    { what: "a payment that failed", body: write({ status: "FAIL" }), means: [] },
    { what: "a payment that is still open", body: write({ status: "PENDING" }), means: [] },
    { what: "a payment sent back", body: write({ refunded: true }), means: [] },
  ],
};
export default samples;
