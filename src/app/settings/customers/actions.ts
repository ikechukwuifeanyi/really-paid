"use server";

import { revalidatePath } from "next/cache";
import { readSought } from "../../../core/customer.ts";
import { showMoney } from "../../../core/money.ts";
import { showWhen } from "../../../core/when.ts";
import { showPhone } from "../../../core/words.ts";
import { eraseCustomer, findCustomer, type Gone, type Piece } from "../../../db/customers.ts";
import { database } from "../../../db/pool.ts";
import type { FormState } from "../../actions.ts";
import { text } from "../../form-data.ts";
import { mayChange } from "../../guard.ts";
import { chosen } from "./chosen.ts";

export type Shown = {
  pick: string;
  kind: Piece["kind"];
  sure: boolean;
  what: string;
  about: string;
};
export type Search = {
  problem?: string;
  /** As typed, for the form that comes back. */
  name?: string;
  phone?: string;
  found?: { id: string; pieces: Shown[]; more: boolean };
};

const LISTS = {
  customers: "Your list of customers",
  balances: "Your list of unpaid balances",
  products: "",
};

function show(piece: Piece): Shown {
  const { kind, id, sure, at, words, number, amount, currency = "NGN", from = "" } = piece;
  const on = showWhen({ from: at.getTime(), to: at.getTime() });
  const money = amount === undefined ? "" : showMoney({ minor: amount, currency });
  const [what, about] = {
    order: [`Order ${number}, ${money}`, `${words} · ${on}`],
    payment: [money, `${words} · ${from}, ${on}`],
    message: ["Message", `${words} · ${on}`],
    chat: ["Chat", `${words} · ${on}`],
    line: [words, LISTS[from as keyof typeof LISTS] ?? ""],
    original: [from, `Came on ${on}`],
  }[kind] as [string, string];
  return { pick: `${kind}:${id}`, kind, sure, what, about };
}

export async function findCustomerForm(_: Search, form: FormData): Promise<Search> {
  await mayChange("customer.data");
  const typed = { name: text(form, "name", 200), phone: text(form, "phone", 40) };
  const read = readSought(typed.name, typed.phone);
  if ("problem" in read) return { ...typed, ...read };
  const { pieces, more } = await findCustomer(database(), read.sought);
  const { name, phone } = read.sought;
  return {
    ...{ name, phone: phone ? showPhone(phone) : "" },
    found: { id: crypto.randomUUID(), pieces: pieces.map(show), more },
  };
}

export type Removal = FormState & { gone?: Gone };

export async function removeCustomerForm(_: FormState, form: FormData): Promise<Removal> {
  const me = await mayChange("customer.data");
  const { picks, sought } = chosen(form);
  if (!picks.length) return { problem: "Tick what is about this customer first." };
  const gone = await eraseCustomer(database(), picks, sought, `person:${me.id}`);
  if (!gone) return { problem: "That is already gone. Search again." };
  revalidatePath("/", "layout");
  return { gone };
}
