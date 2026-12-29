import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { may } from "../../../auth/permissions.ts";
import { mayView } from "../../guard.ts";
import { needs } from "../../needs.ts";
import { Shell } from "../../shell.tsx";
import { Settled } from "../../ui/drawings.tsx";
import { Empty, Head } from "../../ui/parts.tsx";
import { kindsOf } from "../kinds.tsx";

export const metadata = { title: "To do · Really Paid" };

/** One kind of thing that waits, with every case. When it is done, the next kind is one press away. */
export default async function Page({ params }: { params: Promise<{ kind: string }> }) {
  const me = await mayView("payment.view");
  const manage = may(me.role, "connection.manage");
  const [{ kind }, all] = await Promise.all([params, needs(manage)]);
  const kinds = kindsOf(all, manage);
  const at = kinds.findIndex(({ id }) => id === kind);
  const here = kinds[at];
  const after = kinds[at + 1] ?? (at === 0 ? undefined : kinds[0]);
  const back = { href: "/", to: "Home" };
  return (
    <Shell person={me} at="/">
      {here ? (
        <>
          <Head back={back} title={here.title} about={here.next} />
          <ul className="rows">{here.rows}</ul>
          {here.total > here.rows.length && (
            <p className="soft after">
              These are the first {here.rows.length} of {here.total}. More show as you clear them.
            </p>
          )}
        </>
      ) : (
        <>
          <Head back={back} title="To do" />
          <Empty drawing={<Settled />} title="Nothing left here">
            {!after && <p>You are done for now.</p>}
          </Empty>
        </>
      )}
      {after && (
        <p className="after">
          <Link href={`/todo/${after.id}`}>
            Next: {after.title} ({after.total}) <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </p>
      )}
    </Shell>
  );
}
