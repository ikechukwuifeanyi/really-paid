import { FileText, Layers } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ALERT_ROLES, alertFields, guessAlert, seemsIn } from "../../../connections/alerts.ts";
import { fieldsOf, guess, ROLES } from "../../../connections/anything.ts";
import { canLookUp } from "../../../connections/contract.ts";
import { guessOrder, ORDER_ROLES } from "../../../connections/orders.ts";
import { showClock, showWhen } from "../../../core/when.ts";
import { newestFrom } from "../../../db/arrivals.ts";
import { listTalk } from "../../../db/chats.ts";
import { newestReport, openConnection, recentProblems, sampleOf } from "../../../db/connections.ts";
import { listFiles } from "../../../db/files.ts";
import { newestLookup } from "../../../db/lookups.ts";
import { listLumps } from "../../../db/lumps.ts";
import { mailboxState } from "../../../db/mailboxes.ts";
import { outTo } from "../../../db/out.ts";
import { database } from "../../../db/pool.ts";
import { CONNECTORS } from "../../../receiving/connectors.ts";
import { UUID } from "../../form-data.ts";
import { AskFirst, PersonButton as ChangeButton, Form, KeyBoxes } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { WentThere } from "../../orders/going-out.tsx";
import { money } from "../../payments/parts.tsx";
import { Shell } from "../../shell.tsx";
import { Copy } from "../../ui/copy.tsx";
import { Head } from "../../ui/parts.tsx";
import { Provider } from "../../ui/provider.tsx";
import { Upload } from "../../upload.tsx";
import { addressForm, changeToolForm, keysForm, previewForm, saveFieldsForm } from "../actions.ts";
import { Fields } from "../fields.tsx";
import { inWords, sickConnections } from "../health.tsx";
import { bankSays, lookupProblem, mailboxProblem } from "../lumps.tsx";
import { purposeOf } from "../purpose.ts";

export const metadata = { title: "Connection · Really Paid" };

const at = (time: Date) => showWhen({ from: time.getTime(), to: time.getTime() });

const fileStatus = ({ approved, lines }: { approved: boolean; lines: number | null }) => {
  if (!approved) return "Not counted yet: open it to check";
  if (lines === null) return "Counting. The number will show here soon.";
  return `Counted: ${lines.toLocaleString("en-GB")} ${lines === 1 ? "line" : "lines"} of money in`;
};

/** Nobody has to load anything again: the page shows it when it comes. */
const Expecting = ({ children }: { children: ReactNode }) => (
  <p className="expecting" role="status">
    <span aria-hidden="true" />
    {children}
  </p>
);

const NEW_ADDRESS = {
  title: "Make a new address?",
  about:
    "The old address stops now. Nothing comes in until you paste the new one into your tool. You will see it only once.",
  risky: true,
};

const Step = ({
  at,
  title,
  children,
}: {
  at?: number | undefined;
  title: string;
  children: ReactNode;
}) => (
  <section className="card stack step">
    <h2>
      {at && (
        <span className="number" aria-hidden="true">
          {at}
        </span>
      )}
      {title}
    </h2>
    {children}
  </section>
);

/** The steps lie open until it works. From then on they wait behind one line. */
const Setup = ({
  folded,
  open,
  children,
  name = "Address, steps and keys",
}: {
  folded: boolean;
  open: boolean;
  name?: string;
  children: ReactNode;
}) =>
  folded ? (
    <details className="card fold setup" open={open}>
      <summary>{name}</summary>
      {children}
    </details>
  ) : (
    children
  );

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const me = await mayView("connection.manage");
  const { id } = await params;
  const row = UUID.test(id) ? await openConnection(database(), id) : undefined;
  if (!row) notFound();
  const off = row.disabled_at !== null;
  const ofOrders = row.connector === "orders";
  const ofAlerts = row.connector === "bank-alerts";
  const chosen = ofOrders || row.connector === "anything";
  const sample =
    (chosen || ofAlerts) && !off
      ? await sampleOf(database(), id, ofAlerts ? seemsIn : undefined)
      : undefined;
  const fields = !sample
    ? []
    : ofAlerts
      ? alertFields(sample.body)
      : fieldsOf(sample.body, ofOrders);
  const files = row.connector === "statement" ? await listFiles(database(), id) : [];
  const problems = await recentProblems(database(), id);
  const brand = CONNECTORS.get(row.connector);
  const newest = brand?.keys && (await newestReport(database(), id));
  const arrived = brand?.brings ? await newestFrom(database(), id) : undefined;
  const chats = brand?.brings === "chats";
  const mailbox = brand?.mail && (await mailboxState(database(), id));
  const talk = chats ? await listTalk(database(), id) : [];
  const canLook = !off && !!brand && canLookUp(brand, row.keys);
  const looked = brand?.fetch && (await newestLookup(database(), id));
  const lumps = brand?.fetch ? await listLumps(database(), id) : [];
  const sick = off ? undefined : (await sickConnections()).find((one) => one.id === id);
  // Once it works, how it was set up is seldom needed again.
  const out = brand?.takes && (await outTo(database(), id));
  const set =
    (!!row.last_at || !!out) &&
    (row.has_address || !!brand?.mail || !!out) &&
    (!brand?.needsFormat || row.has_format) &&
    !!brand?.keys?.every(
      ({ name, opens, optional }) => opens || optional || row.keys.includes(name),
    );
  const direct = !!brand?.mail || !!out;
  const check =
    brand &&
    (chats && brand.mail ? (
      <>
        <p>
          To test it, email an order to it from another address, such as “2 bags of rice”. After two
          minutes it shows under <Link href="/orders">Orders</Link>.
        </p>
        {!row.last_at && <Expecting>Waiting for its first email</Expecting>}
      </>
    ) : chats ? (
      <p>
        To test it, send an order to your shop's number from another phone, such as “2 bags of
        rice”. After two minutes it shows under <Link href="/orders">Orders</Link>. We wait because
        customers often send an order in several messages.
      </p>
    ) : brand.brings === "orders" ? (
      <p>
        {arrived
          ? `Its newest order is ${arrived.number}, for ${money(arrived.total, arrived.currency)}. Compare it with your shop.`
          : "Place one small order in your shop. It will show here on its own, for you to approve."}
      </p>
    ) : newest ? (
      <p>
        The newest payment is <strong>{money(BigInt(newest.amount_minor), newest.currency)}</strong>
        , on{" "}
        {showWhen({
          from: newest.at.getTime(),
          to: (newest.until ?? newest.at).getTime(),
        })}
        . If the customer paid another amount, turn this off.
      </p>
    ) : (
      <>
        <p>Take one small payment. It will show here on its own. Check that the amount is right.</p>
        <Expecting>Waiting for the first payment</Expecting>
      </>
    ));
  const meaning = sample && fields.length > 0 && (
    <details open={!row.has_format}>
      <summary>
        {row.has_format ? "Change what each part means" : "Choose what each part means"}
      </summary>
      <p>
        This is the newest message. Tell us what each part is.{" "}
        {ofAlerts
          ? "Use an alert for money that came into this account."
          : ofOrders
            ? "If there are many products, you see only the first. If customers write orders in their own words, choose that field. You then fill in each order yourself."
            : "If your tool also sends unfinished payments, choose the status too."}
      </p>
      <Fields
        key={String(row.has_format)}
        preview={previewForm}
        save={saveFieldsForm}
        id={id}
        notice={sample.id}
        fields={fields.map(({ path, value }) => ({
          // A list shows its first item, and people don't count from 0.
          name: path.map((part) => (part === "0" ? "first" : part)).join(" › "),
          value: value.slice(0, 120),
        }))}
        guesses={ofAlerts ? guessAlert(fields) : ofOrders ? guessOrder(fields) : guess(fields)}
        meanings={Object.entries(ofAlerts ? ALERT_ROLES : ofOrders ? ORDER_ROLES : ROLES)}
        real={ofOrders ? "They are real orders. Add them." : "It is real money. Count it."}
        waiting={sample.waiting}
      />
    </details>
  );
  return (
    <Shell person={me} at="/connections">
      <Head
        back={{ href: `/connections?show=${purposeOf(row.connector)}`, to: "All connections" }}
        sign={<Provider connector={row.connector} />}
        title={row.label}
        about={off ? "This connection is off. Everything it sent before is kept." : undefined}
      />
      {sick?.found
        // The look-up has its own place below.
        .filter(({ what }) => what !== "lookup")
        .map((trouble) => (
          <p key={trouble.what} className="notice problem">
            {inWords(trouble, row.label)}
          </p>
        ))}
      {!off && chosen && (
        <Setup
          folded={row.has_address && row.has_format && !sample?.waiting}
          open={!!sick?.found.length}
        >
          <Step at={1} title="Your private address">
            <p>
              {row.has_address
                ? "Your tool has an address. If you make a new one, the old one stops."
                : "Make an address. Then paste it into your tool, where it asks for a web address or webhook."}
            </p>
            <Form
              act={addressForm}
              button={row.has_address ? "Make a new address" : "Make the address"}
              busy="Making…"
              {...(row.has_address && { look: "quiet" as const, ask: NEW_ADDRESS })}
            >
              <input type="hidden" name="id" value={id} />
            </Form>
          </Step>
          <Step at={2} title="What each part means">
            {!sample && (
              <>
                <p>
                  Now send one message from your tool, for{" "}
                  {ofOrders ? (
                    <>one order</>
                  ) : (
                    <>
                      a <strong>finished</strong> payment
                    </>
                  )}
                  .
                </p>
                <Expecting>Waiting for its first message</Expecting>
              </>
            )}
            {sample && !fields.length && (
              <p className="problem">
                A message came, but we can't read it. It must be JSON or a web form.
              </p>
            )}
            {meaning}
          </Step>
          {ofOrders ? (
            <Step at={3} title="Approve each order">
              <p>
                Anyone with the address could send an order. So you approve each one first. An order
                never counts as money.
              </p>
            </Step>
          ) : (
            <Step at={3} title="Do you trust this tool?">
              <p>
                {row.trusted
                  ? "You trust it, so its payments show as Reported."
                  : "Its payments show as Not proven, because anyone with the address could send one."}
              </p>
              <div className="row">
                <ChangeButton
                  act={changeToolForm}
                  id={id}
                  change={row.trusted ? "stop trusting" : "trust"}
                  ask={
                    row.trusted
                      ? {
                          title: "Stop trusting it?",
                          about:
                            "New payments from it will show as Not proven. Old ones stay as they are.",
                        }
                      : {
                          title: "Trust this tool?",
                          about:
                            "Anyone with its address could then make a payment look real. Only trust a tool that is your own.",
                          sure: "Yes, I trust it",
                          risky: true,
                        }
                  }
                >
                  {row.trusted ? "Stop trusting it" : "I trust this tool"}
                </ChangeButton>
              </div>
            </Step>
          )}
        </Setup>
      )}

      {out && out.total > 0 && <WentThere {...out} />}
      {out && set && !off && out.total === 0 && (
        <section className="card stack">
          <h2>It is connected</h2>
          <p>
            The next order you approve goes there on its own, as {brand?.takes?.as}. To send an
            older order, open it under <Link href="/orders">Orders</Link>.
          </p>
        </section>
      )}
      {brand?.keys && !off && set && !out && (
        <section className="card stack">
          <h2>The last things it sent</h2>
          {check}
          {mailbox && (
            <>
              <p className={mailbox.problem ? "problem" : "soft"}>
                {mailbox.problem
                  ? mailboxProblem(mailbox.problem)
                  : `We check this mailbox every minute. Last checked at ${showClock(mailbox.asked_at.getTime())}.`}
              </p>
              <div className="row">
                <ChangeButton act={changeToolForm} id={id} change="look now" said="Looking now">
                  Look now
                </ChangeButton>
              </div>
            </>
          )}
        </section>
      )}
      {brand?.keys && !off && (
        <Setup
          folded={set}
          open={!!sick?.found.length}
          {...(direct && { name: out ? "Steps and keys" : "Mailbox and steps" })}
        >
          {!direct && (
            <Step at={1} title="Your private address">
              <p>
                {row.has_address
                  ? "You have an address. If you make a new one, the old one stops."
                  : "Make an address first. You paste it in the next step."}
              </p>
              <Form
                act={addressForm}
                button={row.has_address ? "Make a new address" : "Make the address"}
                busy="Making…"
                {...(row.has_address && { look: "quiet" as const, ask: NEW_ADDRESS })}
              >
                <input type="hidden" name="id" value={id} />
              </Form>
            </Step>
          )}
          <Step
            at={direct ? 1 : 2}
            title={brand.mail ? "Use a mailbox just for this" : `At ${brand.title}`}
          >
            <ol className="points">
              {brand.steps?.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            {brand.pastes && (
              <div className="shown-once">
                <p>{brand.pastes.label}</p>
                <output>{brand.pastes.text}</output>
                <Copy text={brand.pastes.text} />
              </div>
            )}
          </Step>
          <Step at={direct ? 2 : 3} title={brand.mail ? "Open it" : out ? "Connect it" : "Its key"}>
            <Form
              act={keysForm}
              button={out ? "Connect" : "Save"}
              busy={out ? "Trying it…" : brand.mail ? "Opening the mailbox…" : "Saving…"}
              said={
                out ? `${brand.title} is connected` : brand.mail ? "The mailbox opens" : "Key saved"
              }
              ask={
                row.keys.length
                  ? {
                      title: "Replace what is saved?",
                      about:
                        "What you typed replaces what was saved. Boxes you left empty stay the same.",
                      sure: "Replace it",
                      risky: true,
                    }
                  : undefined
              }
            >
              <input type="hidden" name="id" value={id} />
              <KeyBoxes asked={brand.keys} saved={row.keys} />
            </Form>
          </Step>
          {ofAlerts && (
            <Step at={3} title="What each part means">
              {!sample && (
                <>
                  <p>When your bank's first alert comes, you tell us once what each part means.</p>
                  {mailbox && !mailbox.problem && (
                    <Expecting>Waiting for an alert from your bank</Expecting>
                  )}
                </>
              )}
              {sample && !fields.length && (
                <p className="problem">
                  An alert came, but we can't find the parts in it, such as “Amount: 5,000”.
                </p>
              )}
              {meaning}
            </Step>
          )}
          {!set && !out && (!ofAlerts || row.has_format) && (
            <Step at={brand.mail && !ofAlerts ? 3 : 4} title="Check it">
              {check}
            </Step>
          )}
        </Setup>
      )}
      {brand?.fetch && !off && (
        <Step at={set ? undefined : 5} title="Missed messages">
          {!canLook && (
            <p>
              This is off.{" "}
              {brand.brings
                ? "If an order does not reach us, you will not see it."
                : "If a message does not reach us, you will not see that payment until you send your bank statement."}{" "}
              To turn it on, add the optional {brand.brings ? "keys" : "key"}{" "}
              {set ? "under “Address, steps and keys”" : "in step 3"}.
            </p>
          )}
          {canLook && (
            <>
              <p>
                {looked
                  ? `Last checked ${at(looked.asked_at)}.`
                  : "We are checking for the first time."}{" "}
                We check {brand.title} every hour for anything we missed.
              </p>
              {looked?.problem && (
                <p className="problem">{lookupProblem(looked.problem, brand.title)}</p>
              )}
              <div className="row">
                <ChangeButton act={changeToolForm} id={id} change="look now" said="Checking now">
                  Check now
                </ChangeButton>
                <AskFirst
                  act={changeToolForm}
                  id={id}
                  change="remove lookup key"
                  look="bare"
                  said="The key is deleted"
                  title="Remove this key?"
                  about={
                    brand.brings
                      ? "The key is deleted here. If an order does not reach us, you will not see it."
                      : "The key is deleted here. If a message does not reach us, you will not see that payment until you send your bank statement."
                  }
                >
                  Remove this key
                </AskFirst>
              </div>
            </>
          )}
        </Step>
      )}
      {lumps.length > 0 && (
        <>
          <h2 className="day">Payouts to your bank</h2>
          <ul className="rows">
            {lumps.map((lump) => (
              <li key={lump.id}>
                <Layers className="sign" size={22} aria-hidden="true" />
                <div className="what">
                  <Link className="cover" href={`/connections/${id}/lumps/${lump.id}`}>
                    {showWhen(lump.when)}
                  </Link>
                  <p className="soft">{bankSays(lump)}</p>
                  {lump.unexplained !== 0n && (
                    <p className="problem">The payments in it do not add up to this amount</p>
                  )}
                  {lump.alsoCounted && (
                    <p className="problem">
                      This money may also be counted as a customer's payment
                    </p>
                  )}
                </div>
                <div className="worth">
                  <strong>{money(lump.amount, lump.currency)}</strong>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {talk.length > 0 && (
        <section className="card stack">
          <h2>Messages that are not orders</h2>
          <p className="soft">
            These don't look like orders. We delete each one after a day, unless you say it is an
            order.
          </p>
          <ul className="inner">
            {talk.map((one) => (
              <li key={one.id}>
                <strong>
                  {one.sender ?? "Someone"}, {at(one.at)}
                </strong>
                <p className="wrote">{one.words}</p>
                {!off && (
                  <ChangeButton
                    act={changeToolForm}
                    id={id}
                    change={`order ${one.id}`}
                    look="quiet"
                    ask={{
                      title: "Is it an order?",
                      about: "It goes to Orders, where you fill it in and approve it.",
                      sure: "Yes, it is",
                    }}
                  >
                    It is an order
                  </ChangeButton>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {brand?.limits && (
        <details className="card fold">
          <summary>{out ? "Good to know" : "What it can't show you"}</summary>
          <ul className="points">
            {brand.limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </details>
      )}

      {row.connector === "statement" && (
        <>
          {!off && (
            <section className="card stack">
              <h2>Send a statement</h2>
              <p className="soft">
                Send the statement of one account here, and use the same file type each time.
              </p>
              <Upload
                to={`/connections/${id}/files`}
                label="Statement file"
                hint="Excel or CSV, up to 10 MB. You check it before anything is counted."
              />
            </section>
          )}
          {files.length > 0 && (
            <>
              <h2 className="day">Files</h2>
              <ul className="rows">
                {files.map((file) => (
                  <li key={file.id}>
                    <FileText className="sign" size={22} aria-hidden="true" />
                    <div className="what">
                      <Link className="cover" href={`/connections/${id}/files/${file.id}`}>
                        Sent{" "}
                        {showWhen({
                          from: file.received_at.getTime(),
                          to: file.received_at.getTime(),
                        })}
                      </Link>
                      <p className={file.approved ? "soft" : "problem"}>{fileStatus(file)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {problems.length > 0 && (
        <section className="card stack">
          <h2>What we could not read</h2>
          <ul className="inner">
            {problems.map(({ received_at, problems: found }) => (
              <li key={received_at.toISOString()}>
                <strong>
                  {showWhen({ from: received_at.getTime(), to: received_at.getTime() })}
                </strong>
                {found.slice(0, 5).map(({ line, why }) => (
                  <p key={`${line} ${why}`}>
                    {line ? `Line ${line}: ` : ""}
                    {why}
                  </p>
                ))}
                {found.length > 5 && <p>And {found.length - 5} more.</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!off && (
        <div className="last">
          <AskFirst
            act={changeToolForm}
            id={id}
            change="turn off"
            look="bare"
            said={`${row.label} is turned off`}
            title={`Turn ${row.label} off?`}
            about={
              out
                ? "Approved orders stop going there, and the saved keys are deleted here. Orders already there stay."
                : "New messages stop coming in. Everything it sent before stays."
            }
          >
            Turn off
          </AskFirst>
        </div>
      )}
    </Shell>
  );
}
