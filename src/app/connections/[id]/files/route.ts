import { openConnection } from "../../../../db/connections.ts";
import { database } from "../../../../db/pool.ts";
import { fromExcel } from "../../../../importer/excel.ts";
import { LARGEST_FILE, saveFile } from "../../../../receiving/files.ts";
import { readBody } from "../../../../receiving/receive.ts";
import { UUID } from "../../../form-data.ts";
import { mayChange } from "../../../guard.ts";

const no = (status: number, problem: string) => Response.json({ problem }, { status });

/** Keeps a statement file; one from Excel as CSV. Nothing in it counts until its page is accepted. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await mayChange("statement.import");
  const { id } = await params;
  const row = UUID.test(id) ? await openConnection(database(), id) : undefined;
  if (row?.connector !== "statement" || row.disabled_at)
    return no(404, "That account was not found.");
  const body = await readBody(request, 60_000, LARGEST_FILE);
  if (body === "too large")
    return no(413, "The file is larger than 10 MB. Choose fewer days and try again.");
  if (!body?.length) return no(400, "The file is empty, or part of it is missing. Try again.");
  const opened = await fromExcel(body);
  if ("problem" in opened) return no(422, opened.problem);
  const notice = await saveFile(database(), id, opened.body);
  return notice
    ? Response.json({ saved: notice })
    : no(429, "Too many files for now. Try again in a minute.");
}
