"use client";

import { useActionState } from "react";
import type { ListKind } from "../../core/lists.ts";
import { type Act, Form } from "../forms.tsx";
import { ColumnChoices, type ColumnSeen, Sure, WhatItSays } from "../what-it-says.tsx";
import type { ListState } from "./words.ts";

/** Say what each column means, see what would change, then use the list. */
export function ListForm({
  preview,
  accept,
  initial,
  kind,
  file,
  columns,
  roles,
  meanings,
}: {
  preview: (state: ListState, form: FormData) => Promise<ListState>;
  accept: Act;
  initial: ListState;
  kind: ListKind;
  file: string;
  columns: ColumnSeen[];
  roles: string[];
  meanings: [string, string][];
}) {
  const [state, submit, busy] = useActionState(preview, initial);
  const { preview: read } = state;
  const chosen = state.roles ?? roles;
  const about = (
    <>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="file" value={file} />
    </>
  );
  return (
    <>
      <details open={!initial.preview} className="card">
        <summary>What the columns mean</summary>
        <form action={submit} className="stack">
          {about}
          <ColumnChoices {...{ columns, meanings, chosen }} />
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
        <WhatItSays read={read} first="What to check">
          <Form
            act={accept}
            button="Use this list"
            busy="Saving…"
            said="This list is in use now"
            ask={{
              title: "Use this list from now on?",
              about:
                "It replaces your whole list. We check orders against it from now on. You can undo this.",
            }}
          >
            {about}
            <input type="hidden" name="seen" value={read.seen} />
            {chosen.map((role, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: columns never move
              <input key={i} type="hidden" name={`role${i}`} value={role} />
            ))}
            <Sure warnings={read.warnings} />
          </Form>
        </WhatItSays>
      )}
    </>
  );
}
