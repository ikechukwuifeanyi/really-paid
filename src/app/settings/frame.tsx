import Link from "next/link";
import type { ReactNode } from "react";
import type { Person } from "../../auth/auth.ts";
import { type Action, may } from "../../auth/permissions.ts";
import { Shell } from "../shell.tsx";
import { Head } from "../ui/parts.tsx";
import { careNeeds } from "./care.tsx";
import { Centre } from "./centre.tsx";

const PLACES: { href: string; name: string; needs?: Action }[] = [
  { href: "/settings", name: "General" },
  { href: "/settings/sign-in", name: "Sign-in" },
  { href: "/settings/alerts", name: "Alerts" },
  { href: "/settings/ai", name: "AI", needs: "ai.manage" },
  { href: "/settings/people", name: "People", needs: "people.manage" },
  { href: "/settings/customers", name: "Customer data", needs: "customer.data" },
  { href: "/settings/backups", name: "Backups", needs: "care.manage" },
  { href: "/settings/system", name: "System", needs: "care.manage" },
];

/** Around every screen of the settings. A dot shows which of them has something to say. */
export async function Settings({
  person,
  at,
  title,
  about,
  children,
  button,
}: {
  person: Person;
  at: string;
  title: string;
  about?: ReactNode;
  children: ReactNode;
  button?: ReactNode;
}) {
  const places = PLACES.filter(({ needs }) => !needs || may(person.role, needs));
  const { trouble, newer } = await careNeeds(may(person.role, "care.manage"));
  const says: Record<string, string | undefined> = {
    "/settings/backups": trouble && "dot wrong",
    "/settings/system": newer && "dot",
  };
  return (
    <Shell person={person} at="/settings">
      <Head title="Settings" />
      {places.length > 1 && (
        <div className="finder sections">
          <nav aria-label="Settings">
            <Centre />
            {places.map(({ href, name }) => (
              <Link key={href} href={href} aria-current={href === at ? "page" : undefined}>
                {name}
                {says[href] && <span className={says[href]} role="img" aria-label="has news" />}
              </Link>
            ))}
          </nav>
        </div>
      )}
      <div className="setting">
        <div className="top">
          <div>
            <h2>{title}</h2>
            {about && <p className="soft">{about}</p>}
          </div>
          {button}
        </div>
        {children}
      </div>
    </Shell>
  );
}

/** One thing that can be set: what it does on one side, and the choice on the other. */
export const Choice = ({
  title,
  about,
  children,
}: {
  title: string;
  about: ReactNode;
  children: ReactNode;
}) => (
  <li>
    <div>
      <h3>{title}</h3>
      <p className="soft">{about}</p>
    </div>
    <div className="set">{children}</div>
  </li>
);
