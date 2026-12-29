"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { masterKey } from "../../config.ts";
import { MOST_LINES, readOrder, type TypedOrder } from "../../core/order.ts";
import { approveOrder } from "../../db/approvals.ts";
import { settleShop } from "../../db/arrivals.ts";
import { keepMessage, sayMessage } from "../../db/messages.ts";
import { addOrder, cancelOrder, changeOrder } from "../../db/orders.ts";
import { leaveOut, sendTo } from "../../db/out.ts";
import { database } from "../../db/pool.ts";
import { readMessage } from "../../reader/read.ts";
import { sendNow } from "../../worker/worker.ts";
import type { FormState } from "../actions.ts";
import { text, UUID } from "../form-data.ts";
import { mayChange } from "../guard.ts";
import { WHY } from "./reading.tsx";
import { wordsOf } from "./words-of.ts";

const CHANGED = {
  problem: "Someone just changed this order, so nothing was saved. Check it, then try again.",
};

function typedOrder(form: FormData): TypedOrder {
  const all = (name: string) =>
    form
      .getAll(name)
      .slice(0, MOST_LINES + 1)
      .map((value) => (typeof value === "string" ? value.slice(0, 1000) : ""));
  const [quantities, prices] = [all("quantity"), all("price")];
  return {
    customer: text(form, "customer"),
    note: text(form, "note", 2000),
    lines: all("what").map((what, i) => ({
      what,
      quantity: quantities[i] ?? "",
      price: prices[i] ?? "",
    })),
  };
}

export async function addOrderForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.change");
  let id = text(form, "id");
  if (!UUID.test(id)) id = randomUUID();
  const read = readOrder(typedOrder(form));
  if ("problem" in read) return read;
  const message = text(form, "message") || undefined;
  if (message && !UUID.test(message)) return { problem: "Open the message again." };
  // Sent twice: the first one was saved, so show that.
  const save = () => addOrder(database(), id, read.order, `person:${me.id}`, message);
  let saved = await save();
  // Gone back to, a page still holds the number of the order before. This is another order.
  if (!saved) {
    id = randomUUID();
    saved = await save();
  }
  if (saved === "taken")
    return {
      problem: "Someone already made an order from this message, so this one was not saved.",
    };
  if (!saved)
    return {
      problem: "It could not be saved. Try once more.",
    };
  revalidatePath("/", "layout");
  redirect(`/orders/${id}`);
}

export async function pasteForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.change");
  let id = text(form, "id");
  if (!UUID.test(id)) id = randomUUID();
  const given = wordsOf(text(form, "words", 25_000));
  if ("problem" in given) return given;
  // Gone back to, a page still holds the number of what was pasted before. This is another message.
  if (!(await keepMessage(database(), id, given.words, `person:${me.id}`))) {
    id = randomUUID();
    await keepMessage(database(), id, given.words, `person:${me.id}`);
  }
  revalidatePath("/", "layout");
  redirect(`/orders/messages/${id}`);
}

export async function messageForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.change");
  const [id, isOrder] = [text(form, "id"), text(form, "change") === "order"];
  if (!UUID.test(id) || !(await sayMessage(database(), id, isOrder, `person:${me.id}`)))
    return { problem: "Someone just made an order from this message." };
  revalidatePath("/", "layout");
  redirect(`/orders/messages/${id}`);
}

/** It only fills in the form. What the model said is kept beside the message, never as an order. */
export async function readForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.change");
  const id = text(form, "id");
  if (!UUID.test(id)) return { problem: "Open the message again." };
  const answer = await readMessage({ pool: database(), master: masterKey }, id, `person:${me.id}`);
  if (answer !== "read") return { problem: `${WHY[answer]} You can type the order as usual.` };
  revalidatePath(`/orders/messages/${id}`);
  redirect(`/orders/messages/${id}`);
}

export async function changeOrderForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.change");
  const [id, seen] = [text(form, "id"), Number(text(form, "seen"))];
  const read = readOrder(typedOrder(form));
  if ("problem" in read) return read;
  if (
    !UUID.test(id) ||
    !Number.isSafeInteger(seen) ||
    !(await changeOrder(database(), id, seen, read.order, `person:${me.id}`))
  )
    return {
      problem:
        "Someone changed this order while you were typing, so nothing was saved. Go back to the order, check it, then change it again.",
    };
  revalidatePath("/orders");
  redirect(`/orders/${id}`);
}

export async function approveForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.approve");
  const [id, version] = [text(form, "id"), Number(text(form, "seen"))];
  if (!UUID.test(id) || !Number.isSafeInteger(version)) return CHANGED;
  const seen = { version, doubts: text(form, "doubts"), sure: form.get("sure") === "yes" };
  const answer = await approveOrder(database(), id, seen, `person:${me.id}`);
  if (answer === "changed")
    return {
      problem:
        "Someone just changed this order, so it was not approved. This page now shows the new version. Check it again.",
    };
  if (answer === "other doubts")
    return {
      problem:
        "Your lists just changed, so the order was not approved. This page shows what is different. Check it again.",
    };
  if (answer === "not sure")
    return { problem: "Read what is different, then tick the box if you are sure." };
  sendNow();
  revalidatePath("/orders");
  redirect(`/orders/${id}`);
}

export async function sendOutForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.send");
  const id = text(form, "id");
  const [, what, place = ""] = /^(send|leave) (.+)$/.exec(text(form, "change")) ?? [];
  const change = what === "send" ? sendTo : leaveOut;
  if (
    !UUID.test(id) ||
    !UUID.test(place) ||
    !(await change(database(), id, place, `person:${me.id}`))
  )
    return {
      problem: "This just changed, so nothing was done. The page now shows the latest.",
    };
  if (what === "send") sendNow();
  revalidatePath("/", "layout");
  return {};
}

export async function shopForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.change");
  const id = text(form, "id");
  const [, what, seen] = /^(take|keep) (\d{1,9})$/.exec(text(form, "change")) ?? [];
  if (
    !UUID.test(id) ||
    !what ||
    !(await settleShop(database(), id, Number(seen), what === "take", `person:${me.id}`))
  )
    return CHANGED;
  revalidatePath("/", "layout");
  redirect(`/orders/${id}`);
}

export async function cancelOrderForm(_: FormState, form: FormData): Promise<FormState> {
  const me = await mayChange("order.change");
  const [id, change] = [text(form, "id"), text(form, "change")];
  const [, what, seen] = /^(cancel|open) (\d{1,9})$/.exec(change) ?? [];
  if (
    !UUID.test(id) ||
    !what ||
    !(await cancelOrder(database(), id, Number(seen), what === "cancel", `person:${me.id}`))
  )
    return CHANGED;
  revalidatePath("/orders");
  redirect(`/orders/${id}`);
}
