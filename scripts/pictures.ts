/**
 * Take the pictures in the README and the guide again, from a fresh demo:
 *   deploy/demo
 *   DEMO_PASSWORD=… node scripts/pictures.ts http://localhost:3001
 * It needs Google Chrome, and refuses any copy that is not a demo, so no real shop can end up in them.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { type BrowserContextOptions, chromium, type Page } from "playwright-core";

const site = process.argv[2] ?? "http://localhost:3001";
const password = process.env.DEMO_PASSWORD;
assert(password, "Give the demo's password in DEMO_PASSWORD.");
const out = new URL("../docs/pictures/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
try {
  const first = await browser.newPage();
  await first.goto(`${site}/sign-in`);
  await first.getByLabel("Email").fill("demo@example.com");
  await first.getByLabel("Password").fill(password);
  await first.keyboard.press("Enter");
  await first.waitForURL(`${site}/`);
  assert(await first.getByText("Nothing here is real, so press anything").isVisible());
  const storageState = await first.context().storageState();

  const wide = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 };
  const phone = { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 };
  async function at(options: BrowserContextOptions, steps: (page: Page) => Promise<void>) {
    const context = await browser.newContext({ storageState, reducedMotion: "reduce", ...options });
    await steps(await context.newPage());
    await context.close();
  }
  const take = async (page: Page, name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}${name}.png` });
    console.info(name);
  };
  const ask = async (page: Page, question: string) => {
    await page.getByLabel("Your question").fill(question);
    await page.keyboard.press("Enter");
    await page.locator(".turn").last().locator(".told").waitFor();
  };

  for (const colorScheme of ["light", "dark"] as const)
    await at({ ...wide, colorScheme }, async (page) => {
      await page.goto(site);
      await take(page, `home-${colorScheme}`);
    });
  await at({ ...wide, viewport: { width: 1280, height: 760 } }, async (page) => {
    await page.goto(`${site}/welcome`);
    await take(page, "welcome");
  });
  await at(wide, async (page) => {
    await page.goto(`${site}/connections`);
    await take(page, "connections");
    await page.goto(`${site}/todo/messages`);
    await page.getByRole("link", { name: "Open this message" }).first().click();
    await page.getByRole("heading", { name: "Make an order from this message" }).waitFor();
    await take(page, "message");
    await page.goto(`${site}/settings/ai?with=openai`);
    await take(page, "ai");
    await page.goto(`${site}/orders`);
    await page.getByRole("button", { name: "Ask AI" }).click();
    await ask(page, "Who has not paid?");
    await take(page, "co-pilot");
    await page.keyboard.press("Escape");
    // The newest payment that two sources reported.
    await page.goto(`${site}/payments`);
    await page.locator("li, a", { hasText: "seen in 2 places" }).last().click();
    await page.getByRole("heading", { level: 1 }).waitFor();
    await take(page, "payment");
  });
  await at(wide, async (page) => {
    await page.goto(`${site}/orders?show=owed`);
    const orders = await page
      .locator('main a[href^="/orders/"]')
      .evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
    for (const order of orders.filter((href) => /[0-9a-f-]{36}$/.test(href))) {
      await page.goto(order);
      if (await page.getByRole("button", { name: "Match them" }).count()) break;
    }
    await take(page, "order");
  });
  await at(phone, async (page) => {
    await page.goto(site);
    await take(page, "phone-home");
    await page.goto(`${site}/payments`);
    await take(page, "phone-payments");
    await page.goto(site);
    await page.getByRole("button", { name: "Ask AI" }).click();
    await ask(page, "Did Ada pay?");
    await take(page, "phone-co-pilot");
  });
} finally {
  await browser.close();
}
