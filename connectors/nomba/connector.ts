import { createHmac, timingSafeEqual } from "node:crypto";
import type { Connector, Translation } from "../../src/connections/contract.ts";
import { type Fields, fields, naira, parse, sessionIn, text } from "../../src/core/fields.ts";
import { readWhen } from "../../src/core/when.ts";

/** A customer paying: into an account made for the shop, by card at its POS, or on its website. */
const SALES = new Set(["vact_transfer", "purchase", "online_checkout"]);
const NOT_SALES = new Set(["payment_failed", "payout_success", "payout_failed", "payout_refund"]);

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string): Translation => ({ reports: [], problems: [{ why }] });

/** Nomba signs these nine parts, in this order. The amount is not one of them. */
function signed(message: Fields, time: string): string {
  const data = fields(message.data);
  const [merchant, transaction] = [fields(data.merchant), fields(data.transaction)];
  const code = transaction.responseCode;
  return [
    message.event_type,
    message.requestId,
    merchant.userId,
    merchant.walletId,
    transaction.transactionId,
    transaction.type,
    transaction.time,
    String(code).toLowerCase() === "null" ? "" : code,
    time,
  ]
    .map((part) => part ?? "")
    .join(":");
}

const connector: Connector = {
  name: "nomba",
  title: "Nomba",
  gives: "Transfers, card payments at your Nomba POS and online payments, with what was reversed.",
  // Drawn after the icon of nomba.com, on 24 December 2026.
  logo: {
    size: [180, 180],
    shapes: [
      { fill: "#ffcc00", path: "M0,0H180V180H0Z" },
      { fill: "#0d0d0d", path: "M35,37L145,116V143L35,65Z" },
      { fill: "#0d0d0d", path: "M90,58L145,25V51L90,84Z" },
      { fill: "#0d0d0d", path: "M35,129L90,96V122L35,155Z" },
    ],
  },
  operations: [],
  keys: [
    {
      name: "signatureKey",
      label: "Signature key",
      hint: "You make this up yourself when you add the webhook at Nomba. Make it long, and do not use it anywhere else. It can't move money.",
    },
  ],
  steps: [
    "Sign in to Nomba on the web, then open Developer, then Webhook Setup.",
    "Choose Live, and paste the private address as the webhook URL.",
    "As the signature key, make up a long password. Keep it for step 3 here.",
    "Subscribe to Payment Success and Payment Reversal, then save.",
  ],
  limits: [
    "Nomba proves who sent a message, but not that the amount or the sender's name is unchanged.",
    "We do not count withdrawals, bills or money you send out.",
    "If a message does not reach us, we can't check for it later. Nomba tries six times in about 40 minutes, and you can send one again from its dashboard.",
  ],
  unsealed: ["amount", "details"],

  verify(raw, headers, { signatureKey = "" }) {
    const [given, time] = [headers.get("nomba-signature"), headers.get("nomba-timestamp")];
    const message = parse(raw);
    if (!signatureKey || !given || !time || !message) return false;
    const right = createHmac("sha256", signatureKey).update(signed(message, time)).digest();
    const got = Buffer.from(given, "base64");
    return got.length === right.length && timingSafeEqual(got, right);
  },

  translate(raw) {
    const message = parse(raw);
    const event = message?.event_type;
    if (typeof event !== "string") return problem("it is not a Nomba message");
    if (NOT_SALES.has(event)) return nothing;
    if (event !== "payment_success" && event !== "payment_reversal")
      return problem("it is a kind of message we don't know, so nothing was counted");

    const data = fields(message?.data);
    const [transaction, order] = [fields(data.transaction), fields(data.order)];
    const type = text(transaction.type) ?? "";
    if (type === "withdrawal") return nothing;
    if (!SALES.has(type))
      return problem("it is a kind of payment we don't know, so it was not counted");
    const record = text(transaction.transactionId);
    if (!record) return problem("it has no payment number, so we might count it twice");
    const amount = naira(transaction.transactionAmount);
    if (!amount) return problem("its amount is missing or not clear");
    const when = readWhen(text(transaction.time) ?? "");
    if (!when) return problem("its date is missing or not clear");
    // Only an online payment names its currency. Accounts and terminals take naira.
    const about = { record, amount, currency: text(order.currency) ?? "NGN", ...when };
    if (event === "payment_reversal")
      return { reports: [{ ...about, kind: "reversal", references: [] }], problems: [] };
    const terminal = text(transaction.rrn);
    return {
      reports: [
        {
          ...about,
          kind: "payment",
          fee: naira(transaction.fee, "round"),
          references: [
            ...sessionIn(transaction.sessionId),
            ...(terminal ? [{ scheme: "rrn", value: terminal }] : []),
          ],
          payer: text(fields(data.customer).senderName),
          account: text(transaction.aliasAccountNumber, 60),
          words: text(transaction.narration, 300),
        },
      ],
      problems: [],
    };
  },
};
export default connector;
