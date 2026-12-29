import { notFound } from "next/navigation";
import { isListKind } from "../../../../../core/lists.ts";
import { openImportFile } from "../../../../../db/lists.ts";
import { database } from "../../../../../db/pool.ts";
import { previewList } from "../../../../../importer/lists.ts";
import { guessRoles, MEANINGS, openList } from "../../../../../importer/read.ts";
import { UUID } from "../../../../form-data.ts";
import { mayView } from "../../../../guard.ts";
import { Shell } from "../../../../shell.tsx";
import { Head } from "../../../../ui/parts.tsx";
import { seenColumns } from "../../../../what-it-says.tsx";
import { acceptListForm, previewListForm } from "../../../actions.ts";
import { ListForm } from "../../../list-form.tsx";
import { saysOf, TITLES } from "../../../words.ts";

export const metadata = { title: "Check a list · Really Paid" };

export default async function Page({
  params,
}: {
  params: Promise<{ kind: string; file: string }>;
}) {
  const me = await mayView("list.import");
  const { kind, file } = await params;
  if (!isListKind(kind)) notFound();
  const body = UUID.test(file) ? await openImportFile(database(), kind, file) : undefined;
  if (!body) notFound();
  const opened = openList(kind, body);
  const roles = "problem" in opened ? [] : guessRoles(kind, opened.header);
  const read = await previewList(database(), kind, body, roles);
  return (
    <Shell person={me} at="/lists">
      <Head
        back={{ href: `/lists/${kind}`, to: `Back to ${TITLES[kind].title.toLowerCase()}` }}
        title="Check this list"
      />
      {"problem" in opened ? (
        <p className="notice problem">{opened.problem}</p>
      ) : (
        <ListForm
          preview={previewListForm}
          accept={acceptListForm}
          initial={"problem" in read ? {} : { preview: saysOf(kind, read) }}
          kind={kind}
          file={file}
          columns={seenColumns(opened.header, opened.rows, opened.start)}
          roles={roles}
          meanings={Object.entries(MEANINGS[kind])}
        />
      )}
    </Shell>
  );
}
