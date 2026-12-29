import Link from "next/link";
import { notFound } from "next/navigation";
import { may } from "../../../auth/permissions.ts";
import { findPayments, findReports } from "../../../db/ledger.ts";
import { question } from "../../../db/payments.ts";
import { database } from "../../../db/pool.ts";
import { UUID } from "../../form-data.ts";
import { mayView } from "../../guard.ts";
import {
  bringBackForm,
  otherMoneyForm,
  sameMoneyForm,
  setAsideForm,
} from "../../payments/actions.ts";
import {
  Facts,
  money,
  PaymentRow,
  ReportButton,
  ReportRow,
  Sureness,
} from "../../payments/parts.tsx";
import { Shell } from "../../shell.tsx";
import { Head } from "../../ui/parts.tsx";

export const metadata = { title: "Payment to check · Really Paid" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const me = await mayView("payment.view");
  const { id } = await params;
  const [report] = UUID.test(id) ? await findReports(database(), [id]) : [];
  if (!report) notFound();
  const asked = report.state === "waiting" ? await question(database(), id) : undefined;
  const [payments, rivals] = await Promise.all([
    findPayments(database(), asked?.payments ?? []),
    findReports(database(), asked?.waiting ?? []),
  ]);
  const mayAnswer = may(me.role, "payment.answer");
  const mayAside = may(me.role, "payment.set_aside");
  const says = (
    <section className="card stack">
      <h2>{report.connection} says</h2>
      <Sureness trust={report.trust} explain />
      <Facts report={report} />
    </section>
  );
  return (
    <Shell person={me} at="/payments">
      <Head
        back={{ href: "/payments", to: "All payments" }}
        title={asked ? "Is this new money?" : "A payment"}
        about={
          asked
            ? `We have not counted it yet, because ${asked.reason}.`
            : report.state === "set aside"
              ? "You set this aside, so we do not count it."
              : report.state === "replaced"
                ? "We do not count this one, because a better proof of the same payment came in later."
                : undefined
        }
      />
      {report.payment && (
        <p className="notice">
          <span>
            We counted this. <Link href={`/payments/${report.payment}`}>See its payment</Link>
          </span>
        </p>
      )}
      {!asked && (
        <>
          {says}
          {report.state === "set aside" && mayAside && (
            <ReportButton
              act={bringBackForm}
              report={id}
              said="It is back. Tell us what it is"
              ask={{
                title: "Bring it back?",
                about: "We will ask you again what it is before we count it.",
              }}
            >
              Bring it back
            </ReportButton>
          )}
        </>
      )}
      {asked && (
        <div className="two">
          <div>{says}</div>
          <div>
            {payments.length > 0 && (
              <section className="card stack">
                <h2>This may be the same money as</h2>
                <ul className="inner">
                  {payments.map((payment) => (
                    <PaymentRow key={payment.id} payment={payment}>
                      {mayAnswer && (
                        <div className="do wide">
                          <ReportButton
                            act={sameMoneyForm}
                            report={id}
                            payment={payment.id}
                            main={payments.length === 1}
                            said="Joined, and counted once"
                            ask={{
                              title: "Is it the same money?",
                              about: `We join them into one payment of ${money(payment.amount, payment.currency)} and count it once. You can separate them later.`,
                              sure: "Yes, it is the same",
                            }}
                          >
                            This is the same money
                          </ReportButton>
                        </div>
                      )}
                    </PaymentRow>
                  ))}
                </ul>
              </section>
            )}
            {rivals.length > 0 && (
              <section className="card stack">
                <h2>These look the same, and are waiting too</h2>
                <p className="soft">
                  Count one of them first. Then we can ask if this is the same money.
                </p>
                <ul className="inner">
                  {rivals.map((rival) => (
                    <ReportRow key={rival.id} report={rival} />
                  ))}
                </ul>
              </section>
            )}
            {mayAnswer && (
              <section className="card stack">
                <h2>Is it a new payment?</h2>
                {/* Counting twice is the worst mistake, so this is never the easy choice beside a match. */}
                <ReportButton
                  act={otherMoneyForm}
                  report={id}
                  main={payments.length === 0}
                  said="Counted as a new payment"
                  ask={{
                    title: "Count it as a new payment?",
                    about: `${money(report.amount, report.currency)} is added to your total. If you already have this payment, the money will be counted twice.`,
                    sure: "Count it",
                  }}
                >
                  Yes, count it as new
                </ReportButton>
              </section>
            )}
            {mayAside && (
              <section className="card stack">
                <h2>Is it not a customer payment?</h2>
                <p className="soft">
                  Set it aside if it is false, or not from a customer. You can bring it back.
                </p>
                <ReportButton
                  act={setAsideForm}
                  report={id}
                  said="Set aside, and not counted"
                  ask={{
                    title: "Set this aside?",
                    about: `${money(report.amount, report.currency)} will not be counted anywhere. If it is real money, nobody will see that it came. You can bring it back.`,
                    risky: true,
                  }}
                >
                  Set it aside
                </ReportButton>
              </section>
            )}
          </div>
        </div>
      )}
    </Shell>
  );
}
