import { showPhone } from "../../core/words.ts";
import { linesToOffer } from "../../db/lists.ts";
import { database } from "../../db/pool.ts";
import { naira } from "../lists/words.ts";
import type { Offer } from "./order-form.tsx";

/** "43500" or "43500.50": the way a person would type it. */
const typed = (amount: string) =>
  amount.endsWith("00") ? amount.slice(0, -2) : `${amount.slice(0, -2)}.${amount.slice(-2)}`;

/** The owner's own names, and the price on the list, to pick from while typing an order. */
export async function offered(): Promise<Offer> {
  const [customers, products] = await Promise.all([
    linesToOffer(database(), "customers"),
    linesToOffer(database(), "products"),
  ]);
  const named = new Map<string, number>();
  for (const { name } of products) named.set(name, (named.get(name) ?? 0) + 1);
  return {
    customers: customers.map(({ name, phone }) => ({
      name,
      ...(phone && { about: showPhone(phone) }),
    })),
    products: products.map(({ name, unit, amount }) => ({
      // Two products with one name are told apart by their unit, as the check of the order does.
      name: (named.get(name) ?? 0) > 1 && unit ? `${name} ${unit}` : name,
      about: [amount && naira(BigInt(amount)), unit && `for one ${unit}`].filter(Boolean).join(" "),
      ...(amount && amount.length > 2 && { price: typed(amount) }),
    })),
  };
}
