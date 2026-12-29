import type { Samples } from "../../src/connections/samples.ts";

/** Made up, in the shape Kuda describes. See guide.md. */
const SESSION = "000014261201104412345678901234";
const transfer = {
  eventType: "Transaction.Notification",
  amount: 1000050,
  transactionDate: "2026-12-01T10:45:12",
  transactionReference: "261201609730",
  accountName: "Made Up Shop",
  accountNumber: "2050000000",
  narrations: "Order 12",
  transactionType: "Credit",
  senderName: "Ada Obi",
  senderAccountNumber: "3000000000",
  recipientName: "Made Up Shop",
  instrumentNumber: "ITR-123",
  sessionId: SESSION,
  clientRequestRef: null,
  transactionScope: "inward",
  originalAmount: 1000050,
};
const write = (change: object = {}) => JSON.stringify({ ...transfer, ...change });

const samples: Samples = {
  secrets: { username: "made-up-user", password: "made-up-password" },
  sign: (_body, { username = "", password = "" }) => ({
    username,
    password: Buffer.from(password).toString("base64"),
  }),
  neverGives: ["fee", "reversal"],
  messages: [
    {
      what: "a transfer from another bank",
      body: write(),
      means: [
        {
          record: "261201609730",
          kind: "payment",
          shown: "10,000.50",
          at: Date.UTC(2026, 11, 1, 9, 45, 12),
          references: [{ scheme: "nip-session", value: SESSION }],
          payer: "Ada Obi",
          account: "2050000000",
          words: "Order 12",
        },
      ],
    },
    {
      what: "a transfer inside Kuda, with only its day",
      body: write({
        transactionReference: "261201609731",
        transactionDate: "2026-12-01T00:00:00",
        amount: 36000,
        sessionId: undefined,
        sessionID: null,
      }),
      means: [
        {
          record: "261201609731",
          kind: "payment",
          shown: "360",
          at: [Date.UTC(2026, 10, 30, 23), Date.UTC(2026, 11, 1, 23) - 1],
          payer: "Ada Obi",
          account: "2050000000",
          words: "Order 12",
        },
      ],
    },
    {
      what: "money the shop sent out",
      body: write({ transactionType: "Debit", transactionScope: "outward" }),
      means: [],
    },
    { what: "a reversal", body: write({ transactionType: "Reversal" }), means: [] },
    {
      what: "a card settlement",
      body: write({ transactionScope: "card settlement" }),
      means: [],
    },
    {
      what: "a bill the shop paid",
      body: JSON.stringify({ eventType: "Bill.Transaction", BillRequestRef: "BILL-MADE-UP" }),
      means: [],
    },
  ],
};
export default samples;
