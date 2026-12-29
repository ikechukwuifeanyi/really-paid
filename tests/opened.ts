import assert from "node:assert/strict";
import { chromium } from "playwright-core";

/** What an owner sees after the installer opens its link. Given that link by scripts/smoke-install. */
const link = process.argv[2] ?? "";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  await page.goto(link);
  await page.locator("input[type=hidden][name=code]").waitFor({ state: "attached" });
  assert.equal(await page.getByLabel("Setup code").count(), 0, "it still asks for the code");
  assert(!page.url().includes("#"), "the code is still in the address");
  await page.getByLabel("Your name").fill("Ada Obi");
  await page.getByLabel("Email").fill("ada@example.com");
  await page.getByLabel("Password").fill("made-up words for a test");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "It works, Ada" }).waitFor();
  await page.getByText("Only you, on this computer").waitFor();
  await page.getByRole("link", { name: "Connect where your money comes in" }).click();
  await page.getByRole("heading", { name: "Connections", level: 1 }).waitFor();
  // It works once. A second person with the same link gets the sign-in instead.
  const other = await (await browser.newContext()).newPage();
  await other.goto(link);
  await other.getByRole("button", { name: "Sign in" }).waitFor();
} finally {
  await browser.close();
}
