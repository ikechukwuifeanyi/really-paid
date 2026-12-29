import { createHmac, timingSafeEqual } from "node:crypto";
import type { Connector, Translation } from "../../src/connections/contract.ts";
import { readWhen } from "../../src/core/when.ts";

/** The parts we use of the message described in guide.md. Nothing in it is trusted to be there. */
type Message = { eventType?: unknown; data?: Record<string, unknown> };

/** Money a customer paid the shop. The page describes only these two clearly enough to count. */
const SALES = new Set(["V1_POS_PURCHASE_TRANSACTION", "V1_POS_TRANSFER_TRANSACTION"]);
/** Money going out, or an agent's service. These are never a customer paying for goods. */
const NOT_SALES = new Set([
  "V1_POS_WITHDRAWAL_TRANSACTION",
  "V1_POS_AIRTIME_TRANSACTION",
  "V1_POS_BILL_PAYMENT_TRANSACTION",
  "V1_POS_DATA_PURCHASE_TRANSACTION",
  "V1_POS_DATA_PURCHASE",
]);

const FINISHED = new Set(["COMPLETED", "APPROVED"]);
const APPROVED = new Set(["00", "11", "16", "20000"]); // the page's example says 20000, its list 00
const ONLY_PART = new Set(["10", "32"]);
const IN_PROGRESS = "09";

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string): Translation => ({ reports: [], problems: [{ why }] });
const text = (value: unknown, longest = 200) =>
  typeof value === "string"
    ? value
        .replaceAll(/\p{Cc}+/gu, " ")
        .trim()
        .slice(0, longest)
        .trim() || undefined
    : undefined;

/** Did the money arrive? Its status and its code must agree, because only one may be right. */
function finished(data: Record<string, unknown>): true | Translation {
  const status = text(data.transactionStatus)?.toUpperCase() ?? "";
  const code = text(data.responseCode) ?? "";
  if (status === "PENDING" || code === IN_PROGRESS) return nothing;
  if (ONLY_PART.has(code))
    return problem("only part of it was approved, and it does not say how much");
  if (FINISHED.has(status) && APPROVED.has(code)) return true;
  if (!FINISHED.has(status) && /^\d\d$/.test(code) && !APPROVED.has(code)) return nothing; // it failed
  return problem("its status and its code do not agree on whether it was paid");
}

/** The customer's details are JSON written inside a text field. Losing them loses no money. */
function payerIn(data: Record<string, unknown>) {
  try {
    return text(JSON.parse(String(data.metaData))?.customerName);
  } catch {
    return undefined;
  }
}

const connector: Connector = {
  name: "moniepoint",
  title: "Moniepoint POS",
  gives: "Card payments and transfers at your counter, as soon as the POS has taken them.",
  // From moniepoint.com/logo-icon.svg on 23 December 2026.
  logo: {
    size: [154, 153],
    shapes: [
      {
        fill: "#0357ee",
        path: "M77.27,152.98h-.55c-35.69-.09-59.61-7.49-64.57-12.06C6.9,136.26,0,112.13,0,76.49S6.9,16.72,12.14,12.06C17.11,7.49,41.12.09,76.72,0h.55c35.69.09,59.61,7.49,64.57,12.06,5.24,4.66,12.14,28.88,12.14,64.43s-6.9,59.77-12.14,64.43c-4.97,4.66-28.89,12.06-64.57,12.06Z",
      },
      {
        fill: "#fff",
        path: "M111.19,80.89l-2.87-34.55h-17.31s-13.19,26.6-14.35,30.22h-.18l-13.9-30.22h-17.4l-2.87,29.96-2.42,30.4h10.58c4.57,0,6.37-1.94,6.73-6.72,0,0,1.8-27.84,1.53-31.9h.18l.54,1.86c.72,2.47,10.58,26.24,10.58,26.24h13.01s9.87-23.42,11.12-28.1h.18l1.53,31.9c.36,4.77,2.24,6.72,6.73,6.72h10.58l-1.97-25.8h0Z",
      },
    ],
  },
  operations: [],
  keys: [
    {
      name: "webhookSecret",
      label: "Webhook secret",
      hint: "Moniepoint shows it once, when you save the subscription. It can't move money.",
    },
  ],
  steps: [
    "Sign in to Moniepoint on the web, choose your business, then open Settings.",
    "Open POS Terminal Configuration, then POS Terminal Features, and turn on ERP Integration.",
    "Open POS App Developers, then Webhooks, then New Subscription.",
    "Paste the private address. Choose only Purchase and POS Transfer.",
    "Save, and copy the secret at once. Moniepoint will not show it again.",
  ],
  limits: [
    "If someone sends money to your Moniepoint account number, not through the POS, we may not see it. Add that account's statement too.",
    "It does not show fees, or money that was sent back.",
    "If Moniepoint fails to send a payment, we can't check for it later. Your bank statement will show it.",
  ],

  verify(raw, headers, { webhookSecret = "" }) {
    const [id, time] = [
      headers.get("moniepoint-webhook-id"),
      headers.get("moniepoint-webhook-timestamp"),
    ];
    // An empty key would accept anything signed with nothing.
    if (!webhookSecret || !id || !time) return false;
    const given = Buffer.from(headers.get("moniepoint-webhook-signature") ?? "", "base64");
    const right = createHmac("sha256", webhookSecret)
      .update(`${id}__${time}__`)
      .update(raw)
      .digest();
    return given.length === right.length && timingSafeEqual(given, right);
  },

  translate(raw) {
    let message: Message | null;
    try {
      message = JSON.parse(Buffer.from(raw).toString("utf8"));
    } catch {
      return problem("it is not in the form Moniepoint uses");
    }
    const { eventType, data } = message ?? {};
    if (typeof eventType !== "string" || typeof data !== "object" || data === null)
      return problem("it is not a payment message");
    if (NOT_SALES.has(eventType)) return nothing;
    if (!SALES.has(eventType))
      return problem(
        "it is a kind of message we don't count, because it may not be a customer paying",
      );

    const done = finished(data);
    if (done !== true) return done;
    const record = text(data.transactionReference);
    if (!record) return problem("it has no payment number, so we might count it twice");
    if (!Number.isSafeInteger(data.amount) || Number(data.amount) <= 0)
      return problem("its amount is missing or not clear");
    const when = readWhen(text(data.transactionTime) ?? "");
    if (!when) return problem("its date is missing or not clear");
    const number = text(data.retrievalReferenceNumber);
    return {
      reports: [
        {
          record,
          kind: "payment",
          amount: BigInt(Number(data.amount)), // kobo, by the page. See guide.md
          currency: "NGN", // the message names none, and the terminals take only naira
          ...when,
          references: number ? [{ scheme: "rrn", value: number }] : [],
          // customerAccountNumber is the payer's own account, so it is not where the money went.
          payer: payerIn(data),
          words: text(data.narration, 300),
        },
      ],
      problems: [],
    };
  },
};
export default connector;
