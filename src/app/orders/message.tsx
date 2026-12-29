import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { LONGEST_WORDS } from "../../core/files.ts";
import { showWhen } from "../../core/when.ts";
import type { Message, SavedFile } from "../../db/messages.ts";

export const LONGEST_MESSAGE = LONGEST_WORDS;

/** Who put it here: a person who pasted it, or a shop that sent it. */
export const cameFrom = ({ by, pasted, file }: Pick<Message, "by" | "pasted" | "file">) =>
  pasted ? `${file ? "Sent" : "Pasted"} by ${by ?? "someone"}` : `From ${by ?? "a shop"}`;

/** What to call a file without words of its own. */
export const named = ({ kind }: SavedFile) =>
  kind === "application/pdf" ? "A scanned PDF" : "A photo";

/** The file itself. Only a photo is drawn on our page. A PDF opens in the browser's own reader. */
const Sent = ({ id, file: { kind, pages, bare } }: { id: string; file: SavedFile }) => {
  const at = `/orders/messages/${id}/file`;
  if (kind !== "application/pdf")
    return (
      <a href={at} target="_blank" rel="noreferrer" className="photo">
        {/* biome-ignore lint/performance/noImgElement: a private photo must not pass through a cache of pictures */}
        <img src={at} alt="What the customer sent. Opens larger in a new tab." />
      </a>
    );
  return (
    <>
      <a className="button quiet" href={at} target="_blank" rel="noreferrer">
        <FileText size={18} aria-hidden="true" />
        Open the PDF
      </a>
      {bare > 0 && (
        <p className="problem">
          <span aria-hidden="true">? </span>
          {bare === pages
            ? "The pages are pictures, so we can't read the words."
            : `${bare} of its ${pages} pages ${bare === 1 ? "is a picture" : "are pictures"}, so some words are missing here.`}
        </p>
      )}
    </>
  );
};

/** Exactly what the customer wrote. Words are only ever shown as text. */
export const Wrote = ({
  message: { id, body, sender, at, by, pasted, file },
}: {
  message: Message;
}) => (
  <section aria-labelledby="wrote" className="card stack message">
    <h2 id="wrote">
      {file
        ? "What the customer sent"
        : pasted || sender
          ? "What the customer wrote"
          : "What the shop sent"}
    </h2>
    {file && <Sent id={id} file={file} />}
    {body && <p className="wrote">{body}</p>}
    {sender && <p>{sender}</p>}
    <small>
      {cameFrom({ by, pasted, file })}, {showWhen({ from: at.getTime(), to: at.getTime() })}
    </small>
  </section>
);

/** The original beside what is made of it. */
export const Beside = ({
  message,
  children,
}: {
  message: Message | undefined;
  children: ReactNode;
}) =>
  message ? (
    <div className="beside">
      <Wrote message={message} />
      <div>{children}</div>
    </div>
  ) : (
    children
  );
