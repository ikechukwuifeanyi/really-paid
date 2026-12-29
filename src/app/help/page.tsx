import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { may } from "../../auth/permissions.ts";
import { mayView } from "../guard.ts";
import { Shell } from "../shell.tsx";
import { Head } from "../ui/parts.tsx";
import { HELP } from "./topics.ts";

export const metadata = { title: "Help · Really Paid" };

export default async function Page() {
  const me = await mayView("payment.view");
  return (
    <Shell person={me} at="/help">
      <Head title="Help" about="Short answers to what people ask most." />
      <div className="help">
        <nav aria-label="Help topics">
          {HELP.map(({ id, title }) => (
            <a key={id} href={`#${id}`}>
              {title}
            </a>
          ))}
        </nav>
        <div>
          {HELP.map(({ id, title, topics }) => (
            <section key={id} aria-labelledby={id}>
              <h2 id={id}>{title}</h2>
              <div className="card answers">
                {topics.map(({ id: name, ask, say, go }) => (
                  <details key={name} id={name} name="answers">
                    <summary>{ask}</summary>
                    <div>
                      {say.map((words) => (
                        <p key={words}>{words}</p>
                      ))}
                      {go && (!go.needs || may(me.role, go.needs)) && (
                        <Link href={go.to}>
                          {go.name} <ArrowRight size={16} aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </Shell>
  );
}
