import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";

const secrets = { signingKey: "made-up-signing-key", apiKey: "made-up-api-key" };
const paid = {
  id: "EX-1",
  status: "paid",
  amount: 5000.5,
  fee: 25,
  paid_at: "2026-12-01T09:00:00Z",
  session: "000013261201090000",
  payer: "ADA OBI",
};
const at = Date.UTC(2026, 11, 1, 9);
const references = [{ scheme: "nip-session", value: "000013261201090000" }];
const payment = {
  record: "EX-1",
  kind: "payment",
  shown: "5,000.50",
  fee: "25.00",
  at,
  references,
  payer: "ADA OBI",
} as const;

const samples: Samples = {
  secrets,
  sign: (body) => ({
    "x-example-signature": createHmac("sha256", secrets.signingKey).update(body).digest("hex"),
  }),
  messages: [
    { what: "a payment", body: JSON.stringify(paid), means: [payment] },
    { what: "not finished yet", body: JSON.stringify({ ...paid, status: "pending" }), means: [] },
    {
      what: "money sent back",
      body: JSON.stringify({ ...paid, status: "reversed" }),
      means: [{ ...payment, kind: "reversal" }],
    },
  ],
  answers: { list: JSON.stringify([paid]) },
  fetched: [payment],
};
export default samples;
