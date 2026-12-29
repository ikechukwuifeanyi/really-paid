import { Sparkles } from "lucide-react";
import Link from "next/link";
import type { Draft } from "../../core/reading.ts";
import type { SavedFile } from "../../db/messages.ts";
import type { SavedReading } from "../../db/readings.ts";
import { companyOf, modelOf } from "../../reader/ask.ts";
import type { NotRead } from "../../reader/read.ts";
import { PersonButton as ReadButton } from "../forms.tsx";
import { readForm } from "./actions.ts";

export const WHY: Record<NotRead, string> = {
  off: "AI is off.",
  gone: "This message is not waiting any more.",
  limit: "This could go over your AI limit for the month, so we did not send it.",
  reading: "AI already read it, or is reading it now. Open the message again.",
  key: "The AI company did not accept the key. An owner can replace it under AI.",
  money: "The AI account has no money left.",
  busy: "The AI company is too busy just now, or its own limit was reached. Try again later.",
  refused: "The AI company refused the request.",
  too_slow: "It took too long, so we stopped waiting.",
  unreachable: "The AI company can't be reached just now.",
  declined: "The AI refused to read this message.",
  cut_short: "The message is too long for the AI.",
  strange: "We could not use the AI's answer.",
  no_pictures: "Your AI model can't read photos. An owner can choose another one under AI.",
  no_scans: "Your AI company can't read scanned PDFs. Send a photo of the page instead.",
};

const Doubts = ({ all }: { all: string[] }) =>
  all.map((doubt) => (
    <p key={doubt} className="problem">
      <span aria-hidden="true">? </span>
      {doubt}
    </p>
  ));

/** What the AI made of a picture. A wrong word here can't be found by our code, so a person looks. */
const Seen = ({ text }: { text: string }) => (
  <details open>
    <summary>The words the AI saw</summary>
    <p className="wrote">{text || "None."}</p>
  </details>
);

/**
 * What to look at in the draft below, by AI or by our own rules, and a button to ask the AI. Nothing
 * was sent anywhere before someone presses it.
 */
export function Reading({
  id,
  whose,
  reading,
  draft: { lines, doubts },
  customer,
  priced,
  file,
  cant,
}: {
  id: string;
  /** The AI company in use. Undefined: AI is off. */
  whose: string | undefined;
  /** What the AI said. Undefined: the draft comes from our own rules. */
  reading: SavedReading | undefined;
  draft: Draft;
  customer: { name: string; how: "number" | "name" } | undefined;
  /** There is a price list to look products up in. */
  priced: boolean;
  file: SavedFile | null;
  /** Why the model in use can't look at this file. */
  cant: "no_pictures" | "no_scans" | undefined;
}) {
  /** Nothing in it is written as words, so only a person or an AI can read it. */
  const bare = file !== null && file.bare > 0;
  const text = reading?.answer?.text;
  // Its words can still be sent, when some pages have them.
  const whole = bare && !cant;
  const shut = cant && file?.bare === file?.pages;
  const place = companyOf(whose)?.place;
  const model = reading && (modelOf(reading.model)?.name ?? reading.model);
  const found = lines.length > 0;
  return (
    <section aria-labelledby="read" className="card stack">
      <h2 id="read">
        {model
          ? found
            ? "Check what the AI read"
            : "The AI found no order"
          : found
            ? "Check what we filled in"
            : "We did not fill in anything"}
      </h2>
      <p>
        {text !== undefined
          ? `Read by ${model}. AI can misread a picture, so check every word and number yourself.${found ? " Prices are from your list." : ""}`
          : bare && !found && !model
            ? "We can't read a picture without AI. Look at it, and type the order below."
            : model
              ? found
                ? `Read by ${model}. AI can miss things, so check each line against the message. Prices are from your list.`
                : `Read by ${model}. Read the message yourself before you decide.`
              : found
                ? "We looked for the products on your list. Check each line against the message. Prices are from your list."
                : priced
                  ? "We found no product from your list in this message. Type the order below."
                  : "Send your price list, and we will fill in the products for you."}
      </p>
      {text !== undefined && <Seen text={text} />}
      {!priced && !found && (
        <Link className="button quiet" href="/lists/products">
          Send your price list
        </Link>
      )}
      {customer && (
        <p>
          {customer.name} is on your list, and this message has their {customer.how}. Change it if
          someone else is ordering.
        </p>
      )}
      {(found || model) && <Doubts all={doubts} />}
      {found && (
        <ol className="lines-read">
          {lines.map(({ from, doubts }, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes on this page
            <li key={i}>
              From “{from}”
              <Doubts all={doubts} />
            </li>
          ))}
        </ol>
      )}
      {place && !model && shut && <p className="soft">{WHY[cant]}</p>}
      {place && !model && !shut && (
        <>
          <ReadButton
            act={readForm}
            id={id}
            change="read"
            ask={{
              title: whole ? "Send this file to the AI?" : "Send this message to the AI?",
              about: whole
                ? `The whole ${file.kind === "application/pdf" ? "PDF" : "photo"} goes to ${place}. We can't hide a name, phone or account number in it. It uses a little of your monthly limit. It replaces what you typed in the order below.`
                : `The words go to ${place}. We hide phone and account numbers first. It uses a little of your monthly limit. It replaces what you typed in the order below.`,
              sure: "Send it",
            }}
          >
            <Sparkles size={18} aria-hidden="true" />
            Fill it in with AI
          </ReadButton>
          <small>You check everything before you save.</small>
        </>
      )}
    </section>
  );
}
