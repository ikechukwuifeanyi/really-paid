import {
  ArrowLeftRight,
  Ban,
  CircleHelp,
  CopyCheck,
  DatabaseBackup,
  Link2Off,
  type LucideIcon,
  MessageSquareText,
  Plug,
  ReceiptText,
  ShieldQuestionMark,
  Store,
  TrendingDown,
  TrendingUp,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { standing } from "../../core/matching.ts";
import { showWhen } from "../../core/when.ts";
import type { Arrived } from "../../db/arrivals.ts";
import type { TroubledOrder } from "../../db/attention.ts";
import { inWords } from "../connections/health.tsx";
import type { needs } from "../needs.ts";
import { cameFrom, named } from "../orders/message.tsx";
import { money, PaymentRow, ReportRow } from "../payments/parts.tsx";
import { backupWords } from "../settings/care.tsx";

const Next = ({ href, children }: { href: string; children: ReactNode }) => (
  <div className="do">
    <Link className="button quiet" href={href}>
      {children}
    </Link>
  </div>
);

function OrderCase({ order }: { order: TroubledOrder }) {
  const { id, number, customer, currency, total, received, trouble, payments } = order;
  const { owed, over } = standing(total, received);
  const say = (minor: bigint) => money(minor, currency);
  const what = {
    lost: `${say(owed)} of ${say(total)} is not paid any more`,
    cancelled: `${say(received.reported + received.confirmed)} was paid, of ${say(total)}`,
    over: `${say(over)} too much, on an order of ${say(total)}`,
    part: `${say(owed)} still to pay, of ${say(total)}`,
  }[trouble];
  return (
    <li>
      <ReceiptText className="sign" size={22} aria-hidden="true" />
      <div className="what">
        <h2>
          Order {number}: {customer}
        </h2>
        <p className="problem">{what}</p>
        {payments.map((payment, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: one payment can be matched to it twice
          <p key={i}>
            <Link href={`/payments/${payment.id}`}>
              {say(payment.amount)} from {payment.payer ?? "someone with no name"}
            </Link>
            {payment.counts < payment.amount && `, of which ${say(payment.counts)} still counts`}
            {payment.counts > 0n && payment.trust === "claimed" && ", not proven"}
          </p>
        ))}
      </div>
      <Next href={`/orders/${id}`}>Open order {number}</Next>
    </li>
  );
}

const ArrivedCase = ({ order, children }: { order: Arrived; children: ReactNode }) => (
  <li>
    <Store className="sign" size={22} aria-hidden="true" />
    <div className="what">
      <h2>
        {order.customer}, {money(order.total, order.currency)}
      </h2>
      <p className="soft">
        {order.shop} · {showWhen({ from: order.at.getTime(), to: order.at.getTime() })}
      </p>
    </div>
    <Next href={`/orders/${order.id}`}>{children}</Next>
  </li>
);

/** What a kind belongs under on the first screen. */
export const GROUPS = {
  first: "Look at these first",
  answer: "We need your answer",
  sort: "New, to sort out",
} as const;

/** One kind of thing that waits: what it is, what to do about it, and each case. */
export type Kind = {
  id: string;
  group: keyof typeof GROUPS;
  Icon: LucideIcon;
  title: string;
  next: string;
  total: number;
  rows: ReactNode[];
};

/** Everything that waits, in the order to look at it. Only the kinds that have something. */
export function kindsOf(
  { found, sick, care }: Pick<Awaited<ReturnType<typeof needs>>, "found" | "sick" | "care">,
  manage: boolean,
): Kind[] {
  const orders = (some: { shown: TroubledOrder[]; total: number }) => ({
    total: some.total,
    rows: some.shown.map((order) => <OrderCase key={order.id} order={order} />),
  });
  const kinds: Kind[] = [
    {
      ...{ id: "connections", group: "first", Icon: Plug },
      title: "A connection has a problem",
      next: manage
        ? "Payments or orders may be missing until it is fixed."
        : "Ask an owner to fix it. Payments or orders may be missing until then.",
      total: sick.length,
      rows: sick.map(({ id, label, trouble }) => (
        <li key={`${id} ${trouble.what}`}>
          <Plug className="sign" size={22} aria-hidden="true" />
          <div className="what">
            <h2>{label}</h2>
            <p>{inWords(trouble, label)}</p>
          </div>
          {manage && <Next href={`/connections/${id}`}>Open {label}</Next>}
        </li>
      )),
    },
    {
      ...{ id: "backups", group: "first", Icon: DatabaseBackup },
      title: "Your backups have a problem",
      next: "If this computer breaks, you could lose your records.",
      total: care.length,
      rows: care.map(({ trouble, backups }) => (
        <li key={trouble}>
          <DatabaseBackup className="sign" size={22} aria-hidden="true" />
          <div className="what">
            <p>{backupWords(trouble, backups)}</p>
          </div>
          <Next href="/settings/backups">Open backups</Next>
        </li>
      )),
    },
    {
      ...{ id: "lost", group: "first", Icon: TrendingDown },
      title: "Money for an order is gone",
      next: "It was sent back, or it no longer counts. Ask the customer to pay again.",
      ...orders(found.lost),
    },
    {
      ...{ id: "back", group: "first", Icon: Undo2 },
      title: "A payment may be going back",
      next: "Your payment company says so. Check there before you give out goods.",
      total: found.back.total,
      rows: found.back.shown.map((payment) => (
        <PaymentRow key={payment.id} payment={payment}>
          <Next href={`/payments/${payment.id}`}>Check this payment</Next>
        </PaymentRow>
      )),
    },
    {
      ...{ id: "cancelled", group: "first", Icon: Ban },
      title: "A cancelled order was paid",
      next: "Give the money back, or use it for another order.",
      ...orders(found.cancelled),
    },
    {
      ...{ id: "apart", group: "first", Icon: ArrowLeftRight },
      title: "An order was changed in two places",
      next: "You changed it here, and the shop changed it there. Choose the right one.",
      total: found.apart.total,
      rows: found.apart.shown.map((order) => (
        <ArrivedCase key={order.id} order={order}>
          Compare order {order.number}
        </ArrivedCase>
      )),
    },
    {
      ...{ id: "twice", group: "answer", Icon: CopyCheck },
      title: "Is this money counted twice?",
      next: "A customer's payment and a payout to your bank are the same amount.",
      total: found.twice.total,
      rows: found.twice.shown.map(({ connection, lump }) => (
        <li key={lump.id}>
          <CopyCheck className="sign" size={22} aria-hidden="true" />
          <div className="what">
            <h2>{money(lump.amount, lump.currency)}</h2>
            <p>A payout, {showWhen(lump.when)}</p>
          </div>
          <Next href={`/connections/${connection}/lumps/${lump.id}`}>Compare them</Next>
        </li>
      )),
    },
    {
      ...{ id: "waiting", group: "answer", Icon: CircleHelp },
      title: "Is this new money?",
      next: "We are not sure, so we have not counted it yet.",
      total: found.waiting.total,
      rows: found.waiting.shown.map((report) => (
        <ReportRow key={report.id} report={report}>
          <Next href={`/reports/${report.id}`}>Answer</Next>
        </ReportRow>
      )),
    },
    {
      ...{ id: "claimed", group: "answer", Icon: ShieldQuestionMark },
      title: "Someone says they paid",
      next: "We have no proof yet. Check your bank app before you give out goods.",
      total: found.claimed.total,
      rows: found.claimed.shown.map((payment) => (
        <PaymentRow key={payment.id} payment={payment}>
          <Next href={`/payments/${payment.id}`}>Check this payment</Next>
        </PaymentRow>
      )),
    },
    {
      ...{ id: "over", group: "answer", Icon: TrendingUp },
      title: "A customer paid too much",
      next: "Keep what the order needs. Give the rest back, or use it for another order.",
      ...orders(found.over),
    },
    {
      ...{ id: "part", group: "answer", Icon: TrendingDown },
      title: "A customer paid too little",
      next: "Ask for the rest. If it has come, match it to the order.",
      ...orders(found.part),
    },
    {
      ...{ id: "arrived", group: "sort", Icon: Store },
      title: "New orders to approve",
      next: "Check each order, then approve it.",
      total: found.arrived.total,
      rows: found.arrived.shown.map((order) => (
        <ArrivedCase key={order.id} order={order}>
          Look at order {order.number}
        </ArrivedCase>
      )),
    },
    {
      ...{ id: "messages", group: "sort", Icon: MessageSquareText },
      title: "Messages that may be orders",
      next: "Make an order from each one, or say that it is not an order.",
      total: found.messages.total,
      rows: found.messages.shown.map(({ id, body, at, by, pasted, file }) => (
        <li key={id}>
          <MessageSquareText className="sign" size={22} aria-hidden="true" />
          <div className="what">
            <p className="wrote">
              {body.length > 200 ? `${body.slice(0, 200)}…` : body || (file && named(file))}
            </p>
            <p className="soft">
              {cameFrom({ by, pasted, file })}, {showWhen({ from: at.getTime(), to: at.getTime() })}
            </p>
          </div>
          <Next href={`/orders/messages/${id}`}>Open this message</Next>
        </li>
      )),
    },
    {
      ...{ id: "loose", group: "sort", Icon: Link2Off },
      title: "Payments with no order",
      next: "Match each one to its order, or say that it is not for an order.",
      total: found.loose.total,
      rows: found.loose.shown.map(({ payment, free }) => (
        <PaymentRow key={payment.id} payment={payment}>
          {free < payment.amount && (
            <p className="more">
              <Link2Off size={16} aria-hidden="true" /> {money(free, payment.currency)} of it has no
              order
            </p>
          )}
          <Next href={`/payments/${payment.id}`}>Say what it is for</Next>
        </PaymentRow>
      )),
    },
  ];
  return kinds.filter(({ total }) => total);
}
