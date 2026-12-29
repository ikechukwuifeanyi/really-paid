import { PencilLine } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { may } from "../../../auth/permissions.ts";
import { checkOrder } from "../../../core/checks.ts";
import { standing } from "../../../core/matching.ts";
import { showMoney } from "../../../core/money.ts";
import { changes, showQuantity } from "../../../core/order.ts";
import { showWhen } from "../../../core/when.ts";
import { markOf } from "../../../db/approvals.ts";
import { shopOf } from "../../../db/arrivals.ts";
import { goingBack } from "../../../db/back.ts";
import { namelessSince } from "../../../db/customers.ts";
import { allLists } from "../../../db/lists.ts";
import { listMatches, paymentsFor } from "../../../db/matches.ts";
import { messageOf } from "../../../db/messages.ts";
import { openOrder } from "../../../db/orders.ts";
import { listPlaces, outOf } from "../../../db/out.ts";
import { database } from "../../../db/pool.ts";
import { filesOf } from "../../../db/sent.ts";
import { UUID } from "../../form-data.ts";
import { AskFirst, PersonButton as ChangeButton } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Shell } from "../../shell.tsx";
import { Head } from "../../ui/parts.tsx";
import { approveForm, cancelOrderForm } from "../actions.ts";
import { Approve, Approved } from "../approval.tsx";
import { Doubts } from "../doubts.tsx";
import { GoingOut } from "../going-out.tsx";
import { Journey } from "../journey.tsx";
import { Matches, Paid, PaymentOffers } from "../matches.tsx";
import { Wrote } from "../message.tsx";
import { ShopSays } from "../shop-says.tsx";

export const metadata = { title: "Order · Really Paid" };

const on = (at: Date) => showWhen({ from: at.getTime(), to: at.getTime() });

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const me = await mayView("order.view");
  const { id } = await params;
  const order = UUID.test(id) ? await openOrder(database(), id) : undefined;
  if (!order) notFound();
  const { now, history, number } = order;
  const { cancelled } = now;
  const match = may(me.role, "payment.match");
  const [matches, offers, message, lists, files, shop, outs, places, nameless] = await Promise.all([
    listMatches(database(), { order: id }),
    match ? paymentsFor(database(), id) : [],
    messageOf(database(), id),
    allLists(database()),
    filesOf(database(), id),
    shopOf(database(), id),
    outOf(database(), id),
    listPlaces(database()),
    namelessSince(database(), id),
  ]);
  const back = await goingBack(database(), [
    ...matches.live.map(({ payment }) => payment),
    ...offers.map(({ one }) => one.id),
  ]);
  const checked = checkOrder(now, lists);
  const about = (line?: number) => checked.doubts.filter((doubt) => doubt.line === line);
  const received = { claimed: 0n, reported: 0n, confirmed: 0n };
  for (const { trust, counts } of matches.live) if (trust) received[trust] += counts;
  const { owed } = standing(now.total, received);
  const money = (minor: bigint) => showMoney({ minor, currency: now.currency });
  const approval = now.approved ? "approved" : history.some((v) => v.approved) ? "changed" : "none";
  const change = `${cancelled ? "open" : "cancel"} ${now.version}`;
  return (
    <Shell person={me} at="/orders">
      <Head
        back={{ href: "/orders", to: "All orders" }}
        title={
          <>
            Order {number}: {now.customer}
          </>
        }
        about={shop && `From ${shop.label}, order number ${shop.number}.`}
      />
      {cancelled && <p className="notice problem">This order is cancelled.</p>}
      {nameless && (
        <p className="notice">
          The customer was removed at their request, {on(nameless.at)}, by{" "}
          {nameless.by ?? "someone"}. The order and the payment stay.
        </p>
      )}
      {shop?.differs && (
        <ShopSays
          id={id}
          version={now.version}
          label={shop.label}
          may={may(me.role, "order.change")}
          {...shop.differs}
          what={
            shop.differs.order
              ? changes(now, { ...shop.differs.order, cancelled: false }, money)
              : []
          }
        />
      )}
      <div className="stands">
        <Paid total={now.total} currency={now.currency} {...{ received, cancelled }} />
        {!cancelled && (
          <Journey
            approval={approval}
            paid={standing(now.total, received).state}
            sent={
              files[0]?.version === now.version ||
              outs.some(({ state, version }) => state === "there" && version === now.version)
            }
            places={places.length > 0}
          />
        )}
      </div>
      <div className="two">
        <div>
          <section className="receipt" aria-labelledby="ordered">
            <h2 id="ordered">What was ordered</h2>
            <Doubts doubts={about()} />
            {checked.notes.map((note) => (
              <p key={note} className="soft">
                {note}
              </p>
            ))}
            <ul>
              {now.lines.map(({ what, quantity, price, amount }, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes on this page
                <li key={i}>
                  <p className="line">
                    <span>{what}</span>
                    <strong>{money(amount)}</strong>
                  </p>
                  <p className="soft">
                    {showQuantity(quantity)} at {money(price)}
                    {checked.products[i]?.unit && ` for one ${checked.products[i].unit}`}
                  </p>
                  <Doubts doubts={about(i + 1)} />
                </li>
              ))}
            </ul>
            <p className="line total">
              <span>Total</span>
              <strong>{money(now.total)}</strong>
            </p>
            {now.note && <p className="note">{now.note}</p>}
            {may(me.role, "order.change") && (
              <div className="row">
                {!cancelled && (
                  <Link className="button quiet" href={`/orders/${id}/change`}>
                    <PencilLine size={18} aria-hidden="true" />
                    Change it
                  </Link>
                )}
                {cancelled ? (
                  <ChangeButton
                    act={cancelOrderForm}
                    id={id}
                    change={change}
                    said={`Order ${number} is open again`}
                    ask={{
                      title: `Open order ${number} again?`,
                      about: "It becomes a normal order again, just as it was.",
                    }}
                  >
                    Open it again
                  </ChangeButton>
                ) : (
                  <AskFirst
                    act={cancelOrderForm}
                    id={id}
                    change={change}
                    said={`Order ${number} is cancelled`}
                    look="bare"
                    title={`Cancel order ${number}?`}
                    about={
                      <>
                        <p>We keep it with its history, and you can open it again.</p>
                        {matches.live.length > 0 && (
                          <p className="problem">
                            A customer paid for this order. Cancelling does not send the money back.
                          </p>
                        )}
                        {files[0] && (
                          <p>It is already in Excel file {files[0].file}. Take it out there too.</p>
                        )}
                        {outs
                          .filter(({ state }) => state === "there")
                          .map(({ connection, version, label, name }) => (
                            <p key={`${connection} ${version}`}>
                              It is in {label}: {name}. Take it out there too.
                            </p>
                          ))}
                      </>
                    }
                  >
                    Cancel this order
                  </AskFirst>
                )}
              </div>
            )}
          </section>
          {message && <Wrote message={message} />}
        </div>
        <div>
          {!cancelled && (
            <section className="card stack">
              {(approval !== "none" || !may(me.role, "order.approve")) && (
                <Approved approval={approval} by={now.approved} />
              )}
              {files[0] && (
                <p>
                  In Excel <Link href="/orders/files">file {files[0].file}</Link>, {on(files[0].at)}
                  {files[0].version < now.version && ". It is different now"}
                </p>
              )}
              {!now.approved && may(me.role, "order.approve") && (
                <Approve
                  act={approveForm}
                  id={id}
                  version={now.version}
                  doubts={checked.doubts.length}
                  mark={markOf(checked.doubts)}
                  number={number}
                  about={`${now.customer}, ${money(now.total)}. It then goes ${places.map(({ label }) => `to ${label}, and `).join("")}into your next Excel file.`}
                />
              )}
            </section>
          )}
          <GoingOut
            {...{ id, number, outs, places }}
            version={now.approved && !cancelled ? now.version : undefined}
            may={may(me.role, "order.send")}
          />
          {(matches.live.length > 0 || matches.undone.length > 0 || !cancelled) && (
            <section className="card stack">
              <h2>Payments for this order</h2>
              <Matches {...matches} show="order" change={match} back={back} />
              {match && !cancelled && owed > 0n && (
                <PaymentOffers offers={offers} order={id} number={number} back={back} />
              )}
            </section>
          )}
          <section className="card stack">
            <h2>History</h2>
            <ol className="trail">
              {history.map((version, i) => {
                const before = history[i + 1];
                const what = before
                  ? changes(before, version, money)
                  : version.version === 1
                    ? [
                        `${version.madeBy.startsWith("connection:") ? "sent it" : "typed it"}, for ${money(version.total)}`,
                      ]
                    : ["changed it"];
                return (
                  <li key={version.version}>
                    <span className="bead" aria-hidden="true" />
                    <div>
                      <p>
                        <strong>{version.by ?? "Someone"}</strong>{" "}
                        {what.length > 1
                          ? `${what.slice(0, -1).join(", ")} and ${what.at(-1)}`
                          : what[0]}
                      </p>
                      <small>{on(version.at)}</small>
                      {version.approved && (
                        <>
                          <p>
                            Approved like this by{" "}
                            <strong>{version.approved.by ?? "someone"}</strong>,{" "}
                            {on(version.approved.at)}
                            {version.approved.doubts.length > 0 && ", who was told:"}
                          </p>
                          {version.approved.doubts.map((doubt) => (
                            <small key={doubt}>{doubt}</small>
                          ))}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      </div>
    </Shell>
  );
}
