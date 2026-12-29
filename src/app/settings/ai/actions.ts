"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { masterKey } from "../../../config.ts";
import { guardedClient } from "../../../connections/client.ts";
import { readMoney } from "../../../core/money.ts";
import { database } from "../../../db/pool.ts";
import { setAi, turnOffAi } from "../../../db/readings.ts";
import { checkKey, companyOf } from "../../../reader/ask.ts";
import type { FormState } from "../../actions.ts";
import { text } from "../../form-data.ts";
import { mayChange } from "../../guard.ts";

export async function aiForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("ai.manage");
  const company = companyOf(text(form, "company"));
  if (!company) return { problem: "Choose an AI company." };
  const model = company.models.find(({ id }) => id === text(form, "model"));
  if (!model) return { problem: "Choose a model." };
  const limit = readMoney(text(form, "limit"), "USD");
  if (!limit.ok || limit.money.minor > 1_000_000n)
    return { problem: "Type the limit in dollars, up to 10,000." };
  if (form.get("agree") !== "yes") return { problem: "Tick the box if you agree." };
  const key = text(form, "key", 2001).trim();
  if (key && !company.key.shape.test(key))
    return { problem: `This is not the right kind of ${company.name} key. ${company.key.wrong}` };
  try {
    masterKey();
  } catch {
    return {
      problem:
        "Really Paid can't save a key safely yet. The person who set it up must add MASTER_KEY, then restart it.",
    };
  }
  // Only a clear "no" stops it. It is asked again with every message anyway.
  if (key && (await checkKey(guardedClient(company.operations), company, key)) === "key")
    return { problem: `${company.name} did not accept that key, so nothing was saved.` };
  const given = {
    company: company.id,
    model: model.id,
    limitCents: Number(limit.money.minor),
    questions: form.get("questions") === "yes",
    ...(key && { key }),
  };
  const saved = await setAi(database(), masterKey, given, `person:${me.id}`).catch(
    (error: { code?: string }) => {
      if (error.code === "key_not_opened") return false;
      throw error;
    },
  );
  if (!saved) return { problem: `Paste your ${company.name} key.` };
  revalidatePath("/", "layout");
  redirect("/settings/ai");
}

export async function aiOffForm(_: FormState, _form: FormData): Promise<FormState> {
  const me = await mayChange("ai.manage");
  await turnOffAi(database(), `person:${me.id}`);
  revalidatePath("/", "layout");
  redirect("/settings/ai");
}
