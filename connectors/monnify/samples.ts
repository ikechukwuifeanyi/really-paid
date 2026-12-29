import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";

/** Made up, in the shapes Monnify describes. See guide.md. */
const REFERENCE = "MNFY|85|20261201104500|000021";
const SESSION = "090405261201104412345678901234";
const sale = {
  product: { reference: "INV-12", type: "RESERVED_ACCOUNT" },
  transactionReference: REFERENCE,
  paymentReference: "INV-12",
  paidOn: "2026-12-01 10:45:00.0",
  paymentDescription: "Order 12",
  metaData: {},
  paymentSourceInformation: [
    {
      bankCode: "50515",
      amountPaid: 10000.5,
      accountName: "ADA OBI",
      sessionId: SESSION,
      accountNumber: "0123456789",
    },
  ],
  destinationAccountInformation: { bankCode: "035", bankName: "Wema", accountNumber: "7023576853" },
  amountPaid: 10000.5,
  totalPayable: 10000.5,
  cardDetails: {},
  paymentMethod: "ACCOUNT_TRANSFER",
  currency: "NGN",
  settlementAmount: "9825.50",
  paymentStatus: "PAID",
  customer: { name: "Ada", email: "ada@example.com" },
};
const back = {
  merchantReason: "One of two returned",
  transactionReference: REFERENCE,
  completedOn: "02/12/2026 4:24:05 PM",
  refundStatus: "COMPLETED",
  customerNote: "Refund",
  createdOn: "02/12/2026 4:23:37 PM",
  refundReference: "refund-1",
  refundAmount: 3000.5,
};
const lump = {
  amount: "9825.50",
  settlementTime: "02/12/2026 02:29:00 AM",
  settlementReference: "LB8HMADEUP",
  destinationAccountNumber: "6000000249",
  destinationBankName: "Fidelity Bank",
  destinationAccountName: "Made Up Shop",
  transactionsCount: 1,
  transactions: [{ transactionReference: REFERENCE, amountPaid: "10000.50", currency: "NGN" }],
};
const write = (eventType: string, eventData: object) => JSON.stringify({ eventType, eventData });
const reversal = {
  record: REFERENCE,
  kind: "reversal",
  part: "refund-1",
  shown: "3,000.50",
  at: Date.UTC(2026, 11, 2, 15, 24, 5),
} as const;

const samples: Samples = {
  secrets: { secretKey: "made-up-secret-key" },
  sign: (body, { secretKey = "" }) => ({
    "monnify-signature": createHmac("sha512", secretKey).update(body).digest("hex"),
  }),
  messages: [
    {
      what: "a transfer",
      body: write("SUCCESSFUL_TRANSACTION", sale),
      means: [
        {
          record: REFERENCE,
          kind: "payment",
          shown: "10,000.50",
          fee: "175.00",
          at: Date.UTC(2026, 11, 1, 9, 45),
          references: [{ scheme: "nip-session", value: SESSION }],
          payer: "ADA OBI",
          account: "7023576853",
          words: "Order 12",
        },
      ],
    },
    {
      what: "cash paid to an agent, with the date the other way Monnify writes it",
      body: write("SUCCESSFUL_TRANSACTION", {
        ...sale,
        transactionReference: "MNFY|76|20261201151357|000252",
        paidOn: "01/12/2026 3:13:57 PM",
        paymentSourceInformation: {},
        destinationAccountInformation: {},
        amountPaid: 15000,
        settlementAmount: 14990,
        paymentMethod: "CASH",
      }),
      means: [
        {
          record: "MNFY|76|20261201151357|000252",
          kind: "payment",
          shown: "15,000",
          fee: "10",
          at: Date.UTC(2026, 11, 1, 14, 13, 57),
          payer: "Ada",
          words: "Order 12",
        },
      ],
    },
    { what: "part of it sent back", body: write("SUCCESSFUL_REFUND", back), means: [reversal] },
    {
      what: "another part sent back",
      body: write("SUCCESSFUL_REFUND", { ...back, refundReference: "refund-2" }),
      means: [{ ...reversal, part: "refund-2" }],
    },
    {
      what: "a refund that failed",
      body: write("FAILED_REFUND", { ...back, refundStatus: "FAILED" }),
      means: [],
    },
    {
      what: "a lump sum, with what it was made of",
      body: write("SETTLEMENT", lump),
      means: [
        {
          record: "LB8HMADEUP",
          kind: "settlement",
          shown: "9,825.50",
          at: Date.UTC(2026, 11, 2, 1, 29),
          account: "6000000249",
          includes: [{ kind: "payment", record: REFERENCE, amount: 1000050n }],
        },
      ],
    },
    {
      what: "a payment that Monnify rejected",
      body: write("REJECTED_PAYMENT", { ...sale, amountPaid: undefined, amount: 100 }),
      means: [],
    },
    {
      what: "money the shop sent out",
      body: write("SUCCESSFUL_DISBURSEMENT", { amount: 100, reference: "out-1" }),
      means: [],
    },
  ],
};
export default samples;
