import { createHmac } from "node:crypto";
import type { Samples } from "../../src/connections/samples.ts";

/** Made up, in the shape of the example on Moniepoint's own page. See guide.md. */
const customer = { customerPhone: null, narration: "TRANSF", customerName: "ADA OBI" };
const data = {
  businessId: 10,
  businessOwnerId: 100,
  terminalSerial: "TEST",
  amount: 500050,
  transactionReference: "PUR|2MADEUP|1838496858930533333120",
  merchantReference: null,
  retrievalReferenceNumber: "",
  transactionTime: "2026/08/04 09:49:25",
  transactionType: "POS_TRANSFER",
  transactionStatus: "COMPLETED",
  responseCode: "20000",
  responseMessage: "APPROVED",
  customFields: {},
  metaData: JSON.stringify({ ...customer, customerAccountNumber: "******4058" }),
  narration: "TWO BAGS",
};
const write = (eventType: string, change: object = {}) =>
  JSON.stringify({
    eventId: "7a35b4d4-f985-4c14-846a-173af3fa677c",
    eventType,
    subject: { domain: "CHANNELS", resource: "business", resourceId: "10" },
    data: { ...data, ...change },
    createdAt: "2026-08-04T09:55:55.210365017",
  });
const TRANSFER = "V1_POS_TRANSFER_TRANSACTION";
const CARD = "V1_POS_PURCHASE_TRANSACTION";

const transfer = {
  record: data.transactionReference,
  kind: "payment",
  shown: "5,000.50",
  at: Date.UTC(2026, 7, 4, 8, 49, 25), // no zone is written, and it is Nigerian time
  payer: "ADA OBI",
  words: "TWO BAGS",
} as const;

const samples: Samples = {
  secrets: { webhookSecret: "made-up-webhook-secret" },
  neverGives: ["fee", "reversal"],
  sign: (body, { webhookSecret = "" }) => {
    const [id, time] = ["b15ec58f-fa1f-4abb-8329-efaef8aa2bef", "1785833755210"];
    return {
      "moniepoint-webhook-id": id,
      "moniepoint-webhook-timestamp": time,
      "moniepoint-webhook-signature": createHmac("sha256", webhookSecret)
        .update(`${id}__${time}__${body}`)
        .digest("base64"),
    };
  },
  tells: ({ number, time, who, naira }) =>
    write(TRANSFER, {
      amount: naira * 100,
      transactionReference: number,
      transactionTime: `${time.replaceAll("-", "/")}:00`,
      metaData: JSON.stringify({ ...customer, customerName: who.toUpperCase() }),
      narration: "MADE UP",
    }),
  messages: [
    { what: "a transfer to the POS", body: write(TRANSFER), means: [transfer] },
    {
      what: "a card payment, spelt as in the list of fields",
      body: write(CARD, {
        transactionStatus: "APPROVED",
        responseCode: "00",
        transactionTime: "2024-10-10T09:32:57.916+0100",
        retrievalReferenceNumber: "241010093257",
        metaData: null,
        narration: null,
      }),
      means: [
        {
          record: data.transactionReference,
          kind: "payment",
          shown: "5,000.50",
          at: Date.UTC(2024, 9, 10, 8, 32, 57),
          references: [{ scheme: "rrn", value: "241010093257" }],
        },
      ],
    },
    {
      what: "still in progress",
      body: write(TRANSFER, { transactionStatus: "PENDING", responseCode: "09" }),
      means: [],
    },
    {
      what: "not enough money on the card",
      body: write(CARD, { transactionStatus: "FAILED", responseCode: "51" }),
      means: [],
    },
    { what: "a cash withdrawal", body: write("V1_POS_WITHDRAWAL_TRANSACTION"), means: [] },
    { what: "airtime sold", body: write("V1_POS_AIRTIME_TRANSACTION"), means: [] },
    { what: "a bill paid", body: write("V1_POS_BILL_PAYMENT_TRANSACTION"), means: [] },
    { what: "a transfer that may be going out", body: write("V1_TRANSFER_TRANSACTION"), means: [] },
  ],
};
export default samples;
