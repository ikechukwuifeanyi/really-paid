import { isListKind } from "../../../../core/lists.ts";
import { keepFile } from "../../../../db/lists.ts";
import { database } from "../../../../db/pool.ts";
import { fromExcel } from "../../../../importer/excel.ts";
import { LARGEST_FILE } from "../../../../receiving/files.ts";
import { readBody } from "../../../../receiving/receive.ts";
import { mayChange } from "../../../guard.ts";

const no = (status: number, problem: string) => Response.json({ problem }, { status });

/** Keeps a list file; one from Excel as CSV. The list in use stays as it is until the file's page is accepted. */
export async function POST(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const me = await mayChange("list.import");
  const { kind } = await params;
  if (!isListKind(kind)) return no(404, "That list was not found.");
  const body = await readBody(request, 60_000, LARGEST_FILE);
  if (body === "too large") return no(413, "The file is larger than 10 MB. Send only the list.");
  if (!body?.length) return no(400, "The file is empty, or part of it is missing. Try again.");
  const opened = await fromExcel(body);
  if ("problem" in opened) return no(422, opened.problem);
  const saved = await keepFile(database(), kind, opened.body, `person:${me.id}`);
  return saved ? Response.json({ saved }) : no(429, "Too many files today. Try again tomorrow.");
}
