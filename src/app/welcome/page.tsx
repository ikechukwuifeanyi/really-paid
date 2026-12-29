import Link from "next/link";
import type { ReactNode } from "react";
import { appUrl, onlyHere } from "../../config.ts";
import { database } from "../../db/pool.ts";
import { aiInUse } from "../../db/readings.ts";
import { workerReady } from "../../worker/worker.ts";
import { mayView } from "../guard.ts";
import { Along, Door } from "../ui/door.tsx";
import { drawnAt } from "../ui/drawn.ts";
import { Live } from "../ui/live.tsx";

export const metadata = { title: "Welcome · Really Paid" };

const Fact = ({ name, is, children }: { name: string; is: ReactNode; children?: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>
      <strong>{is}</strong>
      {children}
    </dd>
  </div>
);

/** The second step of setting up: what works, who can reach it, and what the owner must keep safe. */
export default async function Page() {
  const me = await mayView("people.manage");
  const [ai, here, works] = [await aiInUse(database()), onlyHere(), workerReady()];
  return (
    <Door>
      <Live drawn={drawnAt()} />
      <Along at={2} />
      <h1>{works ? `It works, ${me.name.split(" ")[0]}` : "Almost there"}</h1>
      <dl className="facts">
        <Fact name="Program" is={works ? "Running" : "Still starting"}>
          {!works && "This page will tell you when it is ready."}
        </Fact>
        <Fact name="Address" is={appUrl()} />
        <Fact
          name="Who can open it"
          is={here ? "Only you, on this computer" : "You and anyone you invite"}
        >
          {here &&
            "To use it on phones, or to connect a payment company, run the installer again and give it a web address."}
        </Fact>
        <Fact name="AI" is={ai ? "On" : "Off"}>
          {ai
            ? "See what is sent, or turn it off, in Settings under AI."
            : "Nothing goes to an AI company unless you turn it on."}
        </Fact>
      </dl>
      <section className="keep">
        <h2>Save this one file</h2>
        <p>
          Copy <code>deploy/.env</code> to a password manager or a USB stick. If this computer
          breaks, you need it to open your backup.
        </p>
      </section>
      <Link className="button main" href="/connections">
        Connect where your money comes in
      </Link>
      <Link href="/">Look around first</Link>
    </Door>
  );
}
