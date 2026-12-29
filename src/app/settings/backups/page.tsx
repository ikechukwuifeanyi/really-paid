import { CircleCheck, Moon, TriangleAlert } from "lucide-react";
import { KEEPS, lasted, size, waits } from "../../../core/care.ts";
import { showWhen } from "../../../core/when.ts";
import { listBackups } from "../../../db/care.ts";
import { isDemo } from "../../../db/people.ts";
import { database } from "../../../db/pool.ts";
import { Form } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Copy } from "../../ui/copy.tsx";
import { backUpNowForm, planBackupsForm } from "../actions.ts";
import { backupWords, careNeeds } from "../care.tsx";
import { Settings } from "../frame.tsx";

export const metadata = { title: "Backups · Really Paid" };

const on = (at: number) => showWhen({ from: at, to: at });
const PROBLEMS: Record<string, string> = {
  not_saved: "It could not be saved. The disk may be full",
  not_whole: "It failed our test, so we deleted it",
};

export default async function Page() {
  const me = await mayView("care.manage");
  const [{ backups, trouble }, all, demo] = await Promise.all([
    careNeeds(true),
    listBackups(database()),
    isDemo(database()),
  ]);
  if (!backups) return null;
  const now = Date.now();
  const { plan, keeper, good, newest } = backups;
  const waiting = waits(newest, now);
  return (
    <Settings
      person={me}
      at="/settings/backups"
      title="Backups"
      about="A backup is one file with all your records. We test each one after we make it."
      button={
        keeper && (
          <Form
            act={backUpNowForm}
            button={waiting ? "Being made…" : "Back up now"}
            busy="Asking…"
            look="quiet"
            said="It is being made"
          />
        )
      }
    >
      {!keeper && (
        <p className="notice">
          {demo
            ? "The demo makes no backups. Your own Really Paid makes one every night."
            : "No backups are made here. Start Really Paid with deploy/start, or ask your hosting company to back up the database."}
        </p>
      )}
      {keeper && (
        <section className="card state">
          {trouble ? (
            <TriangleAlert className="claimed" size={24} aria-hidden="true" />
          ) : good ? (
            <CircleCheck className="confirmed" size={24} aria-hidden="true" />
          ) : (
            <Moon className="soft" size={24} aria-hidden="true" />
          )}
          <div>
            <h3>
              {trouble
                ? "Your backups have a problem"
                : good?.finished
                  ? `Last backup ${lasted(now - good.finished)} ago`
                  : plan.everyNight
                    ? "We make the first one tonight"
                    : "No backup yet"}
            </h3>
            <p className={trouble ? "problem" : "soft"}>
              {trouble
                ? backupWords(trouble, backups)
                : `${good?.bytes ? `${size(good.bytes)}. ` : ""}${keeper.free === null ? "" : `${size(keeper.free)} free on the disk.`}`}
            </p>
          </div>
        </section>
      )}
      {keeper && (
        <section className="card stack">
          <h3>Each night</h3>
          <Form
            act={planBackupsForm}
            button="Save"
            busy="Saving…"
            said="Saved"
            ask={{
              title: "Change the nightly backups?",
              about:
                "If you keep fewer, we delete the oldest nightly backups for good. If you turn this off, we make a backup only when you ask.",
              sure: "Save",
            }}
          >
            <label className="choice">
              <input
                type="checkbox"
                name="night"
                value="yes"
                defaultChecked={plan.everyNight}
                key={String(plan.everyNight)}
              />{" "}
              Make a backup every night, after 2 am
            </label>
            <label>
              Nightly backups to keep
              <small>We delete older ones. We never delete a backup that you asked for.</small>
              <select name="keep" defaultValue={plan.keep} key={plan.keep}>
                {KEEPS.map((many) => (
                  <option key={many} value={many}>
                    The newest {many}
                  </option>
                ))}
              </select>
            </label>
          </Form>
        </section>
      )}
      <section className="card stack">
        <h3>Keep a copy somewhere else</h3>
        <p>
          The files are on the computer that runs Really Paid, in <code>deploy/backups</code>. If
          that computer is lost, the backups are lost too. Copy them to another computer. Never keep
          them together with <code>deploy/.env</code>, because the two together open everything.
        </p>
        <p className="soft">
          To restore a backup, the person who set this up types this on that computer:
        </p>
        <p className="command">
          <code>deploy/restore</code>
          <Copy text="deploy/restore" />
        </p>
      </section>
      {all.length > 0 && (
        <section className="card stack">
          <h3>The newest</h3>
          <ul className="inner">
            {all.map((one) => (
              <li key={one.asked}>
                <span className="line">
                  <span>{on(one.asked)}</span>
                  <strong>{one.bytes ? size(one.bytes) : one.problem ? "Failed" : ""}</strong>
                </span>
                <p className={one.problem ? "problem" : "soft"}>
                  {one.problem
                    ? `${PROBLEMS[one.problem] ?? "It failed"}.`
                    : one.finished
                      ? (one.file ?? "")
                      : waits(one, now)
                        ? "Being made"
                        : "It stopped before it finished"}
                  {one.by && ` · ${one.by}`}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Settings>
  );
}
