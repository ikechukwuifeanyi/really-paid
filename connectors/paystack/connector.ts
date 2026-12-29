import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type Call,
  type Connector,
  type Included,
  NotAnswered,
  type Operation,
  type Report,
  type Translation,
} from "../../src/connections/contract.ts";
import { readWhen } from "../../src/core/when.ts";

type Fields = Record<string, unknown>;

const TOLERANCE = 300_000; // Paystack's own limit, against an old message sent again by someone else
/** Money going out, or no money at all. A customer never pays through these. */
const NOT_SALES =
  /^(ping$|refund\.failed$|(transfer|subscription|invoice|paymentrequest|customeridentification|dedicatedaccount)\.)/;

const DAY = 86_400_000;
const MOST_PAGES = 200;
/** Days. Only payments that were taken back are asked for this far, and they are few. */
const REVERSALS = 180;
const list = (name: string, path: string, query: string): Operation => ({
  name,
  method: "GET",
  url: `https://api.paystack.co/${path}`,
  query: query.split(" "),
  effect: "read",
});
const OPERATIONS = [
  list("payments", "transaction", "per_page from page status"),
  list("refunds", "refund", "perPage from page"),
  list("settlements", "settlement", "perPage page"),
  list("settled", "settlement/{id}/transactions", "perPage page"),
];
/** Kept from each record. The rest is the customer's email, phone, card and place, which we don't need. */
const PAYMENT =
  "id domain status reference amount fees currency paid_at paidAt channel customer authorization".split(
    " ",
  );
const REFUND =
  "id domain status transaction_reference amount currency refunded_at createdAt created_at".split(
    " ",
  );
const LUMP = "id domain status currency effective_amount settlement_date".split(" ");
const PEOPLE = "first_name last_name sender_name receiver_bank_account_number narration".split(" ");
function only(record: Fields, names: string[]): Fields {
  const kept = names.filter((name) => record[name] !== undefined);
  return Object.fromEntries(
    kept.map((name) => [
      name,
      name === "customer" || name === "authorization"
        ? only(fields(record[name]), PEOPLE)
        : record[name],
    ]),
  );
}
const write = (what: string, data: object) =>
  Buffer.from(JSON.stringify({ looked_up: what, data }));

async function page(
  call: Call,
  key: string,
  operation: string,
  query: Record<string, string>,
  path: Record<string, string> = {},
): Promise<{ data: Fields[]; pages: unknown }> {
  const { status, body } = await call(operation, {
    query,
    path,
    headers: { authorization: `Bearer ${key}` },
  });
  if (status === 401 || status === 403) throw new NotAnswered("key");
  if (status !== 200) throw new NotAnswered("down");
  let answer: Fields;
  try {
    answer = fields(JSON.parse(Buffer.from(body).toString("utf8")));
  } catch {
    throw new NotAnswered("strange");
  }
  // Anything but a list would otherwise look like "nothing was missed".
  if (answer.status !== true || !Array.isArray(answer.data)) throw new NotAnswered("strange");
  return { data: answer.data.map(fields), pages: fields(answer.meta).pageCount };
}

/** Every page. New records push old ones to later pages, so one can come twice but none is skipped. */
async function all(
  call: Call,
  key: string,
  operation: string,
  query: Record<string, string>,
  tooOld: (one: Fields) => boolean = () => false,
  path: Record<string, string> = {},
): Promise<Fields[]> {
  const size = operation === "payments" ? "per_page" : "perPage";
  const found = new Map<unknown, Fields>();
  for (let at = 1; at <= MOST_PAGES; at++) {
    const { data, pages } = await page(
      call,
      key,
      operation,
      { ...query, [size]: "100", page: String(at) },
      path,
    );
    const before = found.size;
    for (const one of data) {
      if (one.id == null) throw new NotAnswered("strange");
      if (!tooOld(one)) found.set(one.id, one);
    }
    if (!data.length || data.every(tooOld)) return [...found.values()];
    if (typeof pages === "number") {
      if (at >= pages) return [...found.values()];
    } else if (found.size === before) throw new NotAnswered("strange"); // the same page for ever
  }
  throw new NotAnswered("strange");
}

/** Test and live records look alike. Only `domain` tells them apart. */
function notReal({ domain }: Fields): Translation | undefined {
  if (domain === "test")
    return problem("it is a test payment. We read it well, but we never count tests");
  return domain === "live" ? undefined : problem("it does not say if it is real or a test");
}

/** A record we asked for ourselves, in the wrapping `fetch` gave it. */
function lookedUp(what: string, data: Fields, arrived: number): Translation {
  const unreal = notReal(data);
  if (unreal) return unreal;
  if (what === "back") return sentBack(text(data.reference));
  if (what === "settlement") return settlement(data);
  if (what === "refund") {
    const { reports, problems } = refund({ ...data, refund_reference: number(data.id) }, arrived);
    const when = readWhen(
      text(data.refunded_at) ?? text(data.createdAt) ?? text(data.created_at) ?? "",
    );
    return { reports: reports.map((r) => ({ ...r, ...when })), problems };
  }
  if (what !== "transaction") return problem("it is a kind of record we don't know");
  // Counted, it would say that money is here which Paystack says went back. Once the refund is
  // finished, this record is written differently, so it is read again, and counted with its refund.
  if (data.status === "reversed" && data.refund_seen !== true)
    return problem(
      "Paystack marks a payment as sent back, but lists no finished refund for it yet; check it there",
      text(data.reference),
    );
  return payment({ ...data, status: "success" });
}
const number = (value: unknown) => (Number.isSafeInteger(value) ? String(value) : text(value));

function settlement(data: Fields): Translation {
  const [id, amount, currency] = [
    number(data.id),
    kobo(data.effective_amount),
    text(data.currency),
  ];
  const when = readWhen((text(data.settlement_date) ?? "").slice(0, 10));
  if (!id || amount === undefined || !currency || !when)
    return problem("a payout has no usable number, amount or date");
  if (!amount) return nothing; // fees took all of it
  const includes: Included[] = [];
  for (const [kind, given] of [
    ["payment", data.payments],
    ["reversal", data.refunds],
  ] as const)
    for (const one of (Array.isArray(given) ? given : []).map(fields)) {
      const refunded = kind === "reversal";
      const record = text(refunded ? one.transaction_reference : one.reference);
      const size = (refunded && kobo(one.deducted_amount)) || kobo(one.amount);
      if (!record || !size) return problem("a payout holds something we could not read");
      includes.push({
        kind,
        record,
        amount: size,
        ...(refunded ? { part: number(one.id) } : { fee: kobo(one.fees ?? 0) }),
      });
    }
  const report: Report = {
    record: id,
    kind: "settlement",
    amount,
    currency,
    ...when,
    references: [],
    includes,
  };
  return { reports: [report], problems: [] };
}

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string, back?: string): Translation => ({
  reports: [],
  problems: [{ why, ...(back && { back }) }],
});
const fields = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {};
const text = (value: unknown, longest = 200) =>
  typeof value === "string"
    ? value
        .replaceAll(/\p{Cc}+/gu, " ")
        .trim()
        .slice(0, longest)
        .trim() || undefined
    : undefined;
/** Whole kobo. A payment writes a number, and a refund writes the same thing as text. */
function kobo(value: unknown): bigint | undefined {
  if (typeof value === "string" && /^\d{1,15}$/.test(value)) return BigInt(value);
  return Number.isSafeInteger(value) && Number(value) >= 0 ? BigInt(Number(value)) : undefined;
}

/** Paystack says so before the money has left, and does not always say how much. A person checks. */
const sentBack = (reference: string | undefined) =>
  problem("Paystack says that this payment is being sent back; check it there", reference);

function payment(data: Fields): Translation {
  if (data.status !== "success") return nothing;
  const [record, amount, currency] = [text(data.reference), kobo(data.amount), text(data.currency)];
  if (!record) return problem("it has no payment number, so we might count it twice");
  if (!amount || !currency) return problem("its amount or currency is missing or not clear");
  const when = readWhen(text(data.paid_at) ?? text(data.paidAt) ?? "");
  if (!when) return problem("its date is missing or not clear");
  const fee = data.fees == null ? undefined : kobo(data.fees);
  if (data.fees != null && fee === undefined) return problem("its fee is unclear");
  const [from, customer] = [fields(data.authorization), fields(data.customer)];
  const names = [text(customer.first_name, 90), text(customer.last_name, 90)].filter(Boolean);
  const report: Report = {
    record,
    kind: "payment",
    amount,
    fee,
    currency,
    ...when,
    references: [],
    // For a transfer, the bank's name for the sender says more than what the customer typed.
    payer: text(from.sender_name) ?? (names.join(" ") || undefined),
    account: text(from.receiver_bank_account_number, 60),
    words: text(from.narration, 300),
  };
  return { reports: [report], problems: [] };
}

function refund(data: Fields, arrived: number): Translation {
  const [record, amount, currency] = [
    text(data.transaction_reference),
    kobo(data.amount),
    text(data.currency),
  ];
  if (!record || !amount || !currency)
    return problem("money was sent back, but it does not say for which payment or how much");
  const part = text(data.refund_reference);
  const at = { from: arrived, to: arrived }; // the message holds no date
  return {
    reports: [{ record, kind: "reversal", part, amount, currency, ...at, references: [] }],
    problems: part
      ? []
      : [{ why: "money sent back came without its own number; check there was only one refund" }],
  };
}

const connector: Connector = {
  name: "paystack",
  title: "Paystack",
  gives: "Payments on your website or by link, with refunds and what was paid out to you.",
  // After the icon in its own code, PaystackHQ/plugin-payment-forms-for-wordpress, on 23 December 2026.
  logo: {
    size: [256, 256],
    shapes: [
      { fill: "#001a33", path: "M0 0h256v256H0Z" },
      {
        fill: "#08a5db",
        path: "M70 59h109a6 6 0 0 1 6 6v13a6 6 0 0 1-6 6h-109a6 6 0 0 1-6-6v-13a6 6 0 0 1 6-6ZM70 92h116a6 6 0 0 1 6 6v13a6 6 0 0 1-6 6h-116a6 6 0 0 1-6-6v-13a6 6 0 0 1 6-6ZM70 125h109a6 6 0 0 1 6 6v13a6 6 0 0 1-6 6h-109a6 6 0 0 1-6-6v-13a6 6 0 0 1 6-6ZM70 158h63a6 6 0 0 1 6 6v13a6 6 0 0 1-6 6h-63a6 6 0 0 1-6-6v-13a6 6 0 0 1 6-6Z",
      },
    ],
  },
  operations: OPERATIONS,
  keys: [
    {
      name: "signingSecret",
      label: "Webhook signing secret",
      hint: "It starts with whsec_ and can't move money. Never paste a key that starts with sk_ here.",
      starts: "whsec_",
    },
    {
      name: "secretKey",
      label: "Secret key, only to catch up on missed messages",
      hint: "Optional. It starts with sk_. We only use it to read payments. But this key can also move money, so anyone who steals it could too.",
      starts: "sk_",
      opens: "lookups",
    },
  ],
  steps: [
    "Sign in to Paystack, and switch from Test Mode to Live Mode when you are ready for real payments.",
    "Open Developers, then API configuration.",
    "Paste the private address as the webhook address.",
    "Generate a webhook signing secret, and copy it.",
  ],
  limits: [
    "We never count payments made in Paystack's test mode.",
    "A refund shows the day we got the message, because Paystack does not send the date.",
    "Without the secret key, we miss any message that Paystack can't deliver in three days, and we can't show which payments are in a payout.",
    "If a customer's bank disputes a payment, we warn you on that payment. You settle it in Paystack.",
  ],

  verify(raw, headers, { signingSecret = "" }, now) {
    // The older x-paystack-signature needs the secret key, which can move money, so it is refused.
    if (!signingSecret) return false;
    const parts = (headers.get("paystack-signature") ?? "").split(",").map((part) => {
      const [name = "", ...rest] = part.trim().split("=");
      return { name, value: rest.join("=") };
    });
    const time = parts.find(({ name }) => name === "t")?.value ?? "";
    if (!/^\d{1,12}$/.test(time) || Math.abs(now - Number(time) * 1000) > TOLERANCE) return false;
    const right = createHmac("sha512", signingSecret).update(`${time}.`).update(raw).digest();
    // While a secret is being replaced there are two signatures, one for each.
    return parts
      .filter(({ name }) => name === "v1")
      .some(({ value }) => {
        const given = Buffer.from(value.slice(value.indexOf(":") + 1), "hex");
        return given.length === right.length && timingSafeEqual(given, right);
      });
  },

  translate(raw, _saved, arrived) {
    let message: Fields;
    try {
      message = fields(JSON.parse(Buffer.from(raw).toString("utf8")));
    } catch {
      return problem("it is not in the form Paystack uses");
    }
    const { event } = message;
    const data = fields(message.data);
    if (typeof message.looked_up === "string") return lookedUp(message.looked_up, data, arrived);
    if (typeof event !== "string") return problem("it is not a Paystack message");
    if (NOT_SALES.test(event)) return nothing;
    if (event === "charge.dispute.create" || event === "charge.dispute.remind")
      return (
        notReal(data) ??
        problem(
          "a customer's bank is disputing a payment; check it in Paystack",
          text(fields(data.transaction).reference),
        )
      );
    if (event.startsWith("charge.dispute."))
      return problem("a dispute about a payment has news; check it in Paystack");
    if (/^refund\.(pending|processing|needs-attention)$/.test(event))
      return notReal(data) ?? sentBack(text(data.transaction_reference));
    if (event !== "charge.success" && event !== "refund.processed")
      return problem("it is a kind of message we don't know, so nothing was counted");
    return notReal(data) ?? (event === "charge.success" ? payment(data) : refund(data, arrived));
  },

  async check(call, { secretKey = "" }) {
    await page(call, secretKey, "payments", { per_page: "1", page: "1" });
  },

  /** Everything is asked for again each time. What we have already adds nothing. */
  async fetch(call, { secretKey = "" }, since) {
    const from = (days: number) => new Date(since.getTime() - days * DAY).toISOString();
    const payments = await all(call, secretKey, "payments", { from: from(0) });
    // Both are listed under the day they began, and a bank can take a payment back months later.
    const reversed = await all(call, secretKey, "payments", {
      ...{ from: from(REVERSALS), status: "reversed" },
    });
    const refunds = await all(call, secretKey, "refunds", { from: from(REVERSALS) });
    const finished = new Set(
      refunds.filter(({ status }) => status === "processed").map((r) => r.transaction_reference),
    );
    // What no finished refund explains, and refunds that are on their way. A refund's status can change
    // many times, so that is left out: the same news must be the same record.
    const onTheWay = new Map(
      [
        ...[...payments, ...reversed]
          .filter((p) => p.status === "reversed" && !finished.has(p.reference))
          .map((p) => ({ domain: p.domain, reference: p.reference })),
        ...refunds
          .filter(({ status }) => /^(pending|processing|needs-attention)$/.test(String(status)))
          .map((r) => ({ domain: r.domain, reference: r.transaction_reference, refund: r.id })),
      ].map((one) => [JSON.stringify(one), one]),
    );
    const oldest = from(7).slice(0, 10);
    const lumps = await all(
      call,
      secretKey,
      "settlements",
      {},
      (lump) => String(lump.settlement_date).slice(0, 10) < oldest,
    );
    const found = [
      ...payments
        .filter(({ status }) => status === "success" || status === "reversed")
        .map((data) =>
          write("transaction", {
            ...only(data, PAYMENT),
            refund_seen: finished.has(data.reference),
          }),
        ),
      ...refunds
        .filter(({ status }) => status === "processed")
        .map((data) => write("refund", only(data, REFUND))),
      ...[...onTheWay.values()].map((one) => write("back", one)),
    ];
    for (const lump of lumps.filter(({ status }) => status === "success")) {
      const inside = await all(call, secretKey, "settled", {}, undefined, { id: String(lump.id) });
      found.push(
        write("settlement", {
          ...only(lump, LUMP),
          payments: inside.map((one) => only(one, ["reference", "amount", "fees"])),
          refunds: refunds
            .filter(
              (r) =>
                r.status === "processed" &&
                r.settlement != null &&
                String(r.settlement) === String(lump.id),
            )
            .map((one) => only(one, ["id", "transaction_reference", "amount", "deducted_amount"])),
        }),
      );
    }
    return found;
  },
};
export default connector;
