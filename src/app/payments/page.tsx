import { Archive } from "lucide-react";
import Link from "next/link";
import { may } from "../../auth/permissions.ts";
import type { Trust } from "../../core/joining.ts";
import { PAGE, readPage } from "../../core/pages.ts";
import { showDay } from "../../core/when.ts";
import { listPayments, listWaiting } from "../../db/ledger.ts";
import { database } from "../../db/pool.ts";
import { mayBeMissing, SomethingWrong, sickConnections } from "../connections/health.tsx";
import { mayView } from "../guard.ts";
import { Shell } from "../shell.tsx";
import { Lost, NoMoney } from "../ui/drawings.tsx";
import { Pages } from "../ui/pages.tsx";
import { asked, Empty, Finder, grouped, Head } from "../ui/parts.tsx";
import { PaymentRow, SURE_WORDS } from "./parts.tsx";

export const metadata = { title: "Payments · Really Paid" };

type Asked = Partial<Record<"page" | "sure" | "find", string | string[]>>;

export default async function Payments({ searchParams }: { searchParams: Promise<Asked> }) {
  const person = await mayView("payment.view");
  const given = await searchParams;
  const [page, find] = [readPage(asked(given.page)), asked(given.find)];
  const sure = SURE_WORDS.find(([trust]) => trust === asked(given.sure))?.[0] as Trust | undefined;
  const [{ payments, total }, waiting, sick] = await Promise.all([
    listPayments(database(), page, PAGE, { ...(sure && { sure }), find }),
    listWaiting(database(), 1),
    sickConnections(),
  ]);
  const manage = may(person.role, "connection.manage");
  const narrowed = new URLSearchParams({ ...(sure && { sure }), ...(find && { find }) });
  const nothing = total === 0 && !narrowed.size;
  return (
    <Shell person={person} at="/payments">
      <Head title="Payments" about="All the money that came in, and how sure we are.">
        <Link href="/set-aside" className="button quiet">
          <Archive size={18} aria-hidden="true" />
          Set aside
        </Link>
      </Head>
      <SomethingWrong sick={mayBeMissing(sick)} manage={manage} />
      {waiting.total > 0 && (
        <p className="notice">
          <span>
            <Link href="/todo/waiting">
              {waiting.total === 1 ? "1 payment needs" : `${waiting.total} payments need`} your
              answer
            </Link>{" "}
            before we count {waiting.total === 1 ? "it" : "them"}.
          </span>
        </p>
      )}
      {!nothing && (
        <Finder
          at="/payments"
          name="sure"
          choices={SURE_WORDS}
          chosen={sure ?? ""}
          find={find}
          label="Name, number or amount"
        />
      )}
      {grouped(payments, (payment) => showDay(payment.when.from)).map(([day, those]) => (
        <section key={those[0]?.id} aria-label={day}>
          <h2 className="day">{day}</h2>
          <ul className="rows">
            {those.map((payment) => (
              <PaymentRow key={payment.id} payment={payment} day />
            ))}
          </ul>
        </section>
      ))}
      {nothing ? (
        <Empty drawing={<NoMoney />} title="No payments yet">
          {manage ? (
            <Link className="button" href="/connections">
              Add your bank or payment company
            </Link>
          ) : (
            <p>Your first payment will show here.</p>
          )}
        </Empty>
      ) : (
        payments.length === 0 && (
          <Empty
            drawing={<Lost />}
            title={total ? "This page does not exist" : "No payment matches that"}
          >
            <Link href="/payments">Show all payments</Link>
          </Empty>
        )
      )}
      {payments.length > 0 && (
        <Pages at="/payments" query={narrowed} page={page} total={total} what="payments" />
      )}
    </Shell>
  );
}
