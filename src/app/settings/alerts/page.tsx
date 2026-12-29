import { Mail, Smartphone } from "lucide-react";
import { may } from "../../../auth/permissions.ts";
import { masterKey } from "../../../config.ts";
import { showWhen } from "../../../core/when.ts";
import { type AlertWay, listWays } from "../../../db/alerts.ts";
import { listPeople } from "../../../db/people.ts";
import { database } from "../../../db/pool.ts";
import { publicKey } from "../../../telling/push.ts";
import { AskFirst, Box, Form } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Modal } from "../../ui/modal.tsx";
import { Drawing } from "../../ui/provider.tsx";
import { Settings } from "../frame.tsx";
import { emailForm, endWayForm, phoneForm, slackForm } from "./actions.ts";
import { ThisPhone } from "./phone.tsx";
import { SLACK_LOGO } from "./slack.ts";

export const metadata = { title: "Alerts · Really Paid" };

const WHY: Record<string, string> = {
  gone: "It is not there any more, so alerts stopped. Turn them on again.",
  key: "It refused our alerts, so they stopped. Turn them on again.",
  locked: "The MASTER_KEY was changed, so alerts stopped. Turn them on again.",
  strange: "We could not use its address, so alerts stopped.",
};
const Sign = ({ kind }: { kind: AlertWay["kind"] }) =>
  kind === "slack" ? (
    <Drawing {...SLACK_LOGO} />
  ) : kind === "email" ? (
    <Mail className="sign" size={22} aria-hidden="true" />
  ) : (
    <Smartphone className="sign" size={22} aria-hidden="true" />
  );

const Which = () => (
  <label className="choice">
    <input type="checkbox" name="everything" value="yes" defaultChecked /> Also tell me about new
    orders and questions, not only problems
  </label>
);

export default async function Page() {
  const me = await mayView("alerts.own");
  const manage = may(me.role, "alerts.manage");
  const [all, people] = await Promise.all([listWays(database()), listPeople(database())]);
  const ways = all.filter(({ person }) => manage || person === me.id);
  let key: string | undefined;
  try {
    key = publicKey(masterKey());
  } catch {}
  return (
    <Settings
      person={me}
      at="/settings/alerts"
      title="Alerts"
      about="Get an alert when something needs you, even when Really Paid is closed. An alert never shows a customer's name or an amount."
    >
      {!key && (
        <p className="notice">
          Alerts need a MASTER_KEY. The person who set up Really Paid can add it.
        </p>
      )}
      {key && (
        <section className="card stack">
          <h3>On this device</h3>
          <ThisPhone
            act={phoneForm}
            publicKey={key}
            marks={all.filter(({ endedWhy }) => !endedWhy).map(({ mark }) => mark)}
          />
        </section>
      )}
      {key && manage && (
        <section className="card stack">
          <h3>For the whole business</h3>
          <div className="row">
            <Modal
              open={
                <>
                  <Drawing {...SLACK_LOGO} /> Slack
                </>
              }
              title="Alerts in Slack"
              about="You need a link from Slack, called an incoming webhook."
            >
              <Form act={slackForm} button="Turn on" busy="Saving…" said="An alert is on its way">
                <ol className="points">
                  <li>
                    Open{" "}
                    <a href="https://api.slack.com/apps" target="_blank" rel="noreferrer">
                      api.slack.com/apps
                    </a>
                    , and make a new app for your workspace. Choose “From scratch”.
                  </li>
                  <li>Open Incoming Webhooks, turn it on, and add one to a channel.</li>
                  <li>Copy its Webhook URL.</li>
                </ol>
                <Box
                  label="Webhook URL"
                  name="address"
                  type="password"
                  autoComplete="off"
                  maxLength={500}
                />
                <Box
                  label="Channel"
                  hint="Any name you like."
                  name="label"
                  placeholder="#shop"
                  maxLength={80}
                />
                <Which />
              </Form>
            </Modal>
            <Modal
              open={
                <>
                  <Mail size={18} aria-hidden="true" /> Email
                </>
              }
              title="Alerts by email"
              about="We send them from your own mail account."
            >
              <Form
                act={emailForm}
                button="Send a test and turn on"
                busy="Sending…"
                said="Alerts are on"
              >
                <Box
                  label="Who gets them"
                  name="to"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                />
                <Box
                  label="Send from this mail account"
                  hint="Its full address."
                  name="login"
                  type="email"
                  autoComplete="off"
                  maxLength={254}
                />
                <Box
                  label="Its mail server"
                  hint="For Gmail, type smtp.gmail.com."
                  name="host"
                  autoComplete="off"
                  maxLength={253}
                />
                <Box
                  label="Password"
                  hint="For Gmail, use an app password, not your normal one. You need 2-Step Verification on."
                  name="password"
                  type="password"
                  autoComplete="off"
                  maxLength={500}
                />
                <Which />
              </Form>
            </Modal>
          </div>
        </section>
      )}
      {ways.length > 0 && (
        <ul className="rows people">
          {ways.map((way) => (
            <li key={way.id} className={way.endedWhy ? "over" : undefined}>
              <Sign kind={way.kind} />
              <div className="what">
                <h3>{way.label}</h3>
                <p className={way.endedWhy ? "problem" : "soft"}>
                  {way.endedWhy
                    ? (WHY[way.endedWhy] ?? "Its alerts stopped.")
                    : [
                        people.find(({ id }) => id === way.person)?.name,
                        way.everything ? "Everything" : "Only problems",
                        way.problem
                          ? "the last one was not sent"
                          : way.last &&
                            `last on ${showWhen({ from: way.last.getTime(), to: way.last.getTime() })}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
              </div>
              {!way.endedWhy && (
                <div className="do wide">
                  <AskFirst
                    act={endWayForm}
                    id={way.id}
                    change="end"
                    look="bare"
                    said="Its alerts are off"
                    title={`Turn off alerts to ${way.label}?`}
                    about="We delete its address here. You can turn alerts on again."
                  >
                    Turn off
                  </AskFirst>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Settings>
  );
}
