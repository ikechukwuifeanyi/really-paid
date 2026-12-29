"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { database } from "../../../db/pool.ts";
import { makeFile } from "../../../db/sent.ts";
import type { FormState } from "../../actions.ts";
import { text, UUID } from "../../form-data.ts";
import { mayChange } from "../../guard.ts";

export async function makeFileForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.send");
  const given = text(form, "id");
  const id = UUID.test(given) ? given : randomUUID();
  if (!(await makeFile(database(), id, `person:${me.id}`)))
    return { problem: "No order is waiting any more. Someone may have just made the file." };
  revalidatePath("/orders");
  redirect("/orders/files");
}
