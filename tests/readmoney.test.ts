import { expect, test } from "vitest";
import { readMoney, showMoney } from "../src/core/money.ts";

test.each([
  ["5,000", 500_000n],
  ["₦5000.00", 500_000n],
  ["5k", 500_000n],
  ["5.5K", 550_000n],
  ["1.25m", 125_000_000n],
  ["N1,250,000.5", 125_000_050n],
  ["NGN 700", 70_000n],
  ["700.25 NGN", 70_025n],
  ["  0.01 ", 1n],
  ["9999999999999.99", 999_999_999_999_999n],
])("%s is read", (text, minor) => {
  expect(readMoney(text, "NGN")).toEqual({ ok: true, money: { minor, currency: "NGN" } });
});

test.each([
  ["5.000", "unclear"], // five, or five thousand
  ["5,00", "unclear"],
  ["1,00,000", "unclear"],
  ["5,000.123", "unclear"],
  ["5,500k", "unclear"],
  ["1.2345k", "unclear"],
  ["5 000", "unclear"],
  ["-5000", "unclear"],
  ["(5000)", "unclear"],
  ["5000 or 6000", "unclear"],
  ["about 5k", "unclear"],
  ["1e5", "unclear"],
  ["٥٠٠٠", "unclear"],
  ["five thousand", "unclear"],
  ["$5,000", "other currency"],
  ["USD 50", "other currency"],
  ["", "empty"],
  ["0.00", "zero"],
  ["10000000000000", "too large"],
])("%s is refused", (text, why) => {
  expect(readMoney(text, "NGN")).toEqual({ ok: false, why });
});

test("an unsupported currency is a mistake in our code, not a reading", () => {
  expect(() => readMoney("5", "JPY")).toThrow("JPY");
});

test("what is shown reads back as the same money", () => {
  for (const minor of [1n, 99n, 100n, 99_999n, 100_000n, 123_456_789n])
    expect(readMoney(showMoney({ minor, currency: "NGN" }), "NGN")).toEqual({
      ok: true,
      money: { minor, currency: "NGN" },
    });
  expect(showMoney({ minor: -200_000n, currency: "USD" })).toBe("-USD 2,000.00");
});
