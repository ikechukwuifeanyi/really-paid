import { Lightbulb, Undo2 } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { Trust } from "../../core/joining.ts";
import { type Clue, type Received, type Standing, standing } from "../../core/matching.ts";
import { showWhen } from "../../core/when.ts";
import type { PaymentLine } from "../../db/ledger.ts";
import type { Match, Offer, OpenOrder, Undone } from "../../db/matches.ts";
import { Box, PersonButton as ChangeButton, Form } from "../forms.tsx";
import { money, Sureness } from "../payments/parts.tsx";
import { Coin, type Fill } from "../ui/coin.tsx";
import { Modal } from "../ui/modal.tsx";
import { matchForm, undoMatchForm } from "./match-actions.ts";

const on = (at: Date) => showWhen({ from: at.getTime(), to: at.getTime() });

/** A word and a shape for each, and the colour of how sure we are. */
const STATE: Record<Standing["state"], [fill: Fill, words: string, tone: string]> = {
  paid: ["full", "Paid", "confirmed"],
  awaiting: ["half", "Paid, awaiting confirmation", "reported"],
  part: ["part", "Part paid", "reported"],
  unpaid: ["open", "Not paid", "claimed"],
};
type Money = { total: bigint; received: Received; currency: string; cancelled: boolean };

export const paidWord = ({ total, received, cancelled }: Money) => {
  const [, words, tone] = STATE[standing(total, received).state];
  return cancelled ? { words: "Cancelled", tone: "soft" } : { words, tone };
};
export const PaidCoin = ({ total, received, cancelled }: Money) => {
  const [fill, , tone] = STATE[standing(total, received).state];
  return <Coin fill={cancelled ? "open" : fill} tone={cancelled ? "soft" : tone} large />;
};

/** What the one word leaves out: money that is missing, too much, only claimed, or for nothing. */
export function PaidMore({ total, received, currency, cancelled }: Money) {
  const { state, owed, over } = standing(total, received);
  const say = (minor: bigint) => money(minor, currency);
  const solid = received.reported + received.confirmed;
  if (cancelled)
    return solid > 0n ? (
      <p className="problem more">{say(solid)} was paid for this cancelled order</p>
    ) : null;
  return (
    <>
      {state === "part" && <p className="more">{say(owed)} still owed</p>}
      {received.claimed > 0n && owed > 0n && (
        <p className="more">
          {say(received.claimed)} more is not proven yet, so we did not count it.
        </p>
      )}
      {over > 0n && <p className="problem more">{say(over)} more was paid than ordered</p>}
    </>
  );
}

/** The answer to the one question this product is for. */
export function Paid(of: Money) {
  const { state } = standing(of.total, of.received);
  const [fill, words, tone] = STATE[state];
  if (of.cancelled) return <PaidMore {...of} />;
  return (
    <div className={`sure large ${tone}`}>
      <Coin fill={fill} tone={tone} large />
      <div>
        <strong>{words}</strong>
        {state === "awaiting" && (
          <span>Your payment company says so. It is not on your bank statement yet.</span>
        )}
        <PaidMore {...of} />
      </div>
    </div>
  );
}

/** Money that has gone from under a match, in words. */
function Shrunk({ match }: { match: Match }) {
  if (match.counts === match.amount) return null;
  const now = match.trust
    ? `Only ${money(match.counts, match.currency)} of it counts now, because some money was sent back or removed.`
    : "This payment is not counted any more, so it pays for nothing here.";
  return <p className="problem">{now}</p>;
}

/** Its payment company says that this money is being sent back. */
const GoingBack = () => (
  <p className="problem">This money may be going back. Check it before you give out goods.</p>
);

export function Matches({
  live,
  undone,
  show,
  change,
  back,
}: {
  live: Match[];
  undone: Undone[];
  show: "order" | "payment";
  /** Payments that are going back. A payment's own screen says it at the top. */
  back?: ReadonlySet<string>;
  change: boolean;
}) {
  const other = (m: { number: string; payment: string }, words: string) =>
    show === "order" ? words : `Order ${m.number}`;
  return (
    <>
      {live.length > 0 && (
        <ul className="inner">
          {live.map((match) => (
            <li key={match.id}>
              <Link
                className="line"
                href={show === "order" ? `/payments/${match.payment}` : `/orders/${match.order}`}
              >
                <span>
                  {other(match, match.payer ?? "No name given")}
                  {show === "payment" && `: ${match.customer}`}
                </span>
                <strong>{money(match.amount, match.currency)}</strong>
              </Link>
              {show === "order" && match.trust && <Sureness trust={match.trust} />}
              <Shrunk match={match} />
              {back?.has(match.payment) && <GoingBack />}
              <p className="soft">
                {match.alone
                  ? "Matched for you, because the customer wrote this order number in the transfer"
                  : `Matched by ${match.by ?? "someone"}`}
                , {on(match.at)}
              </p>
              {change && (
                <ChangeButton
                  act={undoMatchForm}
                  id={match.id}
                  change="undo"
                  said="Match undone"
                  ask={{
                    title: "Undo this match?",
                    about: `${money(match.amount, match.currency)} no longer counts for order ${match.number}. The payment stays, and can be matched again.`,
                    sure: "Undo it",
                    risky: true,
                  }}
                >
                  <Undo2 size={18} aria-hidden="true" />
                  Undo this match
                </ChangeButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {undone.length > 0 && (
        <details>
          <summary>
            {undone.length === 1 ? "1 undone match" : `${undone.length} undone matches`}
          </summary>
          <ul>
            {undone.map((match) => (
              <li key={match.id}>
                {money(match.amount, match.currency)}{" "}
                {show === "order" ? (
                  <Link href={`/payments/${match.payment}`}>from this payment</Link>
                ) : (
                  `for order ${match.number}`
                )}
                , undone by {match.by ?? "someone"}, {on(match.at)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

const WHY: Record<Clue, string> = {
  named: "your shop says this is the payment",
  amount: "the amount is exactly right",
  name: "the name is the same",
};
const Because = ({ why }: { why: Clue[] }) => {
  const text = why.map((one) => WHY[one]).join(", and ");
  return (
    <p className="because">
      <Lightbulb size={16} aria-hidden="true" />
      {`${text.charAt(0).toUpperCase()}${text.slice(1)}.`}
    </p>
  );
};

function MatchForm({
  payment,
  order,
  free,
  most,
  currency,
  number,
}: {
  payment: string;
  order?: string;
  free: bigint;
  most?: bigint;
  currency: string;
  /** Of the order, when it is known already. */
  number?: string;
}) {
  const about = (
    <>
      <input type="hidden" name="payment" value={payment} />
      <input type="hidden" name="seen" value={String(free)} />
      {order ? (
        <input type="hidden" name="order" value={order} />
      ) : (
        <Box label="Order number" name="number" inputMode="numeric" autoComplete="off" />
      )}
    </>
  );
  const amount = (label: string) => (
    <Box
      label={label}
      hint="Leave this empty to use all that is needed."
      name="amount"
      autoComplete="off"
      maxLength={30}
      required={false}
      defaultValue={most ? money(most, currency).replace("₦", "") : undefined}
    />
  );
  const words = {
    ...{ act: matchForm, button: "Match them", busy: "Saving…", said: "Matched" },
    // Typed in a pop-up, the number is the question already.
    ask: number
      ? {
          title: `Is this for order ${number}?`,
          about: "The order will show this money as paid. You can undo it.",
          sure: "Yes, match them",
        }
      : undefined,
  };
  // The amount that fits is nearly always right, so it is said, and only asked of who opens it.
  return most ? (
    <div className="match">
      <Form {...words} look="main">
        {about}
        <details>
          <summary>{money(most, currency)} of it counts</summary>
          {amount("How much of it")}
        </details>
      </Form>
    </div>
  ) : (
    <Form {...words}>
      {about}
      {amount("How much of it")}
    </Form>
  );
}

/** So many are plain to see. The best fit comes first. */
const FIRST = 3;
function Offers<T extends { id: string }>({
  offers,
  children,
}: {
  offers: Offer<T>[];
  children: (offer: Offer<T>) => ReactNode;
}) {
  if (!offers.length) return null;
  const list = (some: Offer<T>[]) => (
    <ul className="inner">
      {some.map((offer) => (
        <li key={offer.one.id}>{children(offer)}</li>
      ))}
    </ul>
  );
  const rest = offers.slice(FIRST);
  return (
    <>
      {list(offers.slice(0, FIRST))}
      {rest.length > 0 && (
        <details>
          <summary>Show {rest.length} more</summary>
          {list(rest)}
        </details>
      )}
    </>
  );
}

/** On an order: payments that may be for it. */
export const PaymentOffers = ({
  offers,
  order,
  number,
  back,
}: {
  back: ReadonlySet<string>;
  offers: Offer<PaymentLine>[];
  order: string;
  number: string;
}) => (
  <>
    <h3>Which payment is for it?</h3>
    <Offers offers={offers}>
      {({ one, why, most, free }) => (
        <>
          <Link className="line" href={`/payments/${one.id}`}>
            <span>{one.payer ?? one.words ?? "No name given"}</span>
            <strong>{money(free, one.currency)}</strong>
          </Link>
          <p className="soft">{showWhen(one.when)}</p>
          <Sureness trust={one.trust as Trust} />
          <Because why={why} />
          {back.has(one.id) && <GoingBack />}
          <MatchForm
            payment={one.id}
            order={order}
            free={free}
            most={most}
            currency={one.currency}
            number={number}
          />
        </>
      )}
    </Offers>
    <p className="soft">
      {offers.length > 0 ? "None of these? Open" : "No payment has this name or amount. Open"} the
      right one under <Link href="/payments">Payments</Link>, and type order number {number} there.
    </p>
  </>
);

/** On a payment: the orders it is for, and those it may be for. */
export const OrderOffers = ({
  offers,
  payment,
  free,
}: {
  offers: Offer<OpenOrder>[];
  payment: PaymentLine;
  free: bigint;
}) => (
  <>
    <p>{money(free, payment.currency)} of this payment has no order yet.</p>
    <Offers offers={offers}>
      {({ one, why, most }) => (
        <>
          <Link className="line" href={`/orders/${one.id}`}>
            <span>
              Order {one.number}: {one.customer}
            </span>
            <strong>{money(one.total, one.currency)}</strong>
          </Link>
          <Because why={why} />
          <MatchForm
            payment={payment.id}
            order={one.id}
            free={free}
            most={most}
            currency={one.currency}
            number={one.number}
          />
        </>
      )}
    </Offers>
    <Modal
      look={offers.length ? "quiet" : "main"}
      open="Match it by order number"
      title="Which order is it for?"
      about={`${money(free, payment.currency)} of this payment has no order yet. The order will show it as paid. You can undo it.`}
    >
      <MatchForm payment={payment.id} free={free} currency={payment.currency} />
    </Modal>
  </>
);
