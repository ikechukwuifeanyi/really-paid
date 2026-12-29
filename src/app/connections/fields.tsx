"use client";

import { useActionState, useState } from "react";
import { type Act, Form } from "../forms.tsx";
import type { FieldState } from "./actions.ts";

type Preview = (state: FieldState, form: FormData) => Promise<FieldState>;

/** Choose what each field means, see the message read back in words, then save. */
export function Fields({
  preview,
  save,
  id,
  meanings,
  real,
  ...given
}: {
  preview: Preview;
  save: Act;
  id: string;
  notice: string;
  fields: { name: string; value: string }[];
  guesses: string[];
  meanings: [string, string][];
  waiting: number;
  /** What to say of messages that were not a test. */
  real: string;
}) {
  // The page keeps itself up to date, and a newer message must not replace the one being answered.
  const [{ notice, fields, guesses, waiting }] = useState(given);
  const [state, submit, busy] = useActionState(preview, {});
  const chosen = state.roles ?? guesses;
  return (
    <>
      <form action={submit} className="stack">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="notice" value={notice} />
        <ul className="fields">
          {fields.map(({ name, value }, i) => (
            <li key={name}>
              <label>
                <span>{name}</span>
                <small>{value}</small>
                <select key={chosen[i]} name={`role${i}`} defaultValue={chosen[i]}>
                  <option value="">Not needed</option>
                  {meanings.map(([role, words]) => (
                    <option key={role} value={role}>
                      {words}
                    </option>
                  ))}
                </select>
              </label>
            </li>
          ))}
        </ul>
        <button type="submit" className={state.preview ? "quiet" : "main"} disabled={busy}>
          {busy ? "Reading…" : "Show me what we read"}
        </button>
        {state.problem && (
          <p role="alert" className="problem">
            {state.problem}
          </p>
        )}
      </form>
      {state.preview && !busy && (
        <section aria-label="What we read in this message" className="stack read">
          <h3 role="status">Is this right?</h3>
          <dl>
            {state.preview.rows.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <Form
            act={save}
            button="Yes, save this"
            busy="Saving…"
            said="Saved"
            ask={{
              title: "Read every message this way?",
              about:
                "We will read every new message this way. It also counts the waiting messages, if you said they are real.",
              sure: "Save it",
            }}
          >
            {() => (
              <>
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="notice" value={notice} />
                <input type="hidden" name="format" value={state.preview?.format} />
                {waiting > 0 ? (
                  <fieldset>
                    <legend>
                      {waiting === 1
                        ? "Was the message so far"
                        : `Were the ${waiting} messages so far`}{" "}
                      real?
                    </legend>
                    <label className="choice">
                      <input type="radio" name="tests" value="yes" required /> It was only a test.
                      Don't count it.
                    </label>
                    <label className="choice">
                      <input type="radio" name="tests" value="no" required /> {real}
                    </label>
                  </fieldset>
                ) : (
                  <input type="hidden" name="tests" value="no" />
                )}
              </>
            )}
          </Form>
        </section>
      )}
    </>
  );
}
