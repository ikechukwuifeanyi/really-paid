import type { Doubt } from "../../core/checks.ts";

/** What does not agree with the owner's lists, in words. */
export const Doubts = ({ doubts }: { doubts: Doubt[] }) =>
  doubts.map(({ text }) => (
    <p key={text} className="doubt">
      <span aria-hidden="true">? </span>
      {text}
    </p>
  ));
