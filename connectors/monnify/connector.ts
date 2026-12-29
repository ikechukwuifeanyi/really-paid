import { createHmac, timingSafeEqual } from "node:crypto";
import type { Connector, Included, Translation } from "../../src/connections/contract.ts";
import {
  type Fields,
  fields,
  listOf,
  naira,
  numberOf,
  parse,
  sessionIn,
  text,
} from "../../src/core/fields.ts";
import { readWhen } from "../../src/core/when.ts";

/** Money going out, and notes about an account. A customer never pays through these. */
const NOT_SALES = new Set([
  "SUCCESSFUL_DISBURSEMENT",
  "FAILED_DISBURSEMENT",
  "REVERSED_DISBURSEMENT",
  "FAILED_REFUND",
  "MANDATE_UPDATE",
  "ACCOUNT_ACTIVITY",
  "LOW_BALANCE_ALERT",
]);
/** All of these say that the amount arrived, whether or not it was the amount asked for. */
const ARRIVED = new Set(["PAID", "OVERPAID", "PARTIALLY_PAID"]);

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string): Translation => ({ reports: [], problems: [{ why }] });

function payment(data: Fields): Translation {
  if (!ARRIVED.has(String(data.paymentStatus)))
    return problem("it is not marked as paid; check it in Monnify");
  const record = text(data.transactionReference);
  if (!record) return problem("it has no payment number, so we might count it twice");
  const [amount, currency] = [naira(data.amountPaid), text(data.currency)];
  if (!amount || !currency) return problem("its amount or currency is missing or not clear");
  const when = readWhen(text(data.paidOn) ?? "");
  if (!when) return problem("its date is missing or not clear");
  const settled = naira(data.settlementAmount, "round");
  const source = fields(
    Array.isArray(data.paymentSourceInformation)
      ? data.paymentSourceInformation[0]
      : data.paymentSourceInformation,
  );
  return {
    reports: [
      {
        record,
        kind: "payment",
        amount,
        fee: settled !== undefined && settled <= amount ? amount - settled : undefined,
        currency,
        ...when,
        references: sessionIn(source.sessionId),
        // The bank's name for the sender says more than what the customer typed.
        payer: text(source.accountName) ?? text(fields(data.customer).name),
        account: text(fields(data.destinationAccountInformation).accountNumber, 60),
        words: text(data.paymentDescription, 300),
      },
    ],
    problems: [],
  };
}

function refund(data: Fields): Translation {
  const [record, part, amount] = [
    text(data.transactionReference),
    text(data.refundReference),
    naira(data.refundAmount),
  ];
  const when = readWhen(text(data.completedOn) ?? "");
  if (!record || !part || !amount || !when)
    return problem(
      "money was sent back, but it does not say clearly for which payment or how much",
    );
  // The message names no currency. Monnify refunds in naira.
  const report = { record, part, amount, currency: "NGN", ...when, references: [] };
  return { reports: [{ ...report, kind: "reversal" }], problems: [] };
}

function settlement(data: Fields): Translation {
  const [record, amount] = [text(data.settlementReference), naira(data.amount)];
  const when = readWhen(text(data.settlementTime) ?? "");
  if (!record || !amount || !when) return problem("a payout has no usable number, amount or date");
  const inside = listOf(data.transactions).flatMap((one): Included[] => {
    const [number, paid] = [text(one.transactionReference), naira(one.amountPaid)];
    return number && paid ? [{ kind: "payment", record: number, amount: paid }] : [];
  });
  // Half a list would look like a payout that doesn't add up, so it is all of them or none.
  const whole = inside.length > 0 && numberOf(data.transactionsCount) === String(inside.length);
  return {
    reports: [
      {
        record,
        kind: "settlement",
        amount,
        currency: "NGN",
        ...when,
        references: [],
        account: text(data.destinationAccountNumber, 60),
        ...(whole && { includes: inside }),
      },
    ],
    problems: [],
  };
}

const connector: Connector = {
  name: "monnify",
  title: "Monnify",
  gives: "Transfers and card payments through Monnify, with refunds and what was paid out to you.",
  // The mark in developers.monnify.com/svg/logo-reverse.svg, on 24 December 2026.
  logo: {
    size: [37.3, 22.3],
    shapes: [
      {
        fill: "#00b8c2",
        path: "M32.3327 4.77241C32.4727 7.16333 30.7489 9.2127 28.3571 9.82751C28.3248 9.84703 28.3032 9.85679 28.2817 9.86655C25.9437 10.4326 24.2199 12.3648 24.2199 14.6679C24.2199 14.6874 24.1983 14.7167 24.1768 14.746C23.8428 17.1955 21.5264 19.0887 18.7359 19.0887H18.6282C15.8377 19.0887 13.5213 17.1955 13.1873 14.746C13.155 14.707 13.1442 14.6874 13.1442 14.6679C13.1442 12.3746 11.4204 10.4326 9.08241 9.86655C9.06087 9.85679 9.03932 9.84703 9.007 9.82751C6.61517 9.2127 4.89133 7.16333 5.0314 4.77241C5.17146 2.29365 7.36935 0.263795 10.1059 0.0881352C13.3166 -0.116802 15.9885 2.1863 15.9885 5.04565C15.9885 5.07493 15.9885 5.11397 15.9885 5.14324C16.1394 6.20696 16.6565 7.19261 17.4538 7.95381C18.1218 8.58813 19.2315 8.58813 19.8995 7.95381C20.6968 7.19261 21.2247 6.20696 21.3648 5.14324C21.3648 5.11397 21.3648 5.07493 21.3648 5.04565C21.3648 2.1863 24.0367 -0.116802 27.2474 0.0881352C29.9732 0.263795 32.1818 2.29365 32.3327 4.77241Z",
      },
      {
        fill: "#fdb515",
        path: "M31.7398 22.2019C34.7685 22.2019 37.2238 19.978 37.2238 17.2346C37.2238 14.4913 34.7685 12.2673 31.7398 12.2673C28.7111 12.2673 26.2559 14.4913 26.2559 17.2346C26.2559 19.978 28.7111 22.2019 31.7398 22.2019Z",
      },
      {
        fill: "#fdb515",
        path: "M5.48396 22.2507C8.51266 22.2507 10.9679 20.0268 10.9679 17.2834C10.9679 14.5401 8.51266 12.3162 5.48396 12.3162C2.45525 12.3162 0 14.5401 0 17.2834C0 20.0268 2.45525 22.2507 5.48396 22.2507Z",
      },
    ],
  },
  operations: [],
  keys: [
    {
      name: "secretKey",
      label: "Secret key",
      hint: "On Monnify's Developer page. We only use it to check messages. But with your API key it can move money, so keep it as safe as cash.",
    },
  ],
  steps: [
    "Sign in to Monnify, and open Developer in the menu on the left.",
    "Switch to your live account. Monnify doesn't sign its test messages, so we refuse those.",
    "Under Webhook URLs, paste the private address for Transaction Completion, Refund Completion and Settlement. Leave Disbursement empty.",
    "Save, and copy the Secret key from the same page.",
  ],
  limits: [
    "If Monnify rejects a payment, for example because the amount was wrong, we tell you but do not count it. Monnify sends that money back.",
    "We do not count money that moves in your Monnify wallet if it is not from a customer.",
    "If a message does not reach us, we can't check for it later. Your bank statement will show the payment.",
  ],
  largest: 3 * 1024 * 1024, // a payout lists every payment in it

  verify(raw, headers, { secretKey = "" }) {
    const given = Buffer.from(headers.get("monnify-signature") ?? "", "hex");
    if (!secretKey) return false;
    const right = createHmac("sha512", secretKey).update(raw).digest();
    return given.length === right.length && timingSafeEqual(given, right);
  },

  translate(raw) {
    const message = parse(raw);
    const event = message?.eventType;
    if (typeof event !== "string") return problem("it is not a Monnify message");
    const data = fields(message?.eventData);
    if (NOT_SALES.has(event)) return nothing;
    if (event === "SUCCESSFUL_TRANSACTION") return payment(data);
    if (event === "SUCCESSFUL_REFUND") return refund(data);
    if (event === "SETTLEMENT") return settlement(data);
    if (event === "REJECTED_PAYMENT")
      return problem("Monnify rejected a payment, so it was not counted; check it there");
    return problem("it is a kind of message we don't know, so nothing was counted");
  },
};
export default connector;
