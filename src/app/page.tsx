import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { may } from "../auth/permissions.ts";
import { onlyHere } from "../config.ts";
import { starting } from "../core/starting.ts";
import { anyConnection } from "../db/connections.ts";
import { database } from "../db/pool.ts";
import { whatHappened } from "../db/starting.ts";
import { lastWeek } from "../db/week.ts";
import { SHOPS } from "../receiving/connectors.ts";
import { mayView } from "./guard.ts";
import { needs } from "./needs.ts";
import { Shell } from "./shell.tsx";
import { Starting } from "./starting.tsx";
import { GROUPS, type Kind, kindsOf } from "./todo/kinds.tsx";
import { NoMoney, Settled } from "./ui/drawings.tsx";
import { Going } from "./ui/going.tsx";
import { Empty, Head } from "./ui/parts.tsx";
import { WeekSoFar } from "./week.tsx";

/** One line for each kind of thing. Its own page has every case, so this screen stays short. */
const Line = ({ kind: { id, Icon, title, next, total } }: { kind: Kind }) => (
  <li>
    <Icon className="sign" size={22} aria-hidden="true" />
    <div className="what">
      <Link className="cover" href={`/todo/${id}`}>
        {title}
        <Going />
      </Link>
      <p className="soft">{next}</p>
    </div>
    <span className="many">
      {total}
      <ChevronRight size={18} aria-hidden="true" />
    </span>
  </li>
);

export default async function Home() {
  const me = await mayView("payment.view");
  const manage = may(me.role, "connection.manage");
  const [all, connected, happened, sums] = await Promise.all([
    needs(manage),
    anyConnection(database()),
    // Only an owner can do the first step, so only an owner is shown the guide.
    manage ? whatHappened(database(), SHOPS) : undefined,
    lastWeek(database()),
  ]);
  const guide = happened && starting(happened);
  const kinds = kindsOf(all, manage);
  return (
    <Shell person={me} at="/">
      <Head
        title="Home"
        about={
          all.total > 0
            ? `${all.total === 1 ? "1 thing needs" : `${all.total} things need`} you.`
            : undefined
        }
      />
      {guide && <Starting at={guide} onlyHere={onlyHere()} />}
      <WeekSoFar sums={sums} />
      {all.total === 0 && connected && !guide && (
        <Empty drawing={<Settled />} title="Nothing needs you now">
          <p>When something does, you will see it here.</p>
        </Empty>
      )}
      {!connected && guide?.next !== "connected" && (
        <Empty drawing={<NoMoney />} title="Nothing is connected yet">
          {manage ? (
            <Link className="button" href="/connections">
              Add your bank or payment company
            </Link>
          ) : (
            <p>Ask an owner to add your bank or payment company.</p>
          )}
        </Empty>
      )}
      {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((group) => {
        const here = kinds.filter((kind) => kind.group === group);
        return (
          here.length > 0 && (
            <section key={group} aria-labelledby={group} className="kind">
              <h2 id={group}>{GROUPS[group]}</h2>
              <ul className="rows">
                {here.map((kind) => (
                  <Line key={kind.id} kind={kind} />
                ))}
              </ul>
            </section>
          )
        );
      })}
    </Shell>
  );
}
