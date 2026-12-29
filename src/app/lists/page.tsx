import { ScrollText, Tags, Users } from "lucide-react";
import Link from "next/link";
import { LIST_KINDS } from "../../core/lists.ts";
import { showWhen } from "../../core/when.ts";
import { listsInUse } from "../../db/lists.ts";
import { database } from "../../db/pool.ts";
import { mayView } from "../guard.ts";
import { Shell } from "../shell.tsx";
import { Going } from "../ui/going.tsx";
import { Head } from "../ui/parts.tsx";
import { howMany, TITLES } from "./words.ts";

export const metadata = { title: "Lists · Really Paid" };

const ICONS = { customers: Users, products: Tags, balances: ScrollText };

export default async function Page() {
  const me = await mayView("list.view");
  const all = await listsInUse(database());
  return (
    <Shell person={me} at="/lists">
      <Head
        title="Lists"
        about="Your customers, your prices, and who owes you. We check every order against them."
      />
      <ul className="tiles">
        {LIST_KINDS.map((kind) => {
          const now = all.find((list) => list.kind === kind);
          const Icon = ICONS[kind];
          return (
            <li key={kind}>
              <Link href={`/lists/${kind}`} className="tile">
                <Icon size={24} aria-hidden="true" />
                <span>
                  <strong>{TITLES[kind].title}</strong>
                  <small>{TITLES[kind].about}</small>
                  <small className="now">
                    {now
                      ? `${howMany(kind, now.lines)}, since ${showWhen({ from: now.at.getTime(), to: now.at.getTime() })}`
                      : "No list yet"}
                  </small>
                </span>
                <Going />
              </Link>
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}
