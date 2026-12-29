import { Check, FileSpreadsheet, Search } from "lucide-react";
import { notFound } from "next/navigation";
import { may } from "../../../auth/permissions.ts";
import { isListKind } from "../../../core/lists.ts";
import { PAGE, readPage } from "../../../core/pages.ts";
import { showWhen } from "../../../core/when.ts";
import { nameKey } from "../../../core/words.ts";
import { listImports, listNow } from "../../../db/lists.ts";
import { database } from "../../../db/pool.ts";
import { AskFirst } from "../../forms.tsx";
import { mayView } from "../../guard.ts";
import { Shell } from "../../shell.tsx";
import { Pages } from "../../ui/pages.tsx";
import { asked, Head } from "../../ui/parts.tsx";
import { Upload } from "../../upload.tsx";
import { undoImportForm } from "../actions.ts";
import { howMany, naira, say, TITLES, totalOf } from "../words.ts";

export const metadata = { title: "List · Really Paid" };

const on = (at: Date) => showWhen({ from: at.getTime(), to: at.getTime() });

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ find?: string | string[]; page?: string | string[] }>;
}) {
  const me = await mayView("list.view");
  const [{ kind }, given] = await Promise.all([params, searchParams]);
  if (!isListKind(kind)) notFound();
  const [now, imports] = await Promise.all([
    listNow(database(), kind),
    listImports(database(), kind),
  ]);
  const [page, wanted] = [readPage(asked(given.page)), asked(given.find)];
  const key = nameKey(wanted);
  const lines = (now?.lines ?? []).filter(
    ({ name, code, phone }) =>
      !key || [name, code ?? "", phone ?? ""].some((text) => nameKey(text).includes(key)),
  );
  const change = may(me.role, "list.import");
  return (
    <Shell person={me} at="/lists">
      <Head
        back={{ href: "/lists", to: "All lists" }}
        title={TITLES[kind].title}
        about={now ? TITLES[kind].about : `${TITLES[kind].about} No list yet.`}
      />
      {now && (
        <>
          {kind === "balances" && (
            <p className="card line total">
              <span>Total owed to you</span>
              <strong>{naira(totalOf(now.lines))}</strong>
            </p>
          )}
          <div className="finder">
            <search>
              <form method="get">
                <Search size={18} aria-hidden="true" />
                <input
                  type="search"
                  name="find"
                  defaultValue={wanted}
                  maxLength={100}
                  aria-label="Find in this list"
                  placeholder="Name, code or phone number"
                />
                <button type="submit" className="quiet">
                  Find
                </button>
              </form>
            </search>
          </div>
          <p role="status" className="soft">
            {wanted ? `${howMany(kind, lines.length)} found` : howMany(kind, lines.length)}
          </p>
          <ul className="rows plain">
            {lines.slice((page - 1) * PAGE, page * PAGE).map((line, i) => {
              const [name, about] = say(kind, line);
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: two real lines can say the same
                <li key={i} className="line">
                  <span>{name}</span>
                  <strong>{about}</strong>
                </li>
              );
            })}
          </ul>
          <Pages
            at={`/lists/${kind}`}
            query={wanted ? new URLSearchParams({ find: wanted }) : undefined}
            page={page}
            total={lines.length}
            what={TITLES[kind].many}
          />
        </>
      )}
      {change && (
        <section className="card stack">
          <h2>{now ? "Replace this list" : "Send your list"}</h2>
          <Upload
            to={`/lists/${kind}/files`}
            label="List file"
            hint={`Excel or CSV, up to 10 MB. ${now ? "It replaces your whole list, so send all of it. " : ""}You check it before anything changes.`}
          />
        </section>
      )}
      {imports.length > 0 && (
        <>
          <h2 className="day">Files you sent</h2>
          <ul className="rows">
            {imports.map(({ id, lines: size, at, by, undoneAt, undoneBy }) => (
              <li key={id}>
                <FileSpreadsheet className="sign" size={22} aria-hidden="true" />
                <div className="what">
                  <p>
                    {howMany(kind, size)}, from {by ?? "someone"}, {on(at)}
                  </p>
                  {undoneAt && (
                    <p>
                      Undone by {undoneBy ?? "someone"}, {on(undoneAt)}
                    </p>
                  )}
                </div>
                {id === now?.id && (
                  <>
                    <span className="word confirmed">
                      <Check size={16} aria-hidden="true" /> In use
                    </span>
                    {change && (
                      <div className="do">
                        <AskFirst
                          act={undoImportForm}
                          id={id}
                          change={kind}
                          said="Your earlier list is back"
                          title="Undo this file?"
                          about="Your earlier list comes back, and we check orders against that one."
                        >
                          Undo this file
                        </AskFirst>
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Shell>
  );
}
