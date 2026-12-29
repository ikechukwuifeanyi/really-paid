import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { may } from "../../../auth/permissions.ts";
import { showWhen } from "../../../core/when.ts";
import { noOrder } from "../../../db/attention.ts";
import { goingBack } from "../../../db/back.ts";
import { type Join, openPayment } from "../../../db/ledger.ts";
import { freeOf, listMatches, ordersFor } from "../../../db/matches.ts";
import { database } from "../../../db/pool.ts";
import { UUID } from "../../form-data.ts";
import { PersonButton as SayButton } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Matches, OrderOffers } from "../../orders/matches.tsx";
import { Shell } from "../../shell.tsx";
import { Coin } from "../../ui/coin.tsx";
import { Head } from "../../ui/parts.tsx";
import { Provider } from "../../ui/provider.tsx";
import { forOrderForm, stayedForm, undoForm } from "../actions.ts";
import { Facts, money, ReportButton, SAYS, SentBack, SHAPE, Sureness } from "../parts.tsx";

export const metadata = { title: "Payment · Really Paid" };

const on = (at: Date) => showWhen({ from: at.getTime(), to: at.getTime() });
const why = ({ by, reason, at }: Join) =>
  by ? `${by} added it on ${on(at)}: ${reason}.` : `Added for you: ${reason}.`;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const me = await mayView("payment.view");
  const { id } = await params;
  const found = UUID.test(id) ? await openPayment(database(), id) : undefined;
  if (!found) notFound();
  const { payment, joins, reports } = found;
  const live = joins.filter((join) => !join.undoneAt);
  const counted = reports.filter((report) => live.some(({ evidence }) => evidence === report.id));
  // A rule only ever swaps a report for a surer one of the same record. People need to see the rest.
  const takenOff = joins.filter((join) => join.undoneAt && join.undoneBy);
  const only = counted.length === 1;
  const match = may(me.role, "payment.match");
  const [matches, free, offers, said, back] = await Promise.all([
    listMatches(database(), { payment: id }),
    freeOf(database(), id),
    match ? ordersFor(database(), payment) : [],
    noOrder(database(), id),
    goingBack(database(), [id]),
  ]);
  const who = payment.payer ?? payment.words;
  return (
    <Shell person={me} at="/payments">
      <Head
        back={{ href: "/payments", to: "All payments" }}
        title={money(payment.amount, payment.currency)}
        about={
          <>
            {showWhen(payment.when)}
            {who && ` · ${who}`}
          </>
        }
      />
      {back.size > 0 && (
        <section className="warning">
          <h2>
            <TriangleAlert size={20} aria-hidden="true" /> This money may be going back
          </h2>
          <p>
            Your payment company says that all or part of this payment is being sent back, or that
            the customer's bank is asking for it. Check it there before you give out goods. If all
            of it went back, press Stop counting this.
          </p>
          {may(me.role, "payment.answer") && (
            <SayButton
              act={stayedForm}
              id={id}
              change="stayed"
              ask={{
                title: "Is the money still with you?",
                about: "We keep counting this payment, and this warning goes away.",
                sure: "Yes, I still have it",
              }}
            >
              I still have this money
            </SayButton>
          )}
        </section>
      )}
      <div className="two">
        <div>
          <section className="card stack">
            <h2>What this payment is for</h2>
            <Matches {...matches} show="payment" change={match} />
            {free > 0n && said && (
              <p>
                {said.by ?? "Someone"} said on {on(said.at)} that{" "}
                {matches.live.length ? "the rest" : "it"} is not for an order.
              </p>
            )}
            {match && free > 0n && <OrderOffers {...{ offers, payment, free }} />}
            {match && free > 0n && (
              <SayButton
                act={forOrderForm}
                id={id}
                change={said ? "for an order" : "no order"}
                look="bare"
                ask={
                  said
                    ? {
                        title: "Is this for an order?",
                        about: "It goes back to your Home list until you match it.",
                        sure: "Yes, it is",
                      }
                    : {
                        title: "Not for an order?",
                        about: `${money(free, payment.currency)} leaves your Home list. It still counts as money you received. You can change this later.`,
                        sure: "Yes, it is not",
                      }
                }
              >
                {said ? "This is for an order" : "This is not for an order"}
              </SayButton>
            )}
          </section>
        </div>
        <div>
          <section className="card stack">
            <Sureness trust={payment.trust} explain />
            <SentBack payment={payment} />
            <h2>{only ? "Where we saw it" : `Where we saw it: ${counted.length} places`}</h2>
            <ol className="trail">
              {counted.map((report) => {
                const join = live.find(({ evidence }) => evidence === report.id);
                return (
                  <li key={report.id}>
                    <Coin fill={SHAPE[report.trust]} tone={report.trust} />
                    <div>
                      <h3 className="from">
                        <Provider connector={report.connector} />
                        {report.connection}
                      </h3>
                      <p className={`word ${report.trust}`}>{SAYS[report.trust]}</p>
                      <Facts report={report} />
                      {join && <p className="soft">{why(join)}</p>}
                      {may(me.role, "payment.undo") && (
                        <ReportButton
                          act={undoForm}
                          report={report.id}
                          said={only ? "It is not counted any more" : "Removed from this payment"}
                          ask={
                            only
                              ? {
                                  title: "Stop counting this money?",
                                  about: (
                                    <>
                                      <p>
                                        We remove this payment from your totals, and ask you again
                                        what it is.
                                      </p>
                                      {matches.live.length > 0 && (
                                        <p className="problem">
                                          It is matched to an order. That order will show less paid.
                                        </p>
                                      )}
                                    </>
                                  ),
                                  risky: true,
                                }
                              : {
                                  title: "Is this a different payment?",
                                  about:
                                    "We separate it from this payment, and ask you what it is.",
                                  sure: "Separate it",
                                  risky: true,
                                }
                          }
                        >
                          {only ? "Stop counting this" : "This is a different payment"}
                        </ReportButton>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
          {takenOff.length > 0 && (
            <section className="card stack">
              <h2>Removed</h2>
              {takenOff.map((join) => {
                const report = reports.find((r) => r.id === join.evidence);
                return (
                  <p key={`${join.evidence} ${join.at.getTime()}`}>
                    <Link href={`/reports/${join.evidence}`}>
                      {report && money(report.amount, report.currency)} from {report?.connection}
                    </Link>
                    <small>
                      {join.undoneBy} removed it on {join.undoneAt && on(join.undoneAt)}.
                    </small>
                  </p>
                );
              })}
            </section>
          )}
        </div>
      </div>
    </Shell>
  );
}
