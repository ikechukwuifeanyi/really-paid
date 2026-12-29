import { FileSpreadsheet } from "lucide-react";
import Link from "next/link";
import { may } from "../../auth/permissions.ts";
import { PAGE, readPage } from "../../core/pages.ts";
import { showClock, showDay } from "../../core/when.ts";
import { paidGoingBack } from "../../db/back.ts";
import { listOrders, type OrderFilter } from "../../db/orders.ts";
import { database } from "../../db/pool.ts";
import { mayView } from "../guard.ts";
import { money } from "../payments/parts.tsx";
import { Shell } from "../shell.tsx";
import { Lost, NoOrders } from "../ui/drawings.tsx";
import { Going } from "../ui/going.tsx";
import { Pages } from "../ui/pages.tsx";
import { asked, Empty, Finder, grouped, Head } from "../ui/parts.tsx";
import { approvalWord } from "./approval.tsx";
import { PaidCoin, PaidMore, paidWord } from "./matches.tsx";

export const metadata = { title: "Orders · Really Paid" };

type Show = NonNullable<OrderFilter["show"]>;
const CHOICES: [Show, string][] = [
  ["approve", "To approve"],
  ["owed", "Still owed"],
  ["paid", "Paid"],
  ["cancelled", "Cancelled"],
];
type Asked = Partial<Record<"page" | "show" | "find", string | string[]>>;

export default async function Page({ searchParams }: { searchParams: Promise<Asked> }) {
  const me = await mayView("order.view");
  const given = await searchParams;
  const [page, find] = [readPage(asked(given.page)), asked(given.find)];
  const show = CHOICES.find(([value]) => value === asked(given.show))?.[0];
  const { orders, total: all } = await listOrders(database(), page, PAGE, {
    ...(show && { show }),
    find,
  });
  const back = await paidGoingBack(
    database(),
    orders.map(({ id }) => id),
  );
  const narrowed = new URLSearchParams({ ...(show && { show }), ...(find && { find }) });
  const nothing = all === 0 && !narrowed.size;
  return (
    <Shell person={me} at="/orders">
      <Head title="Orders" about="What customers ordered, and if they have paid.">
        {may(me.role, "order.send") && (
          <Link className="button quiet" href="/orders/files">
            <FileSpreadsheet size={18} aria-hidden="true" />
            Orders in Excel
          </Link>
        )}
      </Head>
      {!nothing && (
        <Finder
          at="/orders"
          name="show"
          choices={CHOICES}
          chosen={show ?? ""}
          find={find}
          label="Customer, product or number"
        />
      )}
      {grouped(orders, (order) => showDay(order.created.getTime())).map(([day, those]) => (
        <section key={those[0]?.id} aria-label={day}>
          <h2 className="day">{day}</h2>
          <ul className="rows">
            {those.map((order) => {
              const { id, number, customer, total, currency, cancelled, created } = order;
              const { words, tone } = paidWord(order);
              return (
                <li key={id} className={cancelled ? "over" : undefined}>
                  <PaidCoin {...order} />
                  <div className="what">
                    <Link className="cover" href={`/orders/${id}`}>
                      {customer}
                      <Going />
                    </Link>
                    <p className="soft">
                      Order {number} · {showClock(created.getTime())}
                      {!cancelled && order.approval !== "changed" && (
                        <> · {approvalWord(order.approval)}</>
                      )}
                    </p>
                    {!cancelled && order.approval === "changed" && (
                      <p className="problem">{approvalWord(order.approval)}</p>
                    )}
                    {back.has(id) && <p className="problem">The money may be going back</p>}
                  </div>
                  <div className="worth">
                    <strong>{money(total, currency)}</strong>
                    <span className={`word ${tone}`}>{words}</span>
                  </div>
                  <PaidMore {...order} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {nothing ? (
        <Empty drawing={<NoOrders />} title="No orders yet">
          <p>Paste a customer's message, or type an order. Then match it to the payment.</p>
        </Empty>
      ) : (
        orders.length === 0 && (
          <Empty
            drawing={<Lost />}
            title={all ? "This page does not exist" : "No order matches that"}
          >
            <Link href="/orders">Show all orders</Link>
          </Empty>
        )
      )}
      {orders.length > 0 && (
        <Pages at="/orders" query={narrowed} page={page} total={all} what="orders" />
      )}
    </Shell>
  );
}
