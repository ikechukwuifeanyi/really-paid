import { createHmac, timingSafeEqual } from "node:crypto";
import type { Connector, Translation } from "../../src/connections/contract.ts";
import { type Fields, fields, kobo, naira, parse, sessionIn, text } from "../../src/core/fields.ts";
import { readWhen, type When } from "../../src/core/when.ts";

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string): Translation => ({ reports: [], problems: [{ why }] });
const HOUR = 3_600_000;

/**
 * A payment's time comes without a zone, and in Squad's own examples it is one or two hours ahead of
 * the clock inside the payment number. So it is a span, not a guess.
 */
function paidAt(value: unknown): When | undefined {
  const written = text(value) ?? "";
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(written)) return readWhen(written);
  const read = readWhen(`${written}Z`);
  return read && { from: read.from - 2 * HOUR, to: read.to };
}

/** For payments into an account made for one customer, newer messages sign only these six parts. */
const signed = (message: Fields) =>
  [
    message.transaction_reference,
    message.virtual_account_number,
    message.currency,
    message.principal_amount,
    message.settled_amount,
    message.customer_identifier,
  ].join("|");

function checkout(message: Fields): Translation {
  const body = fields(message.Body);
  if (text(body.transaction_status)?.toLowerCase() !== "success") return nothing;
  const [record, amount] = [text(body.transaction_ref), kobo(body.amount)];
  const currency = text(body.currency);
  if (!record) return problem("it has no payment number, so we might count it twice");
  if (!amount || !currency) return problem("its amount or currency is missing or not clear");
  const when = paidAt(body.created_at);
  if (!when) return problem("its date is missing or not clear");
  const left = kobo(body.merchant_amount);
  const fee = left !== undefined && left <= amount ? amount - left : undefined;
  const report = { record, amount, fee, currency, ...when, references: [] };
  return { reports: [{ ...report, kind: "payment" }], problems: [] };
}

function account(message: Fields): Translation {
  if (message.transaction_indicator === "D") return nothing;
  if (message.transaction_indicator !== "C")
    return problem("it does not say whether money came in or went out");
  if (fields(message.meta).freeze_transaction_ref)
    return problem("Squad is holding this money back, so it was not counted; check it there");
  const record = text(message.transaction_reference);
  const [amount, currency] = [naira(message.principal_amount), text(message.currency)];
  if (!record) return problem("it has no payment number, so we might count it twice");
  if (!amount || !currency) return problem("its amount or currency is missing or not clear");
  const when = readWhen(text(message.transaction_date) ?? "");
  if (!when) return problem("its date is missing or not clear");
  const left = naira(message.settled_amount, "round");
  return {
    reports: [
      {
        record,
        kind: "payment",
        amount,
        fee: left !== undefined && left <= amount ? amount - left : undefined,
        currency,
        ...when,
        references: sessionIn(message.session_id),
        payer: text(message.sender_name),
        account: text(message.virtual_account_number, 60),
        words: text(message.remarks, 300),
      },
    ],
    problems: [],
  };
}

const connector: Connector = {
  name: "squad",
  title: "Squad",
  gives:
    "Card, transfer and USSD payments through Squad by GTCO, and into accounts it made for you.",
  // The mark in the logo of squadco.com, on 24 December 2026, in the first of its two colours.
  logo: {
    from: [-1.6, 0],
    size: [33, 33],
    shapes: [
      {
        fill: "#ff4c1d",
        path: "M18.7977 0C16.56 1.05777 12.9924 2.95771 10.6617 4.68955C4.97173 8.91626 0 13.4994 0 19.2451C0 25.3264 4.87983 30.3015 12.413 31.2119C13.9078 31.392 12.6416 32.7821 12.6416 32.7821C12.6416 32.7821 13.6305 32.4716 14.3045 32.2483C14.5 32.1834 14.8238 32.84 14.8238 32.84C14.8238 32.84 15.4306 32.1594 15.4939 32.2058C16.2233 32.7445 17.1987 32.84 17.1987 32.84C17.1987 32.84 15.9118 31.3969 17.5147 31.1884C24.9437 30.2196 29.7435 25.2768 29.7435 19.2451C29.7435 13.1916 26.0138 8.96484 18.7776 4.41993C17.8431 3.83318 17.7371 2.17612 18.7977 0ZM15.9617 6.09282C19.804 9.47845 21.7251 13.709 21.7251 17.9395C21.7251 22.1695 19.804 26.4 15.9617 29.7857C21.39 23.3293 22.5296 13.2412 15.9617 6.09282ZM13.7526 6.09172C9.9104 9.47735 7.98926 13.7079 7.98926 17.9384C7.98926 22.169 9.9104 26.3989 13.7526 29.7846C8.32376 23.3282 7.18476 13.2401 13.7526 6.09172ZM14.8575 29.3812C15.1482 25.4902 15.2939 21.5991 15.2939 17.7076C15.2939 13.8165 15.1482 9.92546 14.8575 6.03442C14.0098 13.8165 14.0098 21.5991 14.8575 29.3812ZM19.6476 7.36072C23.9129 10.826 26.3758 14.8181 26.5746 18.672C26.773 22.5254 24.7073 26.2407 19.9155 29.152C28.3602 22.0036 26.4833 14.1058 19.6476 7.36072ZM10.0667 7.36017C5.80146 10.8249 3.33857 14.817 3.13968 18.6709C2.94079 22.5243 5.00645 26.2396 9.79832 29.1509C1.35415 22.0025 3.23045 14.1047 10.0667 7.36017Z",
      },
    ],
  },
  operations: [],
  keys: [
    {
      name: "secretKey",
      label: "Secret key",
      hint: "Next to the webhook address at Squad. We only use it to check messages. But it can also move money, so keep it as safe as cash.",
    },
  ],
  steps: [
    "Sign in to Squad, open your profile, then API & Webhook. Use your live account, not the sandbox.",
    "Paste the private address in the Webhook URL field, and save. The Redirect URL is something else.",
    "Copy the Secret key from the same page.",
  ],
  limits: [
    "Squad does not tell us when money is sent back. Check refunds on its dashboard.",
    "The time can be up to two hours early, because Squad does not say which time zone it uses.",
    "When you make an account for one customer, Squad proves the amount. It does not prove the date, the sender's name, or if it is holding the money.",
    "If a message does not reach us, we can't check for it later. Your bank statement will show the payment.",
  ],
  unsealed: ["number", "date", "details"],

  verify(raw, headers, { secretKey = "" }) {
    if (!secretKey) return false;
    const holds = (given: string | null, words: Uint8Array | string) => {
      const got = Buffer.from(given ?? "", "hex");
      const right = createHmac("sha512", secretKey).update(words).digest();
      return got.length === right.length && timingSafeEqual(got, right);
    };
    if (holds(headers.get("x-squad-encrypted-body"), raw)) return true;
    const other = headers.get("x-squad-signature");
    if (!other) return false;
    const message = fields(parse(raw));
    return /^v[23]$/i.test(text(message.version) ?? "")
      ? holds(other, signed(message))
      : holds(other, raw);
  },

  translate(raw) {
    const message = parse(raw);
    if (typeof message?.Event === "string")
      return message.Event === "charge_successful"
        ? checkout(message)
        : problem("it is a kind of message we don't know, so nothing was counted");
    if (message?.virtual_account_number) return account(message);
    return problem("it is not a payment from Squad");
  },
};
export default connector;
