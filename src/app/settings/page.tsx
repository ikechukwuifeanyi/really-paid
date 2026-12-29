import { cookies } from "next/headers";
import { may } from "../../auth/permissions.ts";
import { isOn } from "../../db/care.ts";
import { howItMatched } from "../../db/matches.ts";
import { database } from "../../db/pool.ts";
import { mayView } from "../guard.ts";
import { readTheme } from "../theme.ts";
import { ThemeSwitch } from "../ui/theme.tsx";
import { matchingForm } from "./actions.ts";
import { Choice, Settings } from "./frame.tsx";
import { Switch } from "./switch.tsx";

export const metadata = { title: "Settings · Really Paid" };

async function Matching() {
  const [on, { made, undone }] = await Promise.all([
    isOn(database(), "matching"),
    howItMatched(database()),
  ]);
  return (
    <Choice
      title="Match payments for me"
      about={
        <>
          We match a payment only when the customer writes the order number in the transfer, such as
          “order 12”, the amount is exact, the money is confirmed, and you approved the order. You
          match the rest. You can undo any match.
          {made > 0 && ` So far: ${made}, and ${undone || "none"} undone.`}
        </>
      }
    >
      <Switch
        act={matchingForm}
        on={on}
        name="Match payments for me"
        ask={
          on
            ? {
                title: "Stop matching for you?",
                about: "You will match every payment yourself. Old matches stay.",
                sure: "Turn it off",
              }
            : {
                title: "Match payments for you?",
                about:
                  "An order can then show as paid before anyone checks it. We do this only when the order number, the amount and the proof are all right.",
                sure: "Turn it on",
              }
        }
      />
    </Choice>
  );
}

export default async function Page() {
  const me = await mayView("settings.view");
  const theme = readTheme((await cookies()).get("theme")?.value);
  return (
    <Settings person={me} at="/settings" title="General">
      <ul className="choices">
        <Choice title="Light or dark" about="This changes only this browser.">
          <ThemeSwitch value={theme} words />
        </Choice>
        {may(me.role, "matching.manage") && <Matching />}
      </ul>
    </Settings>
  );
}
