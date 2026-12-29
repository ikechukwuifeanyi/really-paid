import { expect, test } from "vitest";
import { checkOrder } from "../src/core/checks.ts";
import { readOrder } from "../src/core/order.ts";
import { type Answer, type Draft, draftFrom, readAnswer } from "../src/core/reading.ts";
import { PRACTICE, SHOP } from "./practice.ts";

/** Every question on the screen, wherever it stands. */
const asked = ({ doubts, lines }: Draft) => [...doubts, ...lines.flatMap((l) => l.doubts)];
const show = (naira: number) => `₦${naira.toLocaleString("en-NG")}.00`;
const short = ({ lines }: Draft) =>
  lines.map(({ what, quantity, price }) => [what, quantity, price]);

test("there are 40, and each has its own name and words", () => {
  expect(PRACTICE).toHaveLength(40);
  expect(new Set(PRACTICE.map((p) => p.name)).size).toBe(40);
  expect(new Set(PRACTICE.map((p) => p.message)).size).toBe(40);
});

test.each(PRACTICE)("ends as a correct draft or a clear question: $name", (practice) => {
  const { message, reads, more = false } = practice;
  const answer = readAnswer({ lines: reads, more }) as Answer;
  expect(answer).toBeDefined();
  const draft = draftFrom(message, answer, SHOP);
  if ("nothing" in practice) return expect(draft).toEqual({ lines: [], doubts: [] });
  if ("asks" in practice) {
    for (const ask of practice.asks) expect(asked(draft).join("\n")).toMatch(ask);
    return;
  }
  expect(asked(draft)).toEqual([]);
  expect(short(draft)).toEqual(
    practice.right.map(([what, many, price]) => [what, many, show(price)]),
  );
  // Saved as it stands, it is an order that agrees with the list.
  const read = readOrder({ customer: "Ada Obi", note: "", lines: draft.lines });
  if ("problem" in read) throw new Error(read.problem);
  expect(checkOrder(read.order, { products: SHOP }).doubts.map((d) => d.text)).toEqual([]);
  const total = practice.right.reduce(
    (sum, [, many, price]) => sum + Number(many.replaceAll(",", "")) * price,
    0,
  );
  expect(read.order.total).toBe(BigInt(total) * 100n);
});

test("when the reader makes a mistake in a clear order, it is never silent", () => {
  let tried = 0;
  for (const practice of PRACTICE) {
    if (!("right" in practice)) continue;
    const { message, reads, name } = practice;
    for (const [i, line] of reads.entries()) {
      const wrong: [string, Answer["lines"]][] = [
        ["left a line out", reads.filter((_, at) => at !== i)],
        [
          "one too many",
          reads.with(i, { ...line, quantity: `${Number(line.quantity.replaceAll(",", "")) + 1}` }),
        ],
        ["said nothing of how many", reads.with(i, { ...line, quantity: "" })],
        ["another product", reads.with(i, { ...line, product: "Dettol 250ml" })],
        ["another pack", reads.with(i, { ...line, unit: "drum" })],
        ["the same line twice", [...reads, line]],
      ];
      for (const [how, lines] of wrong) {
        // One is what an empty quantity means, so for one of something it is no mistake.
        if (how === "said nothing of how many" && line.quantity === "1") continue;
        tried++;
        const draft = draftFrom(message, { lines, more: false }, SHOP);
        expect(asked(draft).length, `${name}, line ${i + 1}: ${how}`).toBeGreaterThan(0);
      }
    }
  }
  expect(tried).toBeGreaterThan(100);
});
