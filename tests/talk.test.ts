import { expect, test } from "vitest";
import { NOTHING, readTalk, type Turn, writeTalk } from "../src/app/copilot/talk.ts";

const NOW = 1_800_000_000_000;
const open = (ago: number, ask: string): Turn => ({ id: NOW - ago, ask });
const turn = (ago: number): Turn => ({
  ...{ id: NOW - ago, ask: "did Ada pay?" },
  reply: {
    say: ["1 payment fits."],
    rows: [{ to: "/payments/1", name: "ADA", about: "Yesterday", worth: "₦9,000.00" }],
    go: { to: "/payments", name: "See payments" },
  },
});
const held = (turns: Turn[], words = "") => writeTalk("ada", { turns, words });

test("what was said comes back as it was, for the same person", () => {
  const turns = [turn(9000), { ...open(5000, "who owes?"), lost: true as const }];
  expect(readTalk(held(turns, "half a quest"), "ada", NOW)).toEqual({
    turns: JSON.parse(JSON.stringify(turns)),
    words: "half a quest",
  });
  for (const who of ["musa", ""]) expect(readTalk(held(turns), who, NOW)).toEqual(NOTHING);
});

test("a question without its answer goes back into the box, unless something else is there", () => {
  const one = open(10, "who owes?");
  expect(readTalk(held([turn(99), one]), "ada", NOW)).toMatchObject({
    ...{ turns: [{ id: NOW - 99 }], words: "who owes?" },
  });
  expect(readTalk(held([one], "new words"), "ada", NOW).words).toBe("new words");
});

test("a day later it is gone, and a long talk keeps its newest part", () => {
  const day = 86_400_000;
  expect(readTalk(held([turn(day), turn(day - 1)]), "ada", NOW).turns).toHaveLength(1);
  const long = Array.from({ length: 50 }, (_, i) => turn(50 - i));
  const { turns } = readTalk(held(long), "ada", NOW);
  expect([turns.length, turns.at(-1)?.id]).toEqual([30, NOW - 1]);
});

test("anything odd in the browser's memory is nothing, and a link only leads into this copy", () => {
  const bad = (reply: unknown) => held([{ ...turn(1), reply } as Turn]);
  const row = { to: "/payments", name: "x", about: "" };
  for (const text of [
    null,
    "",
    "{",
    "[]",
    "null",
    '{"who":"ada"}',
    '{"who":"ada","words":"","turns":[1]}',
    bad({ say: "x" }),
    bad({ say: [], rows: {} }),
    bad({ say: [], rows: [{ ...row, about: {} }] }),
    ...["javascript:alert(1)", "//elsewhere.example", "/\\elsewhere.example", 5].flatMap((to) => [
      bad({ say: [], go: { to, name: "x" } }),
      bad({ say: [], rows: [{ ...row, to }] }),
    ]),
  ])
    expect(readTalk(text, "ada", NOW), String(text)).toEqual(NOTHING);
  expect(readTalk(bad({ say: [], rows: [row] }), "ada", NOW).turns).toHaveLength(1);
});
