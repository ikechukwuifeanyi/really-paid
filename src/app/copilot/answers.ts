import type { Person } from "../../auth/auth.ts";
import { may } from "../../auth/permissions.ts";
import type { Asked } from "../../core/asking.ts";
import type { Trust } from "../../core/joining.ts";
import { standing } from "../../core/matching.ts";
import { showMoney } from "../../core/money.ts";
import { showDay, showWhen } from "../../core/when.ts";
import { goingBack, paidGoingBack } from "../../db/back.ts";
import { listPayments, openPayment, type PaymentLine } from "../../db/ledger.ts";
import { listMatches } from "../../db/matches.ts";
import { listOrders, type OrderSummary, openOrder } from "../../db/orders.ts";
import type { openPool } from "../../db/pool.ts";
import { lastWeek } from "../../db/week.ts";
import { inWords, mayBeMissing, watched } from "../connections/health.tsx";
import { UUID } from "../form-data.ts";
import { TOPICS } from "../help/topics.ts";
import { needs } from "../needs.ts";
import { paidWord } from "../orders/matches.tsx";
import { SAYS } from "../payments/parts.tsx";

/** One thing it found, as a line to press. `tone` colours the word beside it, as on every screen. */
export type Row = {
  to: string;
  name: string;
  about: string;
  worth?: string;
  word?: string;
  tone?: Trust;
};
export type Answer = {
  say: string[];
  rows?: Row[];
  go?: { to: string; name: string };
  /** Questions that often come next. */
  next?: string[];
};

const FEW = 4;
const naira = (minor: bigint) => showMoney({ minor, currency: "NGN" });
const count = (n: number, one: string, many = `${one}s`) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const search = (path: string, given: Record<string, string>) =>
  `${path}?${new URLSearchParams(given)}`;
const NOT_YET = "Until it shows here, treat it as not paid.";

const paymentRow = (p: PaymentLine): Row => ({
  to: `/payments/${p.id}`,
  name: p.payer ?? p.words ?? "No name given",
  about: `${showDay(p.when.from)}${p.sentBack > 0n ? " · some was sent back" : ""}`,
  worth: showMoney({ minor: p.amount, currency: p.currency }),
  word: SAYS[p.trust],
  tone: p.trust,
});
const orderRow = (o: OrderSummary): Row => {
  const { words, tone } = paidWord(o);
  return {
    to: `/orders/${o.id}`,
    name: `Order ${o.number}: ${o.customer}`,
    about: o.cancelled ? "Cancelled" : o.approval === "approved" ? "Approved" : "Not approved yet",
    worth: showMoney({ minor: o.total, currency: o.currency }),
    ...(!o.cancelled && {
      word: words,
      tone: tone as Trust,
    }),
  };
};

async function orderRows(
  pool: ReturnType<typeof openPool>,
  orders: OrderSummary[],
): Promise<Row[]> {
  const back = await paidGoingBack(
    pool,
    orders.map(({ id }) => id),
  );
  return orders.map((o) => ({
    ...orderRow(o),
    ...(back.has(o.id) && { about: "The money may be going back" }),
  }));
}

/**
 * Turns what was asked into an answer from this copy's own records. Every sentence is ours, and it only
 * reads: there is nothing here that could change an order, a payment or a setting.
 */
export async function answer(
  pool: ReturnType<typeof openPool>,
  person: Pick<Person, "role">,
  { look, find, topic }: Asked,
  at: string,
): Promise<Answer> {
  const manage = may(person.role, "connection.manage");
  const missing = async () => {
    const sick = mayBeMissing((await watched()).all.filter(({ found }) => found.length));
    return sick.length
      ? [
          `${count(sick.length, "connection has", "connections have")} a problem, so a payment may be missing here.`,
        ]
      : [];
  };
  switch (look) {
    case "today": {
      const { today } = await lastWeek(pool);
      const all = today.confirmed + today.reported + today.claimed;
      return {
        say: [
          all === 0n
            ? "No money has arrived today."
            : `${naira(today.confirmed)} is confirmed today.`,
          ...(today.reported
            ? [`${naira(today.reported)} more is reported by a payment company.`]
            : []),
          ...(today.claimed ? [`${naira(today.claimed)} is not proven yet.`] : []),
          ...(await missing()),
        ],
        go: { to: "/payments", name: "See payments" },
        next: ["How much came in this week?", "Who has not paid?"],
      };
    }
    case "week": {
      const { confirmed, reported, claimed, owed, orders } = await lastWeek(pool);
      return {
        say: [
          `${naira(confirmed)} was confirmed in the last 7 days, today included.`,
          ...(reported ? [`${naira(reported)} more is reported by a payment company.`] : []),
          ...(claimed ? [`${naira(claimed)} is not proven.`] : []),
          ...(orders ? [`${naira(owed)} is still owed on ${count(orders, "order")}.`] : []),
          ...(await missing()),
        ],
        go: { to: "/payments", name: "See payments" },
        next: ["Who has not paid?", "What needs me now?"],
      };
    }
    case "todo": {
      const { found, sick, total } = await needs(manage);
      if (!total) return { say: ["Nothing needs you now."], go: { to: "/", name: "Open Home" } };
      const kinds: [number, string, string, string][] = [
        [sick.length, "connection has a problem", "connections have a problem", "connections"],
        [found.lost.total, "order lost its money", "orders lost their money", "lost"],
        [found.back.total, "payment may be going back", "payments may be going back", "back"],
        [
          found.cancelled.total,
          "cancelled order was paid",
          "cancelled orders were paid",
          "cancelled",
        ],
        [found.twice.total, "payout may be counted twice", "payouts may be counted twice", "twice"],
        [found.waiting.total, "payment may be new money", "payments may be new money", "waiting"],
        [found.claimed.total, "payment is not proven", "payments are not proven", "claimed"],
        [found.messages.total, "message may be an order", "messages may be orders", "messages"],
        [found.over.total, "order was paid too much", "orders were paid too much", "over"],
        [found.part.total, "order was paid too little", "orders were paid too little", "part"],
        [found.loose.total, "payment has no order", "payments have no order", "loose"],
      ];
      return {
        say: [`${count(total, "thing needs", "things need")} you. The most urgent come first.`],
        rows: kinds
          .filter(([n]) => n)
          .map(([n, one, many, id]) => ({
            to: `/todo/${id}`,
            name: count(n, one, many),
            about: "",
          })),
      };
    }
    case "connections": {
      const { all } = await watched();
      if (!all.length)
        return {
          say: ["You have not connected a payment tool yet."],
          ...(manage && { go: { to: "/connections", name: "Open connections" } }),
          next: ["How do I connect my bank, POS or shop?"],
        };
      const sick = all.filter(({ found }) => found.length);
      return {
        say: sick.length
          ? [`${count(sick.length, "connection has", "connections have")} a problem.`]
          : [
              `${all.length === 1 ? "Your connection is" : `${all.length === 2 ? "Both" : `All ${all.length}`} connections are`} working.`,
            ],
        rows: sick.map(({ id, label, found }) => ({
          to: manage ? `/connections/${id}` : "/todo/connections",
          name: label,
          about: found[0] ? inWords(found[0], label) : "",
        })),
        ...(manage && { go: { to: "/connections", name: "Open connections" } }),
      };
    }
    case "owed":
    case "approve": {
      const { orders, total } = await listOrders(pool, 1, FEW, { show: look });
      const { owed } = look === "owed" ? await lastWeek(pool) : { owed: 0n };
      const none = look === "owed" ? "Every order is paid." : "No order is waiting for approval.";
      const some =
        look === "owed"
          ? `${count(total, "order is", "orders are")} not fully paid. ${naira(owed)} is owed in all.`
          : `${count(total, "order waits", "orders wait")} for approval.`;
      return {
        say: [total ? some : none],
        rows: await orderRows(pool, orders),
        ...(total > FEW && { go: { to: `/orders?show=${look}`, name: `See all ${total}` } }),
      };
    }
    case "payment": {
      const { payments, total } = await listPayments(pool, 1, FEW, { find });
      const see = {
        to: find ? search("/payments", { find }) : "/payments",
        name: total > FEW ? `See all ${total}` : "See payments",
      };
      if (!total && !find) return { say: ["No payment has arrived yet.", ...(await missing())] };
      if (!total)
        return {
          say: [`No payment matches “${find}”. ${NOT_YET}`, ...(await missing())],
          go: { to: "/payments", name: "See all payments" },
          next: ["A customer says they paid, but I can't see it"],
        };
      const proven = payments.filter(({ trust }) => trust === "confirmed").length;
      return {
        say: [
          find
            ? `${count(total, "payment matches", "payments match")} “${find}”. Check the amount and the day.`
            : "The newest payments:",
          ...(proven < payments.length
            ? [
                "Only Confirmed is proven. For the rest, check your bank app before you give out goods.",
              ]
            : []),
        ],
        rows: payments.map(paymentRow),
        go: see,
      };
    }
    case "order": {
      const { orders, total } = await listOrders(pool, 1, FEW, { find });
      if (!total)
        return {
          say: [find ? `No order matches “${find}”.` : "There is no order yet."],
          go: { to: "/orders", name: "See orders" },
        };
      return {
        say: [
          find
            ? `${count(total, "order matches", "orders match")} “${find}”.`
            : "The newest orders:",
        ],
        rows: await orderRows(pool, orders),
        go: {
          to: find ? search("/orders", { find }) : "/orders",
          name: total > FEW ? `See all ${total}` : "See orders",
        },
      };
    }
    case "here":
      return (
        (await here(pool, at)) ?? {
          say: ["Open an order or a payment first, then ask me. Or ask by name, number or amount."],
          next: ["Who has not paid?", "What are the latest payments?"],
        }
      );
    case "help": {
      const found = TOPICS.find(({ id }) => id === topic);
      if (found) {
        const { say, go } = found;
        return {
          say,
          ...(go &&
            (!go.needs || may(person.role, go.needs)) && { go: { to: go.to, name: go.name } }),
        };
      }
    }
  }
  return {
    say: ["I can't answer that. I can find payments and orders, and explain how things work here."],
    go: { to: "/help", name: "See all answers" },
    next: ["What needs me now?", "How much came in today?", "Who has not paid?"],
  };
}

const BACK = "But some of this money may be going back. Check it before you give out goods.";

/** The one order or payment on the screen behind the panel. */
async function here(pool: ReturnType<typeof openPool>, at: string): Promise<Answer | undefined> {
  const [, kind, id = ""] = /^\/(orders|payments)\/([^/?#]+)$/.exec(at) ?? [];
  if (!UUID.test(id)) return undefined;
  if (kind === "payments") {
    const payment = (await openPayment(pool, id))?.payment;
    if (!payment) return undefined;
    const { live } = await listMatches(pool, { payment: id });
    const from = payment.payer ? ` from ${payment.payer}` : "";
    return {
      say: [
        `${showMoney({ minor: payment.amount, currency: payment.currency })}${from}, ${showWhen(payment.when)}.`,
        {
          confirmed: "It is confirmed. Your bank statement or payment company shows it.",
          reported: "Your payment company reported it. It is not on your bank statement yet.",
          claimed: "It is not proven. Check your bank app before you give out goods.",
        }[payment.trust],
        ...((await goingBack(pool, [id])).size ? [BACK] : []),
        ...(payment.sentBack > 0n
          ? [
              `${showMoney({ minor: payment.sentBack, currency: payment.currency })} of it was sent back.`,
            ]
          : []),
        live.length
          ? `It is matched to ${count(live.length, "order")}.`
          : "It has no order yet. You can choose one on this screen.",
      ],
      next: ["What do Confirmed, Reported and Not proven mean?"],
    };
  }
  const order = await openOrder(pool, id);
  if (!order) return undefined;
  const { number, now } = order;
  const money = (minor: bigint) => showMoney({ minor, currency: now.currency });
  const received = { claimed: 0n, reported: 0n, confirmed: 0n };
  const { live } = await listMatches(pool, { order: id });
  for (const { trust, counts } of live) if (trust) received[trust] += counts;
  const { owed, over } = standing(now.total, received);
  const back = await goingBack(
    pool,
    live.map(({ payment }) => payment),
  );
  if (now.cancelled) return { say: [`Order ${number} is cancelled.`] };
  const paid = owed
    ? `${money(owed)} of ${money(now.total)} is still owed. Don't treat it as paid.`
    : received.confirmed >= now.total
      ? `It is paid in full, and the money is confirmed.`
      : `Your payment company says it is all paid. Your bank statement does not show all of it yet.`;
  return {
    say: [
      `Order ${number}, for ${now.customer}. ${paid}`,
      ...(back.size ? [BACK] : []),
      ...(over ? [`${money(over)} too much was paid.`] : []),
      ...(received.claimed
        ? [`${money(received.claimed)} is not proven, so we did not count it.`]
        : []),
      now.approved ? "It is approved as it stands." : "It is not approved yet.",
    ],
    next: owed ? ["How does an order become paid?"] : ["How do I get my orders into Excel?"],
  };
}
