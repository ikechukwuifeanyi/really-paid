import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";

/** Made up, in the shapes Nomba describes. See guide.md. */
const SESSION = "100004261201102153151612345678";
const merchant = { walletId: "made-up-wallet", walletBalance: 539.4, userId: "made-up-user" };
const transfer = {
  aliasAccountNumber: "9679130245",
  fee: 50.05,
  sessionId: SESSION,
  type: "vact_transfer",
  transactionId: "API-VACT_TRA-MADE-UP-1",
  aliasAccountName: "Shop/Made Up Shop",
  responseCode: "",
  originatingFrom: "api",
  transactionAmount: 10000.5,
  narration: "Order 12",
  time: "2026-12-01T09:21:56Z",
  aliasAccountType: "VIRTUAL",
};
const card = {
  fee: 125,
  type: "purchase",
  transactionId: "POS-PURCHASE-MADE-UP-2",
  responseCode: "null",
  originatingFrom: "pos",
  rrn: "261201102345",
  cardIssuer: "VERVE",
  transactionAmount: 25000,
  time: "2026-12-01T09:30:00Z",
};
const online = {
  fee: 2.8,
  type: "online_checkout",
  transactionId: "WEB-ONLINE_C-MADE-UP-3",
  responseCode: "",
  originatingFrom: "web",
  transactionAmount: 202.8,
  time: "2026-12-01T09:40:00Z",
};
const write = (event_type: string, transaction: object, more: object = {}) =>
  JSON.stringify({
    event_type,
    requestId: "made-up-request",
    data: { merchant, terminal: {}, transaction, customer: {}, ...more },
  });

const samples: Samples = {
  secrets: { signatureKey: "a-made-up-signature-key" },
  sign: (body, { signatureKey = "" }, now) => {
    const { event_type, requestId, data } = JSON.parse(body);
    const { merchant: shop, transaction: t } = data;
    const time = new Date(now).toISOString();
    const code = t.responseCode === "null" ? "" : t.responseCode;
    const parts = [event_type, requestId, shop.userId, shop.walletId];
    const all = [...parts, t.transactionId, t.type, t.time, code, time].join(":");
    return {
      "nomba-signature": createHmac("sha256", signatureKey).update(all).digest("base64"),
      "nomba-signature-algorithm": "HmacSHA256",
      "nomba-signature-version": "1.0.0",
      "nomba-timestamp": time,
    };
  },
  messages: [
    {
      what: "a transfer to the shop's own account at Nomba",
      body: write("payment_success", transfer, { customer: { senderName: "ADA OBI" } }),
      means: [
        {
          record: "API-VACT_TRA-MADE-UP-1",
          kind: "payment",
          shown: "10,000.50",
          fee: "50.05",
          at: Date.UTC(2026, 11, 1, 9, 21, 56),
          references: [{ scheme: "nip-session", value: SESSION }],
          payer: "ADA OBI",
          account: "9679130245",
          words: "Order 12",
        },
      ],
    },
    {
      what: "a card at the POS",
      body: write("payment_success", card),
      means: [
        {
          record: "POS-PURCHASE-MADE-UP-2",
          kind: "payment",
          shown: "25,000",
          fee: "125",
          at: Date.UTC(2026, 11, 1, 9, 30),
          references: [{ scheme: "rrn", value: "261201102345" }],
        },
      ],
    },
    {
      what: "a payment on the website",
      body: write("payment_success", online, { order: { amount: 202.8, currency: "NGN" } }),
      means: [
        {
          record: "WEB-ONLINE_C-MADE-UP-3",
          kind: "payment",
          shown: "202.80",
          fee: "2.80",
          at: Date.UTC(2026, 11, 1, 9, 40),
        },
      ],
    },
    {
      what: "the card payment reversed",
      body: write("payment_reversal", { ...card, fee: 0, time: "2026-12-01T10:15:07Z" }),
      means: [
        {
          record: "POS-PURCHASE-MADE-UP-2",
          kind: "reversal",
          shown: "25,000",
          at: Date.UTC(2026, 11, 1, 10, 15, 7),
        },
      ],
    },
    {
      what: "a card that was refused",
      body: write("payment_failed", { ...card, responseCode: "51" }),
      means: [],
    },
    {
      what: "cash taken out at the POS",
      body: write("payment_success", { ...card, type: "withdrawal" }),
      means: [],
    },
    {
      what: "money the shop sent out",
      body: write("payout_success", { ...transfer, type: "transfer" }),
      means: [],
    },
  ],
};
export default samples;
