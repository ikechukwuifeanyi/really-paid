"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readMoney, showMoney } from "../../core/money.ts";
import { matchPayment, undoMatch } from "../../db/matches.ts";
import { database } from "../../db/pool.ts";
import type { FormState } from "../actions.ts";
import { text, UUID } from "../form-data.ts";
import { mayChange } from "../guard.ts";

const CHANGED = {
  problem: "This just changed, so nothing was done. The page now shows the latest. Check it again.",
};

export async function matchForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.match");
  const [id, payment, seen] = [text(form, "order"), text(form, "payment"), text(form, "seen")];
  const number = /^\s*(?:order\s*)?#?\s*(\d{1,15})\s*$/i.exec(text(form, "number"))?.[1];
  if (!UUID.test(payment) || !/^\d{1,16}$/.test(seen)) return CHANGED;
  if (!UUID.test(id) && !number) return { problem: "Type the order number, such as 12." };
  const typed = text(form, "amount").trim();
  const read = typed ? readMoney(typed, "NGN") : undefined;
  if (read && !read.ok) return { problem: "Write the amount like 5,000." };
  const done = await matchPayment(
    database(),
    {
      order: number ? { number } : { id },
      payment,
      amount: read?.money.minor,
      seenFree: BigInt(seen),
    },
    `person:${me.id}`,
  );
  if (done === "changed") return CHANGED;
  if (done === "no order")
    return { problem: "There is no open order with that number. It may be cancelled." };
  if (done === "nothing owed") return { problem: "Nothing more is owed on that order." };
  if ("most" in done)
    return {
      problem: `At most ${showMoney({ minor: done.most, currency: "NGN" })} can be matched. That is all that is owed, or all that is left of the payment.`,
    };
  revalidatePath("/", "layout");
  redirect(`/orders/${done.order}`);
}

export async function undoMatchForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("payment.match");
  const id = text(form, "id");
  if (!UUID.test(id) || !(await undoMatch(database(), id, `person:${me.id}`))) return CHANGED;
  revalidatePath("/", "layout");
  return {};
}
