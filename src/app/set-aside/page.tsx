import { readPage } from "../../core/pages.ts";
import { listSetAside } from "../../db/ledger.ts";
import { database } from "../../db/pool.ts";
import { mayView } from "../guard.ts";
import { ReportRow } from "../payments/parts.tsx";
import { Shell } from "../shell.tsx";
import { Settled } from "../ui/drawings.tsx";
import { Pages } from "../ui/pages.tsx";
import { asked, Empty, Head } from "../ui/parts.tsx";

export const metadata = { title: "Set aside · Really Paid" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const me = await mayView("payment.view");
  const page = readPage(asked((await searchParams).page));
  const { reports, total } = await listSetAside(database(), page);
  return (
    <Shell person={me} at="/payments">
      <Head
        back={{ href: "/payments", to: "All payments" }}
        title="Set aside"
        about="We keep these, but we do not count them."
      />
      {reports.length > 0 ? (
        <>
          <ul className="rows">
            {reports.map((report) => (
              <ReportRow key={report.id} report={report} />
            ))}
          </ul>
          <Pages at="/set-aside" page={page} total={total} what="reports" />
        </>
      ) : (
        <Empty drawing={<Settled />} title="You have not set anything aside" />
      )}
    </Shell>
  );
}
