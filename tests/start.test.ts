import { afterEach, beforeEach, expect, test, vi } from "vitest";

const keepStarting = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../src/worker/worker.ts", () => ({ keepStarting }));
const { register } = await import("../src/instrumentation.ts");

const GOOD = {
  NEXT_RUNTIME: "nodejs",
  DATABASE_URL: "postgresql://rp_app:made-up@localhost:5432/x",
  APP_URL: "https://paid.example.com",
  AUTH_SECRET: "a-made-up-secret-that-is-long-enough",
  SETUP_CODE: "a-made-up-setup-code",
  MASTER_KEY: "a-made-up-master-key-that-is-long",
};
let said: string;
let exit: unknown;
beforeEach(() => {
  keepStarting.mockClear();
  exit = undefined;
  said = "";
  for (const [name, value] of Object.entries(GOOD)) vi.stubEnv(name, value);
  vi.spyOn(console, "error").mockImplementation((line) => {
    said += String(line);
  });
  vi.spyOn(process, "exit").mockImplementation((code) => {
    exit = code;
    throw new Error("stopped");
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("with good settings it starts the worker", async () => {
  await register();
  expect(keepStarting).toHaveBeenCalledOnce();
  expect(exit).toBeUndefined();
});

test.each([
  ["DATABASE_URL", ""],
  ["APP_URL", "http://paid.example.com"],
  ["AUTH_SECRET", "too-short"],
  ["SETUP_CODE", ""],
  ["MASTER_KEY", "local-only-master-key-that-is-long-enough"],
])("a bad %s stops the program and is named, without its value", async (name, value) => {
  vi.stubEnv(name, value);
  await expect(register()).rejects.toThrow("stopped");
  expect(exit).toBe(1);
  expect(said).toContain(name);
  if (value) expect(said).not.toContain(value);
  expect(keepStarting).not.toHaveBeenCalled();
});
