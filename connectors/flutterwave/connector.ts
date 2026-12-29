import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type Call,
  type Connector,
  NotAnswered,
  type Operation,
  type Translation,
} from "../../src/connections/contract.ts";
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
import { readWhen, type When } from "../../src/core/when.ts";

/** Money going out, bills, checks on people, and plans. A customer never pays through these. */
const NOT_SALES = /^(transfer|subscription|bvn|singlebillpayment)\./;
/** How the number of a made-up payment looks in test mode. */
const TEST = /FLW-M(OCK|03K)/i;
const DAY = 86_400_000;
const MOST_PAGES = 1000;

const read = (name: string, query: string): Operation => ({
  name,
  method: "GET",
  url: `https://api.flutterwave.com/v3/${name}`,
  query: query.split(" "),
  effect: "read",
});
/** Kept from each record. The rest is about the customer, which we don't need. */
const PAYMENT =
  "id flw_ref amount charged_amount app_fee currency status created_at customer_name narration";
const REFUND = "id flw_ref amount_refunded status created_at";
const only = (record: Fields, names: string): Fields =>
  Object.fromEntries(names.split(" ").map((name) => [name, record[name]]));
const write = (what: string, data: object) =>
  Buffer.from(JSON.stringify({ looked_up: what, data }));

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string): Translation => ({ reports: [], problems: [{ why }] });

/**
 * The number Flutterwave says to match a refund by. Its other number on a refund, for the
 * transaction, is not the payment's.
 */
function numberIn(given: unknown, id: unknown): string | undefined {
  const number = text(given);
  if (number && number !== "N/A") return number;
  const other = numberOf(id);
  return other && `id ${other}`;
}

function payment(data: Fields, details: Fields = {}): Translation {
  if (data.status !== "successful") return nothing;
  const record = numberIn(data.flw_ref, data.id);
  if (!record) return problem("it has no payment number, so we might count it twice");
  if (TEST.test(record))
    return problem("it is a test payment. We read it well, but we never count tests");
  const [asked, charged] = [naira(data.amount), naira(data.charged_amount ?? data.amount)];
  const currency = text(data.currency);
  if (!asked || !charged || !currency)
    return problem("its amount or currency is missing or not clear");
  const when = readWhen(text(data.created_at) ?? "");
  if (!when) return problem("its date is missing or not clear");
  const extra = charged > asked;
  const sender = text(details.originatorname);
  return {
    reports: [
      {
        record,
        kind: "payment",
        // When the customer also pays the fee, what is charged is more than what the order costs.
        amount: extra ? asked : charged,
        fee: extra ? undefined : naira(data.app_fee, "round"),
        currency,
        ...when,
        references: sessionIn(data.flw_ref), // for a transfer, its page says, this is the session
        payer:
          (sender !== "N/A" && sender) ||
          (text(fields(data.customer).name) ?? text(data.customer_name)),
        words: text(data.narration, 300),
      },
    ],
    problems: [],
  };
}

function refund(data: Fields): Translation {
  if (!/^completed/.test(String(data.status))) return nothing;
  const [record, part] = [numberIn(data.flw_ref ?? data.FlwRef, undefined), numberOf(data.id)];
  const amount = naira(data.amount_refunded ?? data.AmountRefunded);
  const when = readWhen(text(data.created_at) ?? text(data.createdAt) ?? "");
  if (!record || !part || !amount || !when)
    return problem(
      "money was sent back, but it does not say clearly for which payment or how much",
    );
  if (TEST.test(record)) return nothing;
  // It names no currency, so it is taken for naira. A refund in another one won't fit its payment.
  const report = { record, part, amount, currency: "NGN", ...when, references: [] };
  return { reports: [{ ...report, kind: "reversal" }], problems: [] };
}

/** Accounts on Flutterwave's newer version write everything differently, and sign the whole message. */
function newer(message: Fields): Translation {
  const data = fields(message.data);
  const when = (value: unknown): When | undefined => {
    if (typeof value !== "number") return readWhen(text(value) ?? "");
    const at = Math.round(value * 1000);
    return Number.isSafeInteger(at) ? { from: at, to: at } : undefined;
  };
  const at = when(data.created_datetime);
  if (message.type === "charge.completed") {
    if (data.status !== "succeeded") return nothing;
    const [record, amount, currency] = [text(data.id), naira(data.amount), text(data.currency)];
    if (!record || !amount || !currency || !at)
      return problem("its number, amount, currency or date is missing or not clear");
    const name = fields(data.customer).name;
    const names = [text(fields(name).first, 90), text(fields(name).last, 90)].filter(Boolean);
    const payer = text(name) ?? (names.join(" ") || undefined);
    const words = text(data.description, 300);
    const report = { record, amount, currency, ...at, references: [], payer, words };
    return { reports: [{ ...report, kind: "payment" }], problems: [] };
  }
  if (message.type === "refund.completed") {
    if (data.status !== "completed" && data.status !== "succeeded") return nothing;
    const [record, part] = [text(data.charge_id), text(data.id)];
    const amount = naira(data.amount_refunded);
    if (!record || !part || !amount || !at)
      return problem(
        "money was sent back, but it does not say clearly for which payment or how much",
      );
    const report = { record, part, amount, currency: "NGN", ...at, references: [] };
    return { reports: [{ ...report, kind: "reversal" }], problems: [] };
  }
  return NOT_SALES.test(String(message.type))
    ? nothing
    : problem("it is a kind of message we don't know, so nothing was counted");
}

async function page(call: Call, key: string, operation: string, query: Record<string, string>) {
  const headers = { authorization: `Bearer ${key}` };
  const { status, body } = await call(operation, { query, headers });
  if (status === 401 || status === 403) throw new NotAnswered("key");
  if (status !== 200) throw new NotAnswered("down");
  const answer = parse(body);
  const pages = fields(fields(answer?.meta).page_info).total_pages;
  // Anything but a list would otherwise look like "nothing was missed".
  if (answer?.status !== "success" || !Array.isArray(answer.data) || typeof pages !== "number")
    throw new NotAnswered("strange");
  return { data: listOf(answer.data), pages };
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

/** Refunds come twenty at a time, and Flutterwave names no way to ask for the next twenty. So the time is split. */
async function refunds(call: Call, key: string, from: number, to: number): Promise<Fields[]> {
  const { data, pages } = await page(call, key, "refunds", { from: day(from), to: day(to) });
  if (pages <= 1) return data;
  const days = Math.round((to - from) / DAY);
  if (days <= 1) throw new NotAnswered("strange");
  const middle = from + Math.floor(days / 2) * DAY;
  // Both halves hold the day in the middle. The same refund twice is one refund.
  return [...(await refunds(call, key, from, middle)), ...(await refunds(call, key, middle, to))];
}

const connector: Connector = {
  name: "flutterwave",
  title: "Flutterwave",
  gives: "Payments on your website or by link, with refunds.",
  // The mark in the logo of flutterwave.com, on 24 December 2026.
  logo: {
    from: [48, 46],
    size: [170, 149],
    shapes: [
      {
        fill: "#009a46",
        path: "M48.23,79.89c0-9.37,2.74-17.37,8.49-23.12l10,10C55.59,77.86,65.31,112.34,97,144.06s66.19,41.43,77.31,30.32l10,10c-18.76,18.76-61.49,5.45-97.26-30.33C62.24,129.23,48.23,101.07,48.23,79.89Z",
      },
      {
        fill: "#ff5805",
        path: "M111.29,193c-9.37,0-17.37-2.74-23.13-8.49l10-10c11.11,11.11,45.59,1.39,77.31-30.32S216.89,78,205.78,66.89l10-10c18.77,18.76,5.45,61.49-30.33,97.26C160.63,179,132.47,193,111.29,193Z",
      },
      {
        fill: "#f5afcb",
        path: "M188.76,139.84c-6.07-17.48-18.47-36.16-34.92-52.6-35.77-35.78-78.5-49.1-97.26-30.33h0c-1.33,1.34-.18,4.65,2.58,7.41s6.07,3.9,7.4,2.57c11.12-11.11,45.6-1.39,77.31,30.33,15,15,26.18,31.75,31.57,47.25,4.72,13.59,4.26,24.55-1.24,30.05h0c-1.34,1.33-.18,4.65,2.57,7.4s6.07,3.91,7.41,2.57C193.79,174.88,195.42,159,188.76,139.84Z",
      },
      {
        fill: "#ff9b00",
        path: "M215.76,56.91c-9.63-9.63-25.49-11.26-44.67-4.59-17.47,6.06-36.16,18.47-52.6,34.91C82.72,123,69.4,165.73,88.16,184.5h0c1.34,1.33,4.65.18,7.41-2.57s3.91-6.07,2.57-7.41C87,163.41,96.75,128.93,128.47,97.21c15-15,31.75-26.18,47.25-31.57,13.59-4.71,24.55-4.26,30.06,1.24h0c1.33,1.33,4.65.18,7.4-2.58S217.09,58.24,215.76,56.91Z",
      },
    ],
  },
  operations: [read("transactions", "from to page status"), read("refunds", "from to")],
  keys: [
    {
      name: "secretHash",
      label: "Secret hash",
      hint: "You make this up yourself on Flutterwave's Webhooks page. Make it long, and do not use it anywhere else. It can't move money.",
    },
    {
      name: "secretKey",
      label: "Secret key, only to catch up on missed messages",
      hint: "Optional. We only use it to read payments. But this key can also move money, so anyone who steals it could too.",
      opens: "lookups",
    },
  ],
  steps: [
    "Sign in to Flutterwave, switch from Test Mode to Live Mode, then open Settings, then Webhooks.",
    "Paste the private address as the URL. As the Secret hash, make up a long password, and keep it for step 3 here.",
    "Turn on webhook retries, and the webhook for completed payments. Then save.",
    "To hear of refunds, open Webhook preferences with custom URL, turn on Refunds, and paste the same address.",
  ],
  limits: [
    "Flutterwave does not say the currency of a refund, so we take it as naira. If you refund a payment in another currency, press Stop counting this yourself.",
    "Most Flutterwave accounts prove who sent a message, but not that the amount is unchanged. The newest kind of account proves both.",
    "We never count payments that Flutterwave marks as tests. Some tests have no mark, so connect only your live account.",
    "After a refund, the customer's card can take days to show the money.",
    "Without the secret key, we miss any payment message that Flutterwave can't deliver. It tries four times in an hour and a half. The secret key works only with the usual kind of account.",
  ],
  unsealed: ["number", "amount", "date", "details"],

  verify(raw, headers, { secretHash = "" }) {
    if (!secretHash) return false;
    const seal = headers.get("flutterwave-signature");
    const given = seal ? Buffer.from(seal, "base64") : Buffer.from(headers.get("verif-hash") ?? "");
    const right = seal
      ? createHmac("sha256", secretHash).update(raw).digest()
      : Buffer.from(secretHash);
    return given.length === right.length && timingSafeEqual(given, right);
  },

  translate(raw) {
    const message = parse(raw);
    if (!message) return problem("it is not in the form Flutterwave uses");
    const data = fields(message.data);
    if (message.looked_up === "payment") return payment(data);
    if (message.looked_up === "refund") return refund(data);
    if (typeof message.type === "string") return newer(message);
    if (message.event === "charge.completed") return payment(data, fields(message.meta_data));
    if (typeof message.event === "string")
      return NOT_SALES.test(message.event)
        ? nothing
        : problem("it is a kind of message we don't know, so nothing was counted");
    // A refund, and a card the shop itself uses, come without the name of an event.
    if (message.AmountRefunded !== undefined) return refund(message);
    if (message.CardId !== undefined) return nothing;
    return problem("it is not a payment from Flutterwave");
  },

  async check(call, { secretKey = "" }) {
    const today = day(Date.now());
    await page(call, secretKey, "transactions", { from: today, to: today, page: "1" });
  },

  /** Everything is asked for again each time. What we have already adds nothing. */
  async fetch(call, { secretKey = "" }, since) {
    const [from, to] = [since.getTime(), Date.now() + DAY];
    const payments = new Map<unknown, Fields>();
    for (let at = 1; ; at++) {
      if (at > MOST_PAGES) throw new NotAnswered("strange");
      const query = { from: day(from), to: day(to), status: "successful", page: String(at) };
      const { data, pages } = await page(call, secretKey, "transactions", query);
      for (const one of data) payments.set(one.id, one);
      if (at >= pages) break;
    }
    // A refund is listed under the day it was asked for, and can take weeks to be paid.
    const back = await refunds(call, secretKey, from - 30 * DAY, to);
    return [
      ...[...payments.values()]
        .filter(({ status }) => status === "successful")
        .map((one) => write("payment", only(one, PAYMENT))),
      ...[...new Map(back.map((one) => [one.id, one])).values()]
        .filter(({ status }) => /^completed/.test(String(status)))
        .map((one) => write("refund", only(one, REFUND))),
    ];
  },
};
export default connector;
