import { showWhen } from "../../core/when.ts";
import type { Approval, OrderVersion } from "../../db/orders.ts";
import { type Act, Form } from "../forms.tsx";

const WORDS: Record<Approval, string> = {
  approved: "Approved",
  changed: "Changed after it was approved. Approve it again",
  none: "Not approved yet",
};
/** Whether a person said yes to the order as it is now. It says nothing about money. */
export const approvalWord = (approval: Approval) => WORDS[approval];

export const Approved = ({
  approval,
  by,
}: {
  approval: Approval;
  by?: OrderVersion["approved"];
}) => (
  <p className={approval === "changed" ? "problem" : undefined}>
    {WORDS[approval]}
    {by && ` by ${by.by ?? "someone"}, ${showWhen({ from: by.at.getTime(), to: by.at.getTime() })}`}
  </p>
);

/** Carries what this page showed, so that nothing else can be approved with it. */
export const Approve = ({
  act,
  id,
  version,
  doubts,
  mark,
  number,
  about,
}: {
  act: Act;
  id: string;
  version: number;
  doubts: number;
  mark: string;
  number: string;
  /** Whose it is and what it comes to, once more. */
  about: string;
}) => (
  <section aria-labelledby="approve" className="stack">
    <h2 id="approve">Is this order right?</h2>
    <p>
      {"Not approved yet. "}You approve the order as you see it here. If it changes, you approve it
      again.
    </p>
    <Form
      act={act}
      button="Approve this order"
      busy="Saving…"
      said="Order approved"
      ask={{ title: `Approve order ${number}?`, about, sure: "Approve it" }}
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="seen" value={version} />
      <input type="hidden" name="doubts" value={mark} />
      {doubts > 0 && (
        <label className="choice">
          <input type="checkbox" name="sure" value="yes" required />{" "}
          {doubts === 1
            ? "I have read the line marked with ?, and I am sure"
            : `I have read the ${doubts} lines marked with ?, and I am sure`}
        </label>
      )}
    </Form>
  </section>
);
