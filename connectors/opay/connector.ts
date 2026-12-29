import { createHmac, timingSafeEqual } from "node:crypto";
import type { Connector, Translation } from "../../src/connections/contract.ts";
import { type Fields, fields, kobo, parse, text } from "../../src/core/fields.ts";
import { readWhen } from "../../src/core/when.ts";

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string, back?: string): Translation => ({
  reports: [],
  problems: [{ why, ...(back && { back }) }],
});

/** OPay signs these eight parts, written this way. Only these are read, so nothing else can lie. */
function signed(payload: Fields): string | undefined {
  const parts = [
    payload.amount,
    payload.currency,
    payload.reference,
    payload.status,
    payload.timestamp,
    payload.token ?? "",
    payload.transactionId,
  ];
  // A quotation mark inside a part could make two different messages look the same when signed.
  if (parts.some((part) => typeof part !== "string" || part.includes('"'))) return undefined;
  if (typeof payload.refunded !== "boolean") return undefined;
  const [amount, currency, reference, status, time, token, id] = parts;
  const refunded = payload.refunded ? "t" : "f";
  return `{Amount:"${amount}",Currency:"${currency}",Reference:"${reference}",Refunded:${refunded},Status:"${status}",Timestamp:"${time}",Token:"${token}",TransactionID:"${id}"}`;
}

const connector: Connector = {
  name: "opay",
  title: "OPay Checkout",
  gives: "Payments on your website through OPay: card, transfer, USSD and OPay wallet.",
  // The mark in the logo of documentation.opaycheckout.com, on 24 December 2026.
  logo: {
    from: [2, 5.8],
    size: [23.4, 23.4],
    shapes: [
      {
        fill: "#1dcf9f",
        path: "M14.137 6a11.475 11.475 0 0 0-6.802 2.203 11.38 11.38 0 0 0-4.156 5.792.211.211 0 0 0 .107.252c.03.015.063.023.096.023h4.399a.212.212 0 0 0 .19-.114 6.945 6.945 0 0 1 2.632-2.727 6.993 6.993 0 0 1 3.68-.946c3.72.067 6.6 3.112 6.735 6.62a6.869 6.869 0 0 1-1.347 4.352 6.93 6.93 0 0 1-3.78 2.566 6.96 6.96 0 0 1-4.564-.338 6.914 6.914 0 0 1-3.356-3.096.211.211 0 0 0-.188-.114h-4.4a.213.213 0 0 0-.204.275 11.368 11.368 0 0 0 3.391 5.186 11.455 11.455 0 0 0 5.618 2.652c2.083.351 4.222.12 6.182-.665a11.424 11.424 0 0 0 4.917-3.787A11.324 11.324 0 0 0 24.31 12.27a11.395 11.395 0 0 0-4.197-4.566A11.474 11.474 0 0 0 14.137 6",
      },
      {
        fill: "#210f60",
        path: "M7.62 19.517H2.229a.226.226 0 0 1-.211-.145.235.235 0 0 1-.017-.089v-3.692a.235.235 0 0 1 .14-.216.226.226 0 0 1 .088-.018h5.393a.226.226 0 0 1 .211.145.235.235 0 0 1 .017.089v3.692a.235.235 0 0 1-.14.216.226.226 0 0 1-.088.018",
      },
    ],
  },
  operations: [],
  keys: [
    {
      name: "privateKey",
      label: "Private key",
      hint: "In your OPay merchant account. We only use it to check messages. But it can also refund a payment, so keep it as safe as cash.",
    },
  ],
  steps: [
    "Sign in to your OPay merchant account for online payments, and open the account settings.",
    "Paste the private address in the webhook URL field, and save.",
    "Copy the Private key from the same place. Use the live one, not the one for testing.",
  ],
  limits: [
    "This is only for OPay on websites. It does not show money sent to a normal OPay account or an OPay POS. Add that account's statement for those.",
    "We do not show OPay's fee, because OPay does not prove that number.",
    "If money is sent back, we tell you, but OPay does not say clearly how much.",
    "If a message does not reach us, we can't check for it later, although OPay keeps trying for three days.",
  ],
  unsealed: [],

  verify(raw, _headers, { privateKey = "" }) {
    const message = parse(raw);
    const words = signed(fields(message?.payload));
    if (!privateKey || !words) return false;
    const right = createHmac("sha3-512", privateKey).update(words).digest();
    const given = Buffer.from(text(message?.sha512) ?? "", "hex");
    return given.length === right.length && timingSafeEqual(given, right);
  },

  translate(raw) {
    const message = parse(raw);
    if (message?.type !== "transaction-status") return problem("it is not a payment from OPay");
    const data = fields(message.payload);
    if (data.status !== "SUCCESS") return nothing;
    if (data.refunded !== false)
      return problem(
        "OPay says a payment was sent back; check there how much, then stop counting it",
        text(data.transactionId),
      );
    const [record, amount] = [text(data.transactionId), kobo(data.amount)];
    if (!record) return problem("it has no payment number, so we might count it twice");
    const currency = text(data.currency);
    if (!amount || !currency) return problem("its amount or currency is missing or not clear");
    const when = readWhen(text(data.timestamp) ?? "");
    if (!when) return problem("its date is missing or not clear");
    const number = text(data.reference);
    return {
      reports: [
        {
          record,
          kind: "payment",
          amount,
          currency,
          ...when,
          references: [],
          words: number && `Order number ${number}`,
        },
      ],
      problems: [],
    };
  },
};
export default connector;
