import { Send } from "lucide-react";
import Link from "next/link";
import { showMoney } from "../../core/money.ts";
import { showWhen } from "../../core/when.ts";
import type { Out } from "../../db/out.ts";
import { CONNECTORS } from "../../receiving/connectors.ts";
import { AskFirst, PersonButton } from "../forms.tsx";
import { Provider } from "../ui/provider.tsx";
import { sendOutForm } from "./actions.ts";

const PROBLEMS: Record<string, string> = {
  key: "It did not accept the key. Paste the keys again on the connection's page.",
  key_not_opened: "We can't open the saved key. Paste it again on the connection's page.",
  closed:
    "The place it goes to was deleted, renamed, or is not shared with us any more. Fix that there.",
  refused: "It did not accept this order. Add it there yourself, or change the order.",
  strange: "It sent an answer we don't understand. We will check again before we send anything.",
};
/** Why an order is not there, and what to do about it. */
export function whyNot(code: string): string {
  const [, kind = code, number] = /^(closed|refused)_(\d+)$/.exec(code) ?? [];
  const said = PROBLEMS[kind] ?? "We could not reach it. We will try again.";
  return kind === "refused" && number ? `${said} Its reason has the number ${number}.` : said;
}

const inPlace = (out: Out) => CONNECTORS.get(out.connector)?.takes?.as ?? "an order";

/** Where an order stands at one place, in words. A warning is what a person must see to there. */
export function standsThere(out: Out): { words: string; warning?: string } {
  const at = showWhen({ from: out.at.getTime(), to: out.at.getTime() });
  if (out.state === "there") {
    const words = `There: ${out.name}, ${at}`;
    if (out.old)
      return {
        words,
        warning: `This order was ${out.cancelled ? "cancelled" : "changed"} after that. Remove ${out.name} there yourself.`,
      };
    if (out.otherTotal !== null)
      return {
        words,
        warning: `The total there is ${showMoney({ minor: out.otherTotal, currency: out.currency })}, which is not what was approved. Check the tax there.`,
      };
    return { words };
  }
  if (out.state === "left") return { words: "Not sent" };
  if (out.state === "refused") return { words: "Not there", warning: whyNot(out.problem ?? "") };
  if (!out.problem) return { words: `On its way, as ${inPlace(out)}` };
  return { words: "Not there yet", warning: whyNot(out.problem) };
}

type Place = { id: string; connector: string; label: string };
/** Where this order went, and what a person can do about it. */
export function GoingOut({
  id,
  number,
  outs,
  places,
  version,
  may,
}: {
  id: string;
  number: string;
  outs: Out[];
  places: Place[];
  /** The version that is approved and stands now. Only that one can be sent. */
  version: number | undefined;
  may: boolean;
}) {
  const missing = places.filter(
    (place) => !outs.some((out) => out.connection === place.id && out.version === version),
  );
  const send = (place: Place, words: string) => (
    <PersonButton
      act={sendOutForm}
      id={id}
      change={`send ${place.id}`}
      said={`Order ${number} is on its way`}
      ask={{
        title: `Send order ${number} to ${place.label}?`,
        about: `It becomes ${CONNECTORS.get(place.connector)?.takes?.as ?? "an order"} there. We check first, so it is never added twice.`,
        sure: "Send it",
      }}
    >
      {words}
    </PersonButton>
  );
  if (!outs.length && !(version && missing.length && may)) return null;
  return (
    <section className="card stack">
      <h2>Sent on to</h2>
      <ul className="inner">
        {outs.map((out) => {
          const { words, warning } = standsThere(out);
          const current = out.version === version && !out.off;
          const place = { id: out.connection, connector: out.connector, label: out.label };
          return (
            <li key={`${out.connection} ${out.version}`} className="place">
              <Provider connector={out.connector} />
              <div className="stack">
                <p>
                  <strong>{out.label}</strong>
                  <br />
                  {words}
                </p>
                {warning && <p className="problem">{warning}</p>}
                {may && (
                  <div className="row">
                    {current && out.state === "refused" && send(place, "Try again")}
                    {current && out.state === "left" && send(place, "Send it now")}
                    {!out.unsure &&
                      (out.state === "refused" || (out.state === "waiting" && out.problem)) && (
                        <AskFirst
                          act={sendOutForm}
                          id={id}
                          change={`leave ${out.connection}`}
                          look="bare"
                          said="It will not be sent"
                          title={`Don't send order ${number} to ${out.label}?`}
                          about="Choose this if you don't need it there, or you added it yourself. The order here does not change."
                          sure="Don't send it"
                        >
                          Don't send it
                        </AskFirst>
                      )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
        {version &&
          may &&
          missing.map((place) => (
            <li key={place.id} className="place">
              <Provider connector={place.connector} />
              <div className="stack">
                <p>
                  <strong>{place.label}</strong>
                  <br />
                  Not sent. It was approved before this was connected.
                </p>
                <div className="row">{send(place, "Send it")}</div>
              </div>
            </li>
          ))}
      </ul>
    </section>
  );
}

/** What went to one place, on that connection's own page. */
export const WentThere = ({ shown, total }: { shown: Out[]; total: number }) => (
  <>
    <h2 className="day">Orders sent there</h2>
    <ul className="rows">
      {shown.map((out) => {
        const { words, warning } = standsThere(out);
        return (
          <li key={`${out.order} ${out.version}`}>
            <Send className="sign" size={22} aria-hidden="true" />
            <div className="what">
              <Link className="cover" href={`/orders/${out.order}`}>
                Order {out.number}: {out.customer}
              </Link>
              <p className="soft">{words}</p>
              {warning && <p className="problem">{warning}</p>}
            </div>
          </li>
        );
      })}
    </ul>
    {total > shown.length && (
      <p className="soft">
        These are {shown.length} of {total.toLocaleString("en-GB")}. Each order's own page says
        where it went.
      </p>
    )}
  </>
);
