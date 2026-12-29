import { Check, CircleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { Trouble } from "../../core/health.ts";
import { showWhen } from "../../core/when.ts";
import { type ConnectionRow, listConnections } from "../../db/connections.ts";
import { database } from "../../db/pool.ts";
import { CONNECTORS } from "../../receiving/connectors.ts";
import { Box, Form } from "../forms.tsx";
import { mayView } from "../guard.ts";
import { Shell } from "../shell.tsx";
import { Going } from "../ui/going.tsx";
import { Modal } from "../ui/modal.tsx";
import { Head } from "../ui/parts.tsx";
import { Provider } from "../ui/provider.tsx";
import { addToolForm } from "./actions.ts";
import { inWords, sickConnections } from "./health.tsx";
import { type Purpose, purposeOf } from "./purpose.ts";

export const metadata = { title: "Connections · Really Paid" };

const BRANDS = [...CONNECTORS.values()].filter(({ keys }) => keys);

function stateOf(row: ConnectionRow): string {
  if (row.disabled_at) return "Turned off";
  const asked = CONNECTORS.get(row.connector)?.keys ?? [];
  if (asked.some(({ name, opens, optional }) => !opens && !optional && !row.keys.includes(name)))
    return "Next: finish the setup";
  if (row.takes_orders)
    return row.last_out
      ? `Last order ${showWhen({ from: row.last_out.getTime(), to: row.last_out.getTime() })}`
      : "Waiting for the next order you approve";
  if (CONNECTORS.get(row.connector)?.mail && !row.last_at) return "Waiting for its first email";
  if (row.connector === "statement" && !row.has_format) return "No file has been counted yet";
  if (row.needs_format && !row.has_format)
    return row.messages ? "Next: tell us what each part means" : "Waiting for a first message";
  if (!row.last_at) return "No messages yet";
  const at = row.last_at.getTime();
  return `${row.connector === "statement" ? "Last file" : "Last message"} ${showWhen({ from: at, to: at })}`;
}

/** Naming it is all that is asked here. What comes next is on its own screen. */
const Add = ({
  icon,
  title,
  about,
  kind,
  label,
  start,
}: {
  icon: ReactNode;
  title: string;
  about: string;
  kind?: string;
  label: string;
  start?: string;
}) => (
  <li>
    <Modal
      look="plug"
      title={`Add ${["Bank account", "Any shop or form", "Any other tool", "Bank alerts by email", "Orders by email"].includes(title) ? title.toLowerCase() : title}`}
      about={about}
      open={
        <>
          {icon}
          <span>
            <strong>{title}</strong>
            <small>{about}</small>
          </span>
        </>
      }
    >
      <Form act={addToolForm} button="Continue" busy="Saving…">
        {kind && <input type="hidden" name="kind" value={kind} />}
        <Box label={label} name="label" defaultValue={start} maxLength={80} autoComplete="off" />
      </Form>
    </Modal>
  </li>
);

/** The screen is arranged by what a connection is for, not by who makes it. */
const TABS: { of: Purpose; name: string; about: string }[] = [
  {
    of: "money",
    name: "Payments",
    about: "Everything that tells you a payment came in. We count the same money only once.",
  },
  {
    of: "orders",
    name: "Orders",
    about: "Orders that come in on their own. You approve each one.",
  },
  {
    of: "out",
    name: "Where orders go",
    about: "After you approve an order, we can add it to these for you.",
  },
  {
    of: "tools",
    name: "Other tools",
    about: "Any app that can send payment messages to a web address.",
  },
];

function Row({ row, found }: { row: ConnectionRow; found: Trouble[] }) {
  const bad = found.length > 0 || row.problems > 0;
  return (
    <li className={row.disabled_at ? "over" : undefined}>
      <Provider connector={row.connector} />
      <div className="what">
        <Link className="cover" href={`/connections/${row.id}`}>
          {row.label}
          <Going />
        </Link>
        <p className="soft">{stateOf(row)}</p>
        {found.map((trouble) => (
          <p key={trouble.what} className="problem">
            {inWords(trouble, row.label)}
          </p>
        ))}
        {row.problems > 0 && !row.disabled_at && (
          <p className="problem">
            {row.problems === 1
              ? "1 message was not fully read"
              : `${row.problems} messages were not fully read`}
          </p>
        )}
      </div>
      {!row.disabled_at && (row.last_at || row.last_out) && !bad && (
        <span className="word confirmed">
          <Check size={16} aria-hidden="true" /> Working
        </span>
      )}
    </li>
  );
}

const brands = (of: Purpose) =>
  BRANDS.filter(({ name, mail }) => !mail && purposeOf(name) === of).map(
    ({ name, title, brings, takes, gives }) => (
      <Add
        key={name}
        icon={<Provider connector={name} />}
        title={title}
        about={gives ?? "It sends us each payment on its own. We check that every message is real."}
        kind={name}
        label={`What do you call this ${title} ${brings ? { orders: "shop", chats: "number" }[brings] : takes ? "connection" : "account"}?`}
        start={title}
      />
    ),
  );
const ADD: Record<Purpose, ReactNode> = {
  money: (
    <>
      <Add
        icon={<Provider connector="statement" />}
        title="Bank account"
        about="Send your bank statement as an Excel or CSV file. It is the best proof that money came in."
        kind="statement"
        label="What do you call this account?"
      />
      <Add
        icon={<Provider connector="bank-alerts" />}
        title="Bank alerts by email"
        about="Your bank emails you when money comes in. We read those emails and check they are really from the bank."
        kind="bank-alerts"
        label="What do you call this account?"
      />
      {brands("money")}
    </>
  ),
  orders: (
    <>
      {brands("orders")}
      <Add
        icon={<Provider connector="mail-orders" />}
        title="Orders by email"
        about="Customers email you their orders. We put each one in front of you to check."
        kind="mail-orders"
        label="What do you call this mailbox?"
      />
      <Add
        icon={<Provider connector="orders" />}
        title="Any shop or form"
        about="Another online shop, an order form, Zapier or n8n. You tell us once what each part means."
        kind="orders"
        label="What do you call this shop or form?"
      />
    </>
  ),
  out: brands("out"),
  tools: (
    <Add
      icon={<Provider connector="anything" />}
      title="Any other tool"
      about="Another POS, Zapier or n8n. It sends us payments. You tell us once what each part means."
      label="What do you call this tool?"
    />
  ),
};

export default async function Page({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const me = await mayView("connection.manage");
  const [{ show }, rows, sick] = await Promise.all([
    searchParams,
    listConnections(database()),
    sickConnections(),
  ]);
  const troubles = (row: ConnectionRow) => sick.find(({ id }) => id === row.id)?.found ?? [];
  const needsLook = (row: ConnectionRow) =>
    !row.disabled_at && (troubles(row).length > 0 || row.problems > 0);
  const tabs = TABS.map((tab) => {
    const its = rows.filter(({ connector }) => purposeOf(connector) === tab.of);
    return { ...tab, its, bad: its.some(needsLook) };
  });
  // What has a problem is never left behind a tab that nobody opened.
  const open =
    tabs.find(({ of }) => of === show) ??
    tabs.find(({ bad }) => bad) ??
    (tabs[0] as (typeof tabs)[0]);
  return (
    <Shell person={me} at="/connections">
      <Head title="Connections" about="Connect the places where money and orders come in." />
      <div className="finder">
        <nav aria-label="Kinds of connection">
          {tabs.map(({ of, name, its, bad }) => (
            <Link
              key={of}
              href={`/connections?show=${of}`}
              aria-current={of === open.of ? "true" : undefined}
            >
              {name}
              {its.length > 0 && <span className="many">{its.length}</span>}
              {bad && <CircleAlert size={16} role="img" aria-label="has a problem" />}
            </Link>
          ))}
        </nav>
      </div>
      <p className="soft">{open.about}</p>
      {open.its.length > 0 && (
        <>
          <h2 className="day">Connected</h2>
          <ul className="rows">
            {open.its.map((row) => (
              <Row key={row.id} row={row} found={troubles(row)} />
            ))}
          </ul>
        </>
      )}
      <h2 className="day">{open.its.length > 0 ? "Add another" : "Add the first one"}</h2>
      <ul className="plugs">{ADD[open.of]}</ul>
      <p className="soft whose">
        Names and logos belong to their companies. They show what you can connect. These companies
        did not make or approve Really Paid.
      </p>
    </Shell>
  );
}
