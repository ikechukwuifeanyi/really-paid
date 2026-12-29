import { defineConfig } from "vitest/config";

const limits = { testTimeout: 20_000, hookTimeout: 30_000 };
// These hold a stopwatch, so they run one at a time, after all the others.
const timed = ["asking", "checks", "files", "lists", "rules"].map(
  (name) => `tests/${name}.test.ts`,
);

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "tests",
          include: ["tests/**/*.test.ts"],
          exclude: timed,
          sequence: { groupOrder: 0 },
          ...limits,
        },
      },
      {
        test: {
          name: "timed",
          include: timed,
          maxWorkers: 1,
          sequence: { groupOrder: 1 },
          ...limits,
        },
      },
    ],
  },
});
