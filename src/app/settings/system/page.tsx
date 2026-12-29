import { memoryUsage, version as node, uptime } from "node:process";
import { ArrowUpCircle, CircleCheck, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { appUrl, onlyHere, setting, VERSION } from "../../../config.ts";
import { lasted, size } from "../../../core/care.ts";
import { showWhen } from "../../../core/when.ts";
import { aboutDatabase, isOn } from "../../../db/care.ts";
import { database } from "../../../db/pool.ts";
import { workerReady } from "../../../worker/worker.ts";
import { watched } from "../../connections/health.tsx";
import { Form } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { SOURCE } from "../../help/topics.ts";
import { Copy } from "../../ui/copy.tsx";
import { lookForUpdateForm, updatesForm } from "../actions.ts";
import { careNeeds } from "../care.tsx";
import { Choice, Settings } from "../frame.tsx";
import { Switch } from "../switch.tsx";

export const metadata = { title: "System · Really Paid" };

const on = (at: number) => showWhen({ from: at, to: at });
const NO_ANSWER: Record<string, string> = {
  none: "No version has been released yet.",
  too_often: "GitHub is too busy. Try again in an hour.",
  down: "We could not reach GitHub.",
  strange: "We could not read GitHub's answer.",
};
/** Is it there? Never what it is. */
const isSet = (name: string) => {
  try {
    return Boolean(setting(name));
  } catch {
    return false;
  }
};

const Part = ({ well, name, children }: { well: boolean; name: string; children: ReactNode }) => (
  <li>
    {well ? (
      <CircleCheck className="confirmed" size={20} aria-hidden="true" />
    ) : (
      <TriangleAlert className="claimed" size={20} aria-hidden="true" />
    )}
    <div>
      <h3>{name}</h3>
      <p className={well ? "soft" : "problem"}>{children}</p>
    </div>
  </li>
);

export default async function Page() {
  const me = await mayView("care.manage");
  const [db, { check, newer, backups }, daily, { all }] = await Promise.all([
    aboutDatabase(database()),
    careNeeds(true),
    isOn(database(), "updates"),
    watched(),
  ]);
  const sick = all.filter(({ found }) => found.length).length;
  const ready = workerReady();
  const started = lasted(uptime() * 1000);
  const facts: [string, string][] = [
    ["Really Paid", VERSION],
    ["Node.js", node.replace(/^v/, "")],
    ["PostgreSQL", db.version],
    ["Changes to the database", `${db.changes}, the last on ${on(db.updated)}`],
    ["Size of the database", size(db.bytes)],
    ["Memory in use", size(memoryUsage.rss())],
    ...(backups?.keeper?.free
      ? ([["Free on the disk", size(backups.keeper.free)]] as [string, string][])
      : []),
    ["Times are shown in", "Nigerian time"],
    ["Reached from", onlyHere() ? "This computer only" : "The internet, with HTTPS"],
  ];
  // For a bug report, which others can read. So no address, and nothing about the business.
  const report = [
    ...facts.map(([name, value]) => `${name}: ${value}`),
    `Running for: ${started}`,
    `Reading messages: ${ready ? "yes" : "no"}, ${db.waiting} waiting`,
    `Connections: ${all.length}, ${sick} with trouble`,
  ].join("\n");
  return (
    <Settings
      person={me}
      at="/settings/system"
      title="System"
      about="See if everything is running well, and which version you have."
    >
      <ul className="card parts">
        <Part well name="App">
          Running for {started}
        </Part>
        <Part well={db.took < 500} name="Database">
          {db.took < 500
            ? `Answers in ${Math.max(1, Math.round(db.took))} ms`
            : "It is slow. This computer may be too busy"}
        </Part>
        <Part well={ready && db.waiting < 100} name="Messages">
          {!ready
            ? "They are saved. We read them once the app has started"
            : db.waiting
              ? `${db.waiting === 1000 ? "1,000 or more" : db.waiting} waiting to be read`
              : "All messages are read"}
        </Part>
        <Part well={!sick} name="Connections">
          {!all.length
            ? "None connected yet"
            : sick
              ? `${sick} of ${all.length} have a problem`
              : `All ${all.length} work`}
        </Part>
      </ul>
      <section className="card stack">
        <h3>{newer ? `Version ${newer} is out` : "Updates"}</h3>
        {newer ? (
          <>
            <p className="state">
              <ArrowUpCircle className="reported" size={22} aria-hidden="true" />
              <span>
                You have {VERSION}.{" "}
                <a href={`${SOURCE}/releases`} target="_blank" rel="noreferrer">
                  See what is new
                </a>
              </span>
            </p>
            <p>
              The person who set this up types this in the Really Paid folder. It makes a backup
              first. If the new version fails, it goes back to the old one.
            </p>
            <p className="command">
              <code>git pull && deploy/update</code>
              <Copy text="git pull && deploy/update" />
            </p>
          </>
        ) : (
          <p className={check?.problem && check.problem !== "none" ? "problem" : "soft"}>
            You have {VERSION}.{" "}
            {!check
              ? "We have not checked for a newer one."
              : check.problem
                ? NO_ANSWER[check.problem]
                : "This is the newest version."}
            {check && ` Checked ${on(check.at)}.`}
          </p>
        )}
        <ul className="choices">
          <Choice
            title="Check for a new version every day"
            about="We ask GitHub for the newest version number. We send nothing about you. It never updates without you."
          >
            <Switch act={updatesForm} on={daily} name="Check for a new version every day" />
          </Choice>
        </ul>
        <Form
          act={lookForUpdateForm}
          button="Check now"
          busy="Checking…"
          look="quiet"
          said="Checked"
        />
      </section>
      <section className="card stack">
        <div className="top">
          <h3>Details</h3>
          <Copy text={report} />
        </div>
        <dl className="facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          <div>
            <dt>Web address</dt>
            <dd>{appUrl()}</dd>
          </div>
          <div>
            <dt>Can save keys safely</dt>
            <dd>{isSet("MASTER_KEY") ? "Yes" : "No. MASTER_KEY is not set"}</dd>
          </div>
        </dl>
        <p className="soft">
          Copy this when you report a problem. It never includes your web address, your keys or your
          records.
        </p>
      </section>
    </Settings>
  );
}
