import { theAuth } from "../../../auth/auth.ts";
import { spareCodesLeft } from "../../../auth/second-step.ts";
import { database } from "../../../db/pool.ts";
import { mayView } from "../../guard.ts";
import { Choice, Settings } from "../frame.tsx";
import { beginStepForm, finishStepForm, spareCodesForm, stepOffForm } from "./actions.ts";
import { SecondStep } from "./second-step.tsx";

export const metadata = { title: "Sign-in · Really Paid" };

const FEW = 3;

export default async function Page() {
  const me = await mayView("account.own");
  const left = await spareCodesLeft(theAuth(), database(), me);
  return (
    <Settings
      person={me}
      at="/settings/sign-in"
      title="Sign-in"
      about={`How you sign in, as ${me.email}.`}
    >
      <ul className="choices">
        <Choice
          title="Second step"
          about={
            left === undefined ? (
              "We ask for a code from your phone after your password. Every owner should turn this on."
            ) : (
              <>
                This is on. We ask for a code from your phone after your password.{" "}
                {left < FEW ? (
                  <strong>
                    {left
                      ? `Only ${left} spare ${left === 1 ? "code is" : "codes are"}`
                      : "No spare codes are"}{" "}
                    left. Make new ones.
                  </strong>
                ) : (
                  `${left} spare codes are left.`
                )}
              </>
            )
          }
        >
          <SecondStep
            on={left !== undefined}
            begin={beginStepForm}
            finish={finishStepForm}
            codes={spareCodesForm}
            off={stepOffForm}
          />
        </Choice>
      </ul>
    </Settings>
  );
}
