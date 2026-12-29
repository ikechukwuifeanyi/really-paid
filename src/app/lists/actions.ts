"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isListKind, type ListKind } from "../../core/lists.ts";
import { openImportFile, undoImport } from "../../db/lists.ts";
import { database } from "../../db/pool.ts";
import { acceptList, previewList } from "../../importer/lists.ts";
import type { FormState } from "../actions.ts";
import { text, UUID } from "../form-data.ts";
import { mayChange } from "../guard.ts";
import { type ListState, saysOf } from "./words.ts";

const GONE = { problem: "That file was not found. Go back and send it again." };

/** Which file a form is about, and what its columns mean. */
function chosen(form: FormData): { kind: ListKind; file: string; roles: string[] } | undefined {
  const [kind, file] = [text(form, "kind"), text(form, "file")];
  if (!isListKind(kind) || !UUID.test(file)) return undefined;
  const roles: string[] = [];
  while (roles.length < 100 && form.has(`role${roles.length}`))
    roles.push(text(form, `role${roles.length}`, 20));
  return { kind, file, roles };
}

export async function previewListForm(_: ListState, form: FormData): Promise<ListState> {
  await mayChange("list.import");
  const given = chosen(form);
  const body = given && (await openImportFile(database(), given.kind, given.file));
  if (!body) return GONE;
  const { kind, roles } = given;
  const read = await previewList(database(), kind, body, roles);
  return "problem" in read ? { roles, ...read } : { roles, preview: saysOf(kind, read) };
}

export async function acceptListForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("list.import");
  const given = chosen(form);
  if (!given) return GONE;
  const [seen, sure] = [text(form, "seen") || undefined, form.get("sure") === "yes"];
  const answer = await acceptList(database(), { ...given, seen, sure }, `person:${me.id}`);
  if (typeof answer === "object") return answer;
  if (answer === "gone") return GONE;
  if (answer === "not sure")
    return { problem: "Read the warnings, then tick the box if you are sure." };
  if (answer === "moved")
    return {
      problem:
        "Someone changed this list while you were here, so nothing was saved. Check it again.",
    };
  revalidatePath("/lists");
  redirect(`/lists/${given.kind}`);
}

export async function undoImportForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("list.import");
  const [kind, id] = [text(form, "change"), text(form, "id")];
  if (
    !isListKind(kind) ||
    !UUID.test(id) ||
    !(await undoImport(database(), kind, id, `person:${me.id}`))
  )
    return { problem: "This list is not in use any more, so nothing was undone." };
  revalidatePath("/lists");
  redirect(`/lists/${kind}`);
}
