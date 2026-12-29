import { randomUUID } from "node:crypto";
import { Download, FileSpreadsheet, FileWarning } from "lucide-react";
import Link from "next/link";
import { readPage } from "../../../core/pages.ts";
import { showWhen } from "../../../core/when.ts";
import { database } from "../../../db/pool.ts";
import { countWaiting, listFiles, listStale, MOST_IN_FILE } from "../../../db/sent.ts";
import { Form } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Shell } from "../../shell.tsx";
import { Pages } from "../../ui/pages.tsx";
import { asked, Head } from "../../ui/parts.tsx";
import { makeFileForm } from "./actions.ts";

export const metadata = { title: "Excel files · Really Paid" };

const orders = (count: number) => (count === 1 ? "1 order" : `${count} orders`);

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const me = await mayView("order.send");
  const page = readPage(asked((await searchParams).page));
  const [waiting, files, stale] = await Promise.all([
    countWaiting(database()),
    listFiles(database(), page),
    listStale(database()),
  ]);
  return (
    <Shell person={me} at="/orders">
      <Head
        back={{ href: "/orders", to: "All orders" }}
        title="Orders in Excel"
        about="Put your approved orders into an Excel file. Each order goes in once. If you change and approve it again, it goes into the next file, marked as changed."
      />
      {waiting ? (
        <section className="card">
          <Form
            act={makeFileForm}
            button={`Make a file with ${orders(Math.min(waiting, MOST_IN_FILE))}`}
            busy="Making…"
            said="File made. Download it below"
            ask={{
              title: "Make this file?",
              about:
                "Each order goes into a file only once. Download the file and put it where you need it. You can download it again.",
              sure: "Make it",
            }}
          >
            <input type="hidden" name="id" value={randomUUID()} />
            <h2>
              {orders(waiting)} {waiting === 1 ? "is" : "are"} approved and waiting
            </h2>
            {waiting > MOST_IN_FILE && <p>One file holds {MOST_IN_FILE}. Make another after it.</p>}
          </Form>
        </section>
      ) : (
        <p className="notice">No approved order is waiting.</p>
      )}
      {stale.length > 0 && (
        <>
          <h2 className="day">Changed after you made the file</h2>
          <p className="soft">The files you downloaded still show the old version.</p>
          <ul className="rows">
            {stale.map(({ id, number, customer, cancelled, file }) => (
              <li key={id}>
                <FileWarning className="sign" size={22} aria-hidden="true" />
                <div className="what">
                  <Link className="cover" href={`/orders/${id}`}>
                    Order {number}: {customer}
                  </Link>
                  <p className="problem">
                    {cancelled
                      ? `Cancelled after file ${file} was made. Remove it there too.`
                      : `Changed after file ${file} was made. Approve the change to put it in the next file.`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <h2 className="day">Files</h2>
      {files.length === 0 && <p className="soft">None yet.</p>}
      <ul className="rows">
        {files.map(({ number, at, by, orders: count }) => (
          <li key={number}>
            <FileSpreadsheet className="sign" size={22} aria-hidden="true" />
            <div className="what">
              <a href={`/orders/files/${number}`} download className="cover">
                Download file {number}
              </a>
              <p className="soft">
                {orders(count)}, made by {by ?? "someone"},{" "}
                {showWhen({ from: at.getTime(), to: at.getTime() })}
              </p>
            </div>
            <Download className="soft" size={20} aria-hidden="true" />
          </li>
        ))}
      </ul>
      <Pages at="/orders/files" page={page} total={files[0]?.total ?? 0} what="files" />
    </Shell>
  );
}
