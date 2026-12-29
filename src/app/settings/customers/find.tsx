"use client";

import { Download, Search as Look } from "lucide-react";
import { type ReactNode, useActionState, useRef, useState } from "react";
import { type Act, Box, Form, Problem } from "../../forms.tsx";
import type { Removal, Search, Shown } from "./actions.ts";

const GROUPS: { title: string; about?: string; kinds: Shown["kind"][] }[] = [
  { title: "Orders", about: "With the message each order came from.", kinds: ["order"] },
  { title: "Payments", kinds: ["payment"] },
  { title: "Messages", kinds: ["message", "chat"] },
  { title: "Lists", kinds: ["line"] },
  {
    title: "Original files and messages",
    about:
      "These have this name or number in them. We can’t remove only a part, so we empty the whole file or message. The money counted from it stays. If you tick an order or payment, we empty its original too.",
    kinds: ["original"],
  },
];

const some = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
const listed = (all: string[]) =>
  all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : (all[0] ?? "");

/** What was removed, and where the owner still has to do it themselves. */
function Done({ gone, backups }: { gone: NonNullable<Removal["gone"]>; backups: number }) {
  const { orders, payments, messages, lines, originals, elsewhere } = gone;
  const what = [
    ...some(orders, "order", "orders"),
    ...some(payments, "payment", "payments"),
    ...some(messages, "message", "messages"),
    ...some(lines, "line of a list", "lines of lists"),
    ...some(originals, "original", "originals"),
  ];
  return (
    <section className="card stack" role="status">
      <h2>This customer is removed</h2>
      <p>From {listed(what)}. No amounts changed.</p>
      <h3>Where their name may still be</h3>
      <ul className="points">
        {elsewhere.length > 0 && (
          <li>{listed(elsewhere)}. Remove them there too, where you can.</li>
        )}
        {orders > 0 && <li>Excel files you downloaded before.</li>}
        {lines > 0 && <li>Your own customer list. Remove them there before you send it again.</li>}
        <li>
          Nightly backups, until newer ones replace them. We keep the newest {backups}. If you
          restore an old backup, remove them again.
        </li>
        <li>
          Backups you made yourself, and what a restore set aside. We never delete those, so delete
          the older ones on your server.
        </li>
      </ul>
    </section>
  );
}

function Pieces({ pieces, more }: { pieces: Shown[]; more: boolean }) {
  return (
    <>
      {GROUPS.map(({ title, about, kinds }) => {
        const own = pieces
          .filter(({ kind }) => kinds.includes(kind))
          .sort((a, b) => Number(b.sure) - Number(a.sure));
        if (!own.length) return null;
        return (
          <fieldset key={title} className="pieces">
            <legend>{title}</legend>
            {about && <p className="soft">{about}</p>}
            {own.map(({ pick, sure, what, about }) => (
              <label key={pick} className="choice">
                <input type="checkbox" name="pick" value={pick} defaultChecked={sure} />
                <span>
                  {what} {!sure && <span className="maybe">Might be</span>}
                  <small>{about}</small>
                </span>
              </label>
            ))}
          </fieldset>
        );
      })}
      {more && (
        <p className="notice">
          There is more than we can show here. Remove these first, then search again.
        </p>
      )}
    </>
  );
}

/** Asks for the file with the ticks of the form around it. */
function CopyOfIt() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const button = useRef<HTMLButtonElement>(null);
  async function fetchIt() {
    const { form } = button.current ?? {};
    if (!form) return;
    setBusy(true);
    setProblem("");
    try {
      const answer = await fetch("/settings/customers/file", {
        method: "POST",
        body: new FormData(form),
      });
      if (!answer.ok || !answer.headers.has("content-disposition"))
        throw new Error(answer.status < 500 ? await answer.text() : "");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await answer.blob());
      link.download =
        /filename="([^"]+)"/.exec(answer.headers.get("content-disposition") ?? "")?.[1] ?? "";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch (error) {
      const { message } = error as Error;
      setProblem(/^T(ick|hat)/.test(message) ? message : "It could not be made. Try again.");
    }
    setBusy(false);
  }
  return (
    <>
      <button ref={button} type="button" className="quiet" onClick={fetchIt} disabled={busy}>
        <Download size={18} aria-hidden="true" />
        {busy ? "Making it…" : "Download a copy"}
      </button>
      {problem && <Problem>{problem}</Problem>}
    </>
  );
}

/** What was found, to tick. Everything ticked is copied or removed together. */
const Theirs = ({
  found,
  state,
  save,
}: {
  found: NonNullable<Search["found"]>;
  state: Search;
  save: Act;
}) => (
  <section className="card stack">
    <h2 role="status">Is this the right person?</h2>
    <p className="soft">
      Tick only what is about this person. Two customers can have the same name.
    </p>
    <Form
      act={save}
      button="Remove this customer"
      busy="Removing…"
      said="The customer is removed"
      look="quiet"
      ask={{
        title: "Remove this customer for good?",
        about: (
          <>
            <p>
              We remove their name, phone number, notes and messages from everything you ticked. We
              also empty the original files and messages. Amounts, dates and products stay, so your
              totals don’t change.
            </p>
            <p className="problem">
              You can’t undo this. If you may need the data, download a copy first.
            </p>
          </>
        ),
        sure: "Remove for good",
        risky: true,
      }}
    >
      <input type="hidden" name="name" value={state.name ?? ""} />
      <input type="hidden" name="phone" value={state.phone ?? ""} />
      <Pieces {...found} />
      <CopyOfIt />
    </Form>
  </section>
);

export function FindCustomer({
  find,
  save,
  backups,
}: {
  find: (state: Search, form: FormData) => Promise<Search>;
  save: Act;
  backups: number;
}): ReactNode {
  const [state, look, looking] = useActionState(find, {});
  const [gone, setGone] = useState<{ of: string; what: NonNullable<Removal["gone"]> }>();
  const { found } = state;
  const removed = found && gone?.of === found.id ? gone.what : undefined;
  const keep: Act = async (was, form) => {
    const next: Removal = await save(was, form);
    if (next.gone && found) setGone({ of: found.id, what: next.gone });
    return next;
  };
  return (
    <>
      <form action={look} className="card stack">
        <Box
          label="Name"
          name="name"
          autoComplete="off"
          maxLength={200}
          required={false}
          defaultValue={state.name}
          key={`name ${state.name}`}
        />
        <Box
          label="Phone number"
          hint="If you know it. Two people can have the same name."
          name="phone"
          type="tel"
          autoComplete="off"
          maxLength={40}
          required={false}
          defaultValue={state.phone}
          key={`phone ${state.phone}`}
        />
        <button type="submit" className={found ? "quiet" : "main"} disabled={looking}>
          <Look size={18} aria-hidden="true" />
          {looking ? "Searching…" : "Search"}
        </button>
        {state.problem && <Problem>{state.problem}</Problem>}
      </form>
      {removed && <Done gone={removed} backups={backups} />}
      {found && !removed && !found.pieces.length && (
        <p className="notice" role="status">
          We found nothing about them. We can’t search inside photos.
        </p>
      )}
      {found && !removed && found.pieces.length > 0 && (
        <Theirs key={found.id} save={keep} {...{ found, state }} />
      )}
    </>
  );
}
