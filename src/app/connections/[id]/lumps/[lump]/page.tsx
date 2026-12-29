import { Banknote, Undo2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { showWhen } from "../../../../../core/when.ts";
import { listLumps, lumpParts } from "../../../../../db/lumps.ts";
import { database } from "../../../../../db/pool.ts";
import { UUID } from "../../../../form-data.ts";
import { PersonButton as SayButton } from "../../../../forms.tsx";
import { mayView } from "../../../../guard.ts";
import { notLumpForm } from "../../../../payments/actions.ts";
import { money } from "../../../../payments/parts.tsx";
import { Shell } from "../../../../shell.tsx";
import { Head } from "../../../../ui/parts.tsx";
import { bankSays } from "../../../lumps.tsx";

export const metadata = { title: "Payout · Really Paid" };

export default async function Page({ params }: { params: Promise<{ id: string; lump: string }> }) {
  const me = await mayView("connection.manage");
  const { id, lump: wanted } = await params;
  const [lump] = UUID.test(id) && UUID.test(wanted) ? await listLumps(database(), id, wanted) : [];
  if (!lump) notFound();
  const parts = await lumpParts(database(), lump.id);
  const show = (minor: bigint) => money(minor, lump.currency);
  const missing = parts.filter(({ kind, payment }) => kind === "payment" && !payment).length;
  const sums: [string, bigint][] = [
    [lump.payments === 1 ? "1 payment" : `${lump.payments} payments`, lump.paid],
    ["Less fees", -lump.fees],
    ["Less money sent back", -lump.sentBack],
    ...(lump.unexplained
      ? ([["Not explained by the payment company", lump.unexplained]] as [string, bigint][])
      : []),
    ["Paid to your bank", lump.amount],
  ];
  return (
    <Shell person={me} at="/connections">
      <Head
        back={{ href: `/connections/${id}`, to: "Back to the connection" }}
        title={show(lump.amount)}
        about={`A payout, ${showWhen(lump.when)}. ${bankSays(lump)}.`}
      />
      {lump.alsoCounted && (
        <section className="warning">
          <p>
            Your bank statement has a customer payment of the same amount. If that is this payout,
            the money is counted twice.{" "}
            <Link href={`/payments/${lump.alsoCounted}`}>Open that payment</Link>, and stop counting
            it if it is.
          </p>
          <SayButton
            act={notLumpForm}
            id={lump.alsoCounted}
            change="not a lump"
            ask={{
              title: "Did a customer pay that?",
              about: "We keep counting both, and this warning goes away.",
              sure: "Yes, a customer paid",
            }}
          >
            No, a customer paid that
          </SayButton>
        </section>
      )}
      <section className="card stack">
        <h2>How it adds up</h2>
        <dl className="adds">
          {sums.map(([name, minor]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{show(minor)}</dd>
            </div>
          ))}
        </dl>
      </section>
      {missing > 0 && (
        <p className="notice problem">
          {missing === 1 ? "1 payment in it is" : `${missing} payments in it are`} not in your list.
        </p>
      )}
      <h2 className="day">What is inside</h2>
      <ul className="rows">
        {parts.map((part, i) => {
          const name =
            part.kind === "reversal"
              ? `Sent back, from ${part.record}`
              : (part.payer ?? part.record);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes
            <li key={i}>
              {part.kind === "reversal" ? (
                <Undo2 className="sign" size={22} aria-hidden="true" />
              ) : (
                <Banknote className="sign" size={22} aria-hidden="true" />
              )}
              <div className="what">
                {part.payment ? (
                  <Link className="cover" href={`/payments/${part.payment}`}>
                    {name}
                  </Link>
                ) : (
                  name
                )}
                {part.fee !== undefined && part.fee > 0n && (
                  <p className="soft">Fee {show(part.fee)}</p>
                )}
              </div>
              <div className="worth">
                <strong>{show(part.kind === "reversal" ? -part.amount : part.amount)}</strong>
              </div>
            </li>
          );
        })}
      </ul>
      {parts.length === 500 && <p>Only the first 500 are shown.</p>}
    </Shell>
  );
}
