import { expect, test } from "vitest";
import { draftFrom, hideNumbers } from "../src/core/reading.ts";
import { customerIn, readByRules } from "../src/core/rules.ts";
import { SHOP } from "./practice.ts";

const filled = (message: string) => {
  const words = hideNumbers(message);
  const { lines, doubts } = draftFrom(words, readByRules(words, SHOP), SHOP);
  return {
    lines: lines.map(({ quantity, what }) => `${quantity} ${what}`.trim()),
    warned: doubts.length + lines.flatMap((l) => l.doubts).length > 0,
  };
};

test("a plain order is filled in without AI, however its lines are kept apart", () => {
  const both = { lines: ["2 Garri", "3 Beans"], warned: false };
  for (const message of [
    "2 bags garri, 3 bags beans",
    "Good evening ma, abeg send 2 bags garri and 3 bags of beans",
    "2 bags garri 3 bags beans",
    "garri 2 bags beans 3 bags",
    "garri: 2 bags\nbeans: 3 bags",
    "*2 bags garri* + *3 bags beans*",
    "Two bags garri; three bags beans. Thanks!",
  ])
    expect(filled(message), message).toEqual(both);
});

test('a comma, an "and" or a gap inside a product\'s name does not cut it in two', () => {
  const list = ["Rice, 50 kg", "Salt and Vinegar crisps", "Beans"].map((name) => ({
    name,
    amount: 1n,
  }));
  const { lines } = readByRules(
    "3 rice 50kg, 2 salt and vinegar crisps and 1 rice, 50 kg, beans 4",
    list,
  );
  expect(lines.map((l) => `${l.quantity} ${l.product}`)).toEqual([
    ...["3 rice 50kg", "2 salt and vinegar crisps", "1 rice, 50 kg", "4 beans"],
  ]);
});

test("a word that it doesn't know is pointed at, and never passed over", () => {
  for (const message of [
    "2 bags garri if the price is still the same",
    "2 bags garri for my sister",
    "2 bags garri or beans",
    "Not garri. 3 bags beans",
    "2 bags garri\nadd the small one too",
    "2 bags garri instead of 3 bags beans",
    "2 bags garri, one more than yesterday",
    "3 bags beans but hold the garri",
    "My brother has 2 bags garri",
  ])
    expect(filled(message).warned, message).toBe(true);
});

test("no list, no order and very long words give no lines, and soon", () => {
  expect(readByRules("2 bags garri", []).lines).toEqual([]);
  for (const message of ["Good morning", "How much is garri?", "I don pay for 2 bags garri"])
    expect(filled(message).lines, message).toEqual([]);
  const list = Array.from({ length: 5000 }, (_, i) => ({ name: `Thing ${i} large`, amount: 1n }));
  const began = Date.now();
  readByRules("bag ".repeat(2500), list);
  readByRules("2 thing 7 large ".repeat(600), list);
  expect(Date.now() - began).toBeLessThan(3000);
});

test("the customer is found by number first, then by whole name, and never guessed between two", () => {
  const ada = { name: "Ada Nwosu", phone: "+2348030000001" };
  const all = [ada, { name: "Musa Bello", phone: "+2348030000002" }, { name: "Joy" }];
  expect(customerIn("2 bags garri. Call me on 0803 000 0001", all)).toEqual({
    ...{ name: "Ada Nwosu", how: "number" },
  });
  expect(customerIn("+234 803 000 0002: 2 bags, for ADA NWOSU", all)?.name).toBe("Musa Bello");
  expect(customerIn("this is ada  nwosu, 2 bags garri", all)).toEqual({
    ...{ name: "Ada Nwosu", how: "name" },
  });
  for (const message of [
    "Ada wants garri",
    "Ada Nwosuji here",
    "Joy to the world",
    "From Ada Nwosu to Musa Bello",
    "0803 000 0001 or 0803 000 0002",
    "account 08030000001234",
  ])
    expect(customerIn(message, all), message).toBeUndefined();
});
