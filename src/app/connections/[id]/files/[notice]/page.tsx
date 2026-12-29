import { notFound } from "next/navigation";
import {
  COLUMNS,
  checkStatementFormat,
  guessColumns,
  headerOf,
} from "../../../../../connections/statement.ts";
import { openTable } from "../../../../../core/table.ts";
import { openConnection } from "../../../../../db/connections.ts";
import { openFile } from "../../../../../db/files.ts";
import { database } from "../../../../../db/pool.ts";
import { UUID } from "../../../../form-data.ts";
import { mayView } from "../../../../guard.ts";
import { Shell } from "../../../../shell.tsx";
import { Head } from "../../../../ui/parts.tsx";
import { seenColumns } from "../../../../what-it-says.tsx";
import { acceptFileForm, previewFileForm } from "../../../actions.ts";
import { FileForm } from "../../../file-form.tsx";
import { stateOfFile } from "../../../preview.ts";

export const metadata = { title: "Statement file · Really Paid" };

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; notice: string }>;
}) {
  const me = await mayView("statement.import");
  const { id, notice } = await params;
  const row = UUID.test(id) ? await openConnection(database(), id) : undefined;
  const file = UUID.test(notice) ? await openFile(database(), id, notice) : undefined;
  if (row?.connector !== "statement" || !file) notFound();

  const table = openTable(file.body);
  const rows = "rows" in table ? table.rows : [];
  const at = headerOf(rows);
  const header = at === undefined ? undefined : rows[at];
  const saved = checkStatementFormat(file.format);
  const name = (text: string) => text.replace(/\s+/g, " ").trim().toUpperCase();
  const fits = saved && header && saved.header.join("\n") === header.map(name).join("\n");
  const roles = fits
    ? header.map((_, i) => Object.entries(saved.columns).find(([, c]) => c === i)?.[0] ?? "")
    : guessColumns(header ?? []);

  return (
    <Shell person={me} at="/connections">
      <Head
        back={{ href: `/connections/${id}`, to: `Back to ${row.label}` }}
        title="Check this file"
      />
      {file.erased ? (
        <p className="notice">
          This file was removed with a customer’s data. The money counted from it stays.
        </p>
      ) : file.approved ? (
        <p className="notice">You already sent this file. Nothing was counted twice.</p>
      ) : !header ? (
        <p className="notice problem">
          {"problem" in table
            ? table.problem
            : "We could not find the column names in this file. Download it from your bank again, with the headings."}
        </p>
      ) : (
        <FileForm
          preview={previewFileForm}
          accept={acceptFileForm}
          initial={fits ? await stateOfFile(id, file.body, saved) : {}}
          id={id}
          notice={notice}
          columns={seenColumns(header, rows, (at ?? 0) + 1)}
          roles={roles}
          meanings={Object.entries(COLUMNS)}
          dates={saved?.dates ?? "day first"}
          lumps={(saved?.lumps ?? ["SETTLEMENT", "STLMT"]).join("\n")}
          skip={(saved?.skip ?? []).join("\n")}
        />
      )}
    </Shell>
  );
}
