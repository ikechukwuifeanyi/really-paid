import { PersonButton as SettleButton } from "../forms.tsx";
import { shopForm } from "./actions.ts";

/** A person changed the order here, then the shop did. Neither is thrown away until someone says. */
export const ShopSays = ({
  id,
  version,
  label,
  cancelled,
  problem,
  words,
  what,
  may,
}: {
  id: string;
  version: number;
  label: string;
  cancelled: boolean;
  problem: string | undefined;
  words: string | undefined;
  /** What taking the shop's word would change. */
  what: string[];
  may: boolean;
}) => (
  <section className="card stack" aria-labelledby="shop-says">
    <h2 id="shop-says">{label} says something else</h2>
    <p>You changed this order here, and the shop changed it too. We kept both.</p>
    {cancelled && <p>In the shop, it is cancelled.</p>}
    {words && <blockquote className="wrote">{words}</blockquote>}
    {problem && !words && <p className="problem">{problem} Look at it in the shop.</p>}
    {what.length > 0 && (
      <>
        <p>What is different in the shop:</p>
        <ul className="points">
          {what.map((one) => (
            <li key={one}>{one}</li>
          ))}
        </ul>
      </>
    )}
    {may && (
      <div className="row">
        {!problem && (
          <SettleButton
            act={shopForm}
            id={id}
            change={`take ${version}`}
            said="It is now as the shop says"
            ask={{
              title: cancelled ? "Cancel it here too?" : "Take the shop's version?",
              about: cancelled
                ? "We keep it with its history. This does not send any money back."
                : "It replaces your change here, and you approve it again. Your version stays in the history.",
              risky: true,
            }}
          >
            {cancelled ? "Cancel it here too" : "Take the shop's version"}
          </SettleButton>
        )}
        <SettleButton
          act={shopForm}
          id={id}
          change={`keep ${version}`}
          look="bare"
          said="Kept as it is here"
          ask={{
            title: "Keep it as it is here?",
            about: `${label} will still show the other version. We will not ask again unless it changes there.`,
            sure: "Keep mine",
          }}
        >
          Keep it as it is here
        </SettleButton>
      </div>
    )}
  </section>
);
