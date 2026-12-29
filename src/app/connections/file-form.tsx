"use client";

import { type ReactNode, useActionState, useState } from "react";
import { type Act, Form } from "../forms.tsx";
import { ColumnChoices, type ColumnSeen, Sure, WhatItSays } from "../what-it-says.tsx";
import type { FileState } from "./preview.ts";

/** A form is emptied after it is sent. These boxes keep what the owner typed. */
function Kept({
  start,
  children,
}: {
  start: string;
  children: (value: string, set: (value: string) => void) => ReactNode;
}) {
  const [value, set] = useState(start);
  return children(value, set);
}

/** Say what each column means, see what the file says, then count it. */
export function FileForm({
  preview,
  accept,
  initial,
  id,
  notice,
  columns,
  roles,
  meanings,
  dates,
  lumps,
  skip,
}: {
  preview: (state: FileState, form: FormData) => Promise<FileState>;
  accept: Act;
  initial: FileState;
  id: string;
  notice: string;
  columns: ColumnSeen[];
  roles: string[];
  meanings: [string, string][];
  dates: string;
  lumps: string;
  skip: string;
}) {
  const [state, submit, busy] = useActionState(preview, initial);
  const { preview: read } = state;
  return (
    <>
      <details open={!initial.preview} className="card">
        <summary>What the columns mean</summary>
        <form action={submit} className="stack">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="notice" value={notice} />
          <ColumnChoices {...{ columns, meanings }} chosen={state.roles ?? roles} />
          <Kept start={dates}>
            {(value, set) => (
              <fieldset>
                <legend>How are dates like 01/12/2026 written?</legend>
                {[
                  ["day first", "Day first: 1 December"],
                  ["month first", "Month first: 12 January"],
                ].map(([order, words]) => (
                  <label key={order} className="choice">
                    <input
                      type="radio"
                      name="dates"
                      value={order}
                      checked={value === order}
                      onChange={() => set(order ?? "")}
                    />{" "}
                    {words}
                  </label>
                ))}
              </fieldset>
            )}
          </Kept>
          <Kept start={lumps}>
            {(value, set) => (
              <label>
                Words that mean a payout
                <small>
                  Your POS or payment company pays many sales into your bank at once. We already
                  count each sale, so we skip the payout. Type one word on each line, such as
                  SETTLEMENT.
                </small>
                <textarea
                  name="lumps"
                  rows={3}
                  value={value}
                  onChange={(e) => set(e.target.value)}
                />
              </label>
            )}
          </Kept>
          <Kept start={skip}>
            {(value, set) => (
              <label>
                Words that mean it is not from a customer
                <small>
                  For example, your own transfers, loans, interest and refunds. Type one on each
                  line.
                </small>
                <textarea
                  name="skip"
                  rows={3}
                  value={value}
                  onChange={(e) => set(e.target.value)}
                />
              </label>
            )}
          </Kept>
          <button type="submit" className={read ? "quiet" : "main"} disabled={busy}>
            {busy ? "Reading…" : "Show me what we read"}
          </button>
          {state.problem && (
            <p role="alert" className="problem">
              {state.problem}
            </p>
          )}
        </form>
      </details>
      {read && !busy && (
        <WhatItSays read={read} first="The first new lines">
          <Form
            act={accept}
            button="Count this file"
            busy="Saving…"
            said="The file is being counted"
            ask={{
              title: "Count the money in this file?",
              about:
                "Each line of money in becomes a confirmed payment, or proves one you already have. You can't undo the whole file at once, only one payment at a time.",
            }}
          >
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="notice" value={notice} />
            <input type="hidden" name="format" value={read.format} />
            <Sure warnings={read.warnings} />
          </Form>
        </WhatItSays>
      )}
    </>
  );
}
