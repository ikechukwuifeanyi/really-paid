import Link from "next/link";
import { showWhen } from "../../../core/when.ts";
import { database } from "../../../db/pool.ts";
import { aiInUse, spentNano } from "../../../db/readings.ts";
import { COMPANIES, companyOf, modelOf } from "../../../reader/ask.ts";
import { AskFirst, Box, Form } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Coin } from "../../ui/coin.tsx";
import { Drawing } from "../../ui/provider.tsx";
import { Settings } from "../frame.tsx";
import { aiForm, aiOffForm } from "./actions.ts";

export const metadata = { title: "AI · Really Paid" };

const NANO_PER_CENT = 10_000_000n;
const cents = (minor: bigint) => `$${minor / 100n}.${String(minor % 100n).padStart(2, "0")}`;
/** For a million tokens, from billionths of a dollar for one. */
const each = (nano: bigint) => `$${(Number(nano) / 1000).toFixed(2)}`;

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ with?: string | string[] }>;
}) {
  const me = await mayView("ai.manage");
  const [now, spent, asked] = await Promise.all([
    aiInUse(database()),
    spentNano(database()),
    searchParams,
  ]);
  const inUse = companyOf(now?.company);
  // While one is in use, its form waits until it is asked for.
  const chosen = typeof asked.with === "string" ? companyOf(asked.with) : undefined;
  const same = chosen !== undefined && chosen === inUse;
  const model = modelOf(now?.model);
  // Rounded up, so that it never looks like less than it is.
  const used = (spent + NANO_PER_CENT - 1n) / NANO_PER_CENT;
  const limit = BigInt(now?.limitCents ?? 0);
  return (
    <Settings
      person={me}
      at="/settings/ai"
      title="AI"
      about="AI can fill in an order from a customer’s message, and help to understand your questions. Everything works without it."
    >
      <section className="card stack">
        <div className="maker">
          <h2 className="from">
            {inUse && <Drawing {...inUse.logo} />}
            {now ? (model?.name ?? now.model) : "No AI in use"}
          </h2>
          <p className={`sure ${now ? "confirmed" : "soft"}`}>
            <Coin fill={now ? "full" : "open"} tone={now ? "confirmed" : "soft"} />
            <strong>
              {now
                ? `On, since ${showWhen({ from: now.at.getTime(), to: now.at.getTime() })}, by ${now.by ?? "someone"}`
                : "Off"}
            </strong>
          </p>
        </div>
        {now && !model && (
          <p className="problem">We no longer support this model. Choose another one below.</p>
        )}
        {(now || spent > 0n) && (
          <p className={now && used * 10n >= limit * 8n ? "problem" : undefined}>
            Used this month, at most: {cents(used)}
            {now && ` of ${cents(limit)}`}
            {now && (
              <progress
                value={Number(used)}
                max={Number(limit)}
                aria-label="How much of your limit is used"
              />
            )}
          </p>
        )}
      </section>
      <section aria-labelledby="whose">
        <h2 id="whose">Choose an AI company</h2>
        <p className="soft">
          You use your own key, and you pay that company directly.{" "}
          {inUse && !chosen && "Press the one you use to change its model or limit."}
        </p>
        <nav className="brands" aria-labelledby="whose">
          {COMPANIES.map(({ id, title, name, logo, models }) => (
            <Link
              key={id}
              href={`/settings/ai?with=${id}`}
              scroll={false}
              aria-current={id === chosen?.id ? "true" : undefined}
            >
              <Drawing {...logo} />
              <strong>{title}</strong>
              <small>
                {title === name ? `${models.length} models` : `${name}, ${models.length} models`}
              </small>
              {id === inUse?.id && <span className="badge">In use</span>}
            </Link>
          ))}
        </nav>
      </section>
      {chosen && (
        <section className="card stack" key={chosen.id}>
          <h2>
            {same ? "Change it" : now ? `Change to ${chosen.title}` : `Turn on ${chosen.title}`}
          </h2>
          <p className="notice">{chosen.terms}</p>
          <Form
            act={aiForm}
            button={same ? "Save" : now ? `Change to ${chosen.title}` : "Turn on AI"}
            busy="Checking the key…"
            ask={{
              title: same ? "Save these choices?" : `Send messages to ${chosen.name}?`,
              about: same
                ? "We use them from the next message."
                : `Messages that your staff choose go to ${chosen.place}. ${chosen.name} charges you for each one, up to your limit.${now ? ` Your ${inUse?.name} key is deleted.` : ""}`,
              ...(!same && { sure: now ? `Change to ${chosen.title}` : "Turn on AI" }),
            }}
            said={same ? "Saved" : now ? `${chosen.title} is on` : "AI is on"}
          >
            <input type="hidden" name="company" value={chosen.id} />
            <Box
              label={`Your ${chosen.name} key`}
              hint={same ? "One is saved. Leave this empty to keep it." : chosen.key.hint}
              name="key"
              type="password"
              autoComplete="off"
              maxLength={2000}
              required={!same}
            />
            <label>
              Model
              <small>We have not tested these on real orders yet.</small>
              <select name="model" defaultValue={same && model ? model.id : chosen.models[0]?.id}>
                {chosen.models.map(({ id, name, input, output }) => (
                  <option key={id} value={id}>
                    {name}: {each(input)} in, {each(output)} out
                  </option>
                ))}
              </select>
              <small>
                Prices are for a million tokens, checked on {chosen.prices.read}. A token is about
                three letters long. {chosen.prices.note}
              </small>
            </label>
            <Box
              label="Most to spend in a month, in dollars"
              hint="AI stops before it goes over this. You can still type orders yourself."
              name="limit"
              inputMode="decimal"
              autoComplete="off"
              maxLength={12}
              {...(now && { defaultValue: cents(limit).slice(1) })}
            />
            <label className="choice">
              <input type="checkbox" name="agree" value="yes" required /> I agree that messages my
              staff choose go to {chosen.place}. We hide phone and account numbers first. Names and
              addresses are sent. A photo is sent as it is.
            </label>
            <label className="choice">
              <input
                type="checkbox"
                name="questions"
                value="yes"
                defaultChecked={same && now ? now.questions : false}
              />{" "}
              Also send my question when Really Paid does not understand it. Only the question is
              sent, never your records.
            </label>
            {inUse && !same && (
              <p className="soft">Your {inUse.name} key is deleted here when you do.</p>
            )}
          </Form>
        </section>
      )}
      {now && (
        <div className="last">
          <AskFirst
            act={aiOffForm}
            id=""
            change=""
            look="bare"
            said="AI is off, and the key is deleted"
            title="Turn off AI?"
            about="The key is deleted here. To use AI again, paste the key again. Orders it already filled in stay."
          >
            Turn off AI and delete the key
          </AskFirst>
        </div>
      )}
    </Settings>
  );
}
