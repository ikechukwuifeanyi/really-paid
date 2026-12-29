/**
 * On the real image: a web message and a statement about the same money count once.
 * By keyboard alone, at 360 px. Run by scripts/smoke, because it needs an empty copy.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import moniepoint from "../connectors/moniepoint/samples.ts";
import paystack from "../connectors/paystack/samples.ts";
import { workbook } from "../src/core/workbook.ts";
import { openPool } from "../src/db/pool.ts";
import { aiInUse, finishReading, setAi, startReading } from "../src/db/readings.ts";
import { readWorkbook } from "../src/importer/xlsx.ts";
import { CONNECTORS } from "../src/receiving/connectors.ts";
import { lookUp } from "../src/receiving/lookup.ts";
import { pdf } from "./made-files.ts";
import { phoneCode } from "./phone.ts";
import { KEYS } from "./replies.ts";

/** The database that scripts/smoke gives the app: the one on disk, not the tests' own. */
const DATABASE = `postgresql://rp_app:local-only@127.0.0.1:${process.env.REALLY_PAID_PG_PORT ?? "5440"}/really_paid_smoke`;
const site = process.argv[2];
assert(site, "give the address of an empty copy");
const LARGEST_SCRIPTS = 180 * 1024; // docs/experience.md#limits-checked-from-the-first-real-screen
const SESSION = "000013261201090000123456789012";

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
page.setDefaultTimeout(15_000);
const PASSWORD = "made-up words for a test";
const wrong = [] as string[];
page.on("pageerror", (error) => wrong.push(`error on the page: ${error.message}`));
page.on("console", (m) => {
  if (m.type() === "error") wrong.push(`console: ${m.text()} ${m.location().url}`);
});

/** The words a person sees or hears for what has the focus. */
const focused = () =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLInputElement | null;
    if (!el || el === document.body) return "";
    // A file's own box is unseen, and the row of a list is pressed as one: there what is around it shows it.
    const seen = [
      el,
      ...[".drop", ".composer", ".theme label"].map((one) => el.closest(one)),
      el.closest(".cover")?.closest("li"),
    ].some((one) => {
      if (!one) return false;
      const { outlineStyle, outlineColor, opacity } = getComputedStyle(one);
      return outlineStyle !== "none" && !/, 0\)$/.test(outlineColor) && opacity !== "0";
    });
    if (!seen && !el.matches("main, dialog, .middle")) return "FOCUS CAN'T BE SEEN";
    // A new screen starts with the focus on all of it, and that is not a press on what it contains.
    if (el.matches("main, .middle")) return "";
    return el.labels?.[0]?.textContent ?? el.textContent;
  });
async function tabTo(words: string) {
  const seen: string[] = [];
  for (let i = 0; i < 120; i++) {
    await page.keyboard.press("Tab");
    const now = await focused();
    assert.notEqual(now, "FOCUS CAN'T BE SEEN");
    if (now.includes(words)) return;
    seen.push(now.split("\n")[0] ?? "");
  }
  throw new Error(`"${words}" can't be reached by keyboard. Reached: ${seen.join(" | ")}`);
}
async function press(words: string) {
  await tabTo(words);
  await page.keyboard.press("Enter");
}
/** Goes to another screen by the menu at the foot of a phone, where the seldom ones are behind "More". */
async function go(name: string) {
  if (["AI", "People", "Backups", "System"].includes(name)) {
    await go("Settings");
    await press(name);
    return page.waitForURL(`${site}/settings/${name.toLowerCase()}`);
  }
  const seldom = ["Connections", "Settings"].includes(name);
  const wanted = seldom ? "More" : name;
  for (let i = 0; ; i++) {
    assert(i < 120, `"${name}" can't be reached in the menu`);
    await page.keyboard.press("Tab");
    const inMenu = await page.evaluate(
      () => !!document.activeElement?.closest("nav[aria-label=Main]"),
    );
    if (inMenu && (await focused()).includes(wanted)) break;
  }
  if (seldom) {
    await page.keyboard.press("Enter");
    await tabTo(name);
  }
  const to = await page.evaluate(() => (document.activeElement as HTMLAnchorElement).pathname);
  await page.keyboard.press("Enter");
  // The old screen stays until the new one is there, and must not be mistaken for it.
  await page.waitForFunction((path) => location.pathname === path, to);
  // The bars stand at the same place on every screen.
  const now = await page.evaluate(() =>
    [".bar", ".middle", ".tabs"].map((part) => {
      const { x, y, width, height } = document.querySelector(part)?.getBoundingClientRect() ?? {};
      return [x, y, width, height].join(" ");
    }),
  );
  frame ??= now;
  assert.deepEqual(now, frame, `the frame moved on ${to}`);
}
let frame: string[] | undefined;
/** What matters asks first, in a pop-up. Its last button says the same again, or says it plainer. */
async function sure(words: string, answer = words) {
  await press(words);
  await answered(answer);
}
/** The focus starts on the way back, so nobody says yes by pressing Enter twice. */
async function answered(answer: string) {
  // The menu of a phone is a pop-up too, and what it asks lies over it.
  const asked = page.locator("dialog[open]").last();
  await asked.waitFor();
  assert.notEqual((await focused()).trim(), answer, "pressing Enter twice would do it");
  await press(answer);
}
const newOrder = async (way: string) => {
  await press("New order");
  await press(way);
};
async function type(label: string, value: string) {
  await tabTo(label);
  await page.keyboard.type(value);
}
/** Turns AI on with a made-up key and saves a made-up answer, as if a model had read the message. */
async function savedReading(message: string, text?: string) {
  const pool = openPool(DATABASE);
  try {
    const setting = {
      ...{ company: "google", model: "gemini-helium", limitCents: 500 },
      key: KEYS.google as string,
    };
    await setAi(pool, () => "local-only-master-key-that-is-long-enough", setting, "person:none");
    const now = await aiInUse(pool);
    const given = { message, setting: now?.id ?? "", prompt: 1, held: 1n };
    const started = await startReading(pool, given, "person:none");
    assert(typeof started === "object", "the reading did not start");
    const words = "2 bags rice, 50 kg";
    const line = { words, product: "rice, 50 kg", quantity: "2", unit: "bags", unsure: false };
    await finishReading(pool, started.id, {
      cost: 1n,
      answer: { lines: [line], more: false, ...(text && { text }) },
    });
  } finally {
    await pool.end();
  }
}
const main = () => page.locator("main").innerText();
/** Only what is in sight counts: a closed pop-up holds words too. */
async function see(words: string) {
  const found = page.waitForFunction(
    (wanted) => {
      const shown = document.querySelector("main")?.textContent ?? "";
      return shown.replace(/\s+/g, " ").includes(wanted);
    },
    words.replace(/\s+/g, " "),
  );
  await found.catch(async () => {
    const button = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 300));
    throw new Error(
      `never saw "${words}" on ${page.url()}. Focus: ${button}. There was: ${await main()}`,
    );
  });
  await fits();
}
/** Nothing may stick out sideways, also when a person doubles the size of the text. */
async function fits() {
  for (const size of ["", "200%"]) {
    const wide = await page.evaluate((s) => {
      document.documentElement.style.fontSize = s;
      // The screen scrolls inside its frame, so what is too wide there does not widen the page.
      const boxes = document.querySelectorAll(
        "html, .middle, main, dialog[open], #copilot, .talk, .offers",
      );
      const scrollWidth = Math.max(...[...boxes].map((box) => box.scrollWidth));
      document.documentElement.style.fontSize = "";
      return scrollWidth;
    }, size);
    const spills = await page.evaluate((s) => {
      document.documentElement.style.fontSize = s;
      const all = [...document.querySelectorAll<HTMLElement>("button, a.button")];
      const bad = all.filter((b) => b.checkVisibility() && b.scrollWidth > b.clientWidth + 1);
      document.documentElement.style.fontSize = "";
      return bad.map((b) => b.textContent || b.ariaLabel);
    }, size);
    assert.deepEqual(spills, [], `${page.url()}: words spill out of a button at ${size || "100%"}`);
    assert(
      wide <= (page.viewportSize()?.width ?? 0),
      `${page.url()} is ${wide} px wide with text at ${size || "100%"}`,
    );
  }
}
const panel = () => page.locator("#copilot");
/** Asks the co-pilot by keyboard, and waits for words in its newest answer. */
async function askFor(question: string, words: string) {
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
  await page.keyboard.type(question);
  await page.keyboard.press("Enter");
  const newest = page.locator(".turn").last();
  await newest
    .locator(".told", { hasText: words })
    .waitFor()
    .catch(async () => {
      throw new Error(
        `asked "${question}", and never saw "${words}": ${await panel().innerText()}`,
      );
    });
}
/** As tall as what is on it, for the guide. */
async function picture(name: string) {
  if (!process.env.PICTURES) return;
  const before = page.viewportSize() ?? { width: 360, height: 740 };
  const more = await page.evaluate(() => {
    const boxes = document.querySelectorAll(".middle, main");
    return Math.max(0, ...[...boxes].map((box) => box.scrollHeight - box.clientHeight));
  });
  await page.setViewportSize({ width: before.width, height: before.height + more });
  // The harmful text is shown as plain words, as it should be, but in a picture it looks like a fault.
  await page.evaluate(() => {
    const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (all.nextNode()) {
      const node = all.currentNode as Text;
      const { data } = node;
      if (!/<img [^>]*>/.test(data)) continue;
      node.data = data.replace(/\s*<img [^>]*>/, "");
      setTimeout(() => (node.data = data), 1500);
    }
  });
  await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` });
  await page.waitForTimeout(1500);
  await page.setViewportSize(before);
}
/** Something from outside. Nobody loads the page again: it must show it by itself. */
async function until(words: string) {
  for (let i = 0; i < 60; i++) {
    if ((await main()).includes(words)) return fits();
    await page.waitForTimeout(250);
  }
  throw new Error(`"${words}" never appeared. The page says: ${await main()}`);
}

/** The ways text could become a script, if a mistake of ours put it on a page as HTML. Says which ran. */
const harm = (on: Page) =>
  on.evaluate(async () => {
    const box = document.createElement("div");
    box.innerHTML = `<img src="/none" onerror="top.name += 'image '">
      <iframe srcdoc="<script>top.name += 'frame '</script>"></iframe>
      <a href="javascript:void(top.name += 'link ')">x</a>`;
    window.name = "";
    document.body.append(box);
    box.querySelector("a")?.click();
    await new Promise((done) => setTimeout(done, 1000));
    return window.name.split(" ").filter(Boolean).sort();
  });

try {
  // The first screen, and what it costs on a phone.
  const sizes: Promise<number>[] = [];
  page.on("response", (r) => {
    if (r.request().resourceType() !== "script") return;
    sizes.push(
      r
        .request()
        .sizes()
        .then((size) => size.responseBodySize),
    );
  });
  await page.goto(`${site}/setup`, { waitUntil: "networkidle" });
  // All of them: a total taken before the last size is known looks better than it is.
  const scripts = (await Promise.all([...sizes])).reduce((sum, size) => sum + size, 0);
  assert(scripts > 0 && scripts <= LARGEST_SCRIPTS, `${scripts} bytes of scripts`);
  console.info(`scripts on the first screen: ${Math.round(scripts / 1024)} KB`);
  await fits();
  // As the installer opens it: no code to type, and none left in the address.
  await page.goto("about:blank");
  await page.goto(`${site}/setup#code=local-only-setup-code`);
  await page.locator("input[type=hidden][name=code]").waitFor({ state: "attached" });
  assert.equal(await page.getByLabel("Setup code").count(), 0);
  assert.equal(page.url(), `${site}/setup`);
  await picture("setup");
  await type("Your name", "Ada Obi");
  await type("Email", "ada@example.com");
  await type("Password", PASSWORD);
  await page.keyboard.press("Enter");
  // What works, and what to keep safe, before any work is asked for.
  await see("It works, Ada");
  await see("Only you, on this computer");
  await see("Save this one file");
  await fits();
  await picture("welcome");
  await press("Look around first");
  // The guide says what to do next, and ticks each step when it has really happened.
  const guide = async (done: number, next: string) => {
    await see(`Getting started: ${done} of 4 done`);
    assert.match(await page.locator("li[aria-current=step]").innerText(), new RegExp(next));
    assert.equal(await page.locator("ol .done").count(), done);
  };
  await guide(0, "Connect where your money comes in[^]*You can still use a bank statement");
  await picture("starting");

  // A made-up shop app, connected without code.
  await go("Connections");
  await page.getByRole("link", { name: "Other tools" }).click();
  await see("Any app that can send payment messages"); // words that the first screen doesn't have
  await press("Any other tool");
  await type("What do you call this tool?", "Shop app");
  await page.keyboard.press("Enter");
  await see("Your private address");
  await press("Make the address");
  await see("/in/");
  const address = (await page.locator("output").innerText()).trim();
  const tool = page.url();
  const send = async (body: object) => {
    const answer = await fetch(address, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(answer.status, 200);
  };
  const HARMFUL = `Musa <img src=x onerror="window.harmed=1">`;
  await send({
    id: "SH-1",
    amount: 5000.5,
    paidAt: "2026-12-01T10:00:00+01:00",
    customer: HARMFUL,
    sessionId: SESSION,
  });
  await until("Choose what each part means");
  await press("Show me what we read");
  await see("₦5,000.50");
  await tabTo("only a test");
  await page.keyboard.press("ArrowDown");
  assert((await focused()).includes("It is real money"));
  await sure("Yes, save this", "Save it");
  await see("Change what each part means");
  // The same amount and day as a line on the statement, but no shared number.
  await send({
    id: "SH-2",
    amount: 2000,
    paidAt: "2026-12-02T15:30:00+01:00",
    customer: "Ada",
    sessionId: "",
  });

  // A made-up statement about the same money.
  await go("Connections");
  await see("Bank account");
  await press("Bank account");
  await type("What do you call this account?", "Main account");
  await page.keyboard.press("Enter");
  await see("Send a statement");
  const chooser = page.waitForEvent("filechooser");
  await press("Statement file");
  await (await chooser).setFiles({
    name: "made-up.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `Date,Narration,Debit,Credit,Balance
01/12/2026,"NIP ${SESSION} MUSA",,"5,000.50","5,000.50"
02/12/2026,TRF FROM ADA,,"2,000.00","7,000.50"
`,
    ),
  });
  await press("Open this file");
  await see("What the columns mean");
  await press("Show me what we read");
  await see("Adds up on every line");
  await sure("Count this file");
  await see("Send a statement");
  await until("Counted: 2 lines");

  await go("Home");
  await guide(2, "Add your first order");

  // One payment for the money both know. The other waits for an answer, and is not counted twice.
  await go("Payments");
  await see("1 payment needs your answer");
  const cards = () => page.locator("main .rows > li").allInnerTexts();
  let list = await cards();
  assert.equal(list.length, 2);
  assert.match(list[1] ?? "", /seen in 2 places[\s\S]*5,000\.50[\s\S]*Confirmed/);
  assert.match(list[0] ?? "", /seen in 1 place[\s\S]*2,000\.00[\s\S]*Not proven/);

  await press("1 payment needs your answer");
  await see("Is this new money?");
  await picture("attention");
  await press("TRF FROM ADA");
  await see("We have not counted it yet, because");
  await sure("This is the same money", "Yes, it is the same");
  await see("Where we saw it: 2 places");
  assert.match(await main(), /Confirmed[\s\S]*Ada Obi added it/);

  // Undo, set aside, bring back, and count it as other money.
  await sure("This is a different payment", "Separate it");
  await see("someone separated it from another payment");
  await sure("Set it aside");
  await see("You set this aside");
  await sure("Bring it back");
  await see("Is this new money?");
  await sure("Yes, count it as new", "Count it");
  await see("Where we saw it");
  await go("Payments");
  await page.waitForFunction(() => document.querySelectorAll("main .rows > li").length === 3);
  list = await cards();
  assert.equal(list.length, 3);

  // A payment company, from its key to a signed payment. The key is made up, and is never shown again.
  await go("Connections");
  await press("Moniepoint POS");
  await press("Continue");
  await see("At Moniepoint POS");
  await press("Make the address");
  await see("/in/");
  const signedAddress = (await page.locator("output").innerText()).trim();
  await type("Webhook secret", "made-up-webhook-secret");
  await page.keyboard.press("Enter");
  await see("One is saved");
  const [sale] = moniepoint.messages;
  assert(sale && moniepoint.sign);
  const deliver = (headers: Record<string, string>) =>
    fetch(signedAddress, { method: "POST", headers, body: sale.body });
  assert.equal((await deliver({})).status, 401);
  await go("Payments");
  await see("Payments or orders may be missing");
  await see("the saved key does not match");
  await picture("warning");
  await press("Moniepoint POS");
  await see("At Moniepoint POS");
  assert.equal(
    (await deliver(moniepoint.sign(sale.body, moniepoint.secrets, Date.now()))).status,
    200,
  );
  await until("The newest payment is ₦5,000.50, on 4 August 2026, 09:49");
  assert(!(await page.content()).includes("made-up-webhook"));
  await go("Payments");
  await see("₦5,000.50");

  // Online payments, and a lump sum split into them. The provider's answers are made up.
  await go("Connections");
  await press("Paystack");
  await press("Continue");
  await see("At Paystack");
  await type("Webhook signing secret", "sk_wrong-kind-of-key");
  await page.keyboard.press("Enter");
  await see("This is a different key, so it was not saved");
  await type("Webhook signing secret", "whsec_made-up-webhook");
  await page.keyboard.press("Enter");
  await see("One is saved");
  await see("This is off.");
  const pool = openPool(DATABASE);
  await lookUp(
    {
      pool,
      connectors: CONNECTORS,
      secrets: async () => paystack.secrets,
      client: () => async (operation) => ({
        status: 200,
        body: Buffer.from(paystack.answers?.[operation] ?? ""),
      }),
    },
    page.url().split("/").at(-1) ?? "",
  );
  await pool.end();
  await until("2 December 2026");
  await press("2 December 2026");
  await see("How it adds up");
  assert.match(
    await main(),
    /1 payment\s+₦10,000\.50\s+Less fees\s+-₦250\.01\s+Less money sent back\s+-₦3,000\.50\s+Paid to your bank\s+₦6,749\.99/,
  );
  await fits();
  await picture("lump");
  await go("Payments");
  await see("₦10,000.50");

  // An order typed by hand, changed and cancelled.
  await go("Orders");
  await see("No orders yet");
  await newOrder("Type an order");
  await see("New order");
  await type("Customer", "Ada Obi");
  await type("What", "Rice, 50 kg");
  await type("How many", "two");
  await type("Price for one", "85,000");
  await see("Check the numbers");
  await press("Save this order");
  await see("Line 1: the quantity must be a number");
  await type("How many", "2"); // the box is reached with its text selected, so this replaces it
  await see("₦170,000.00");
  await picture("order-form");
  await press("Save this order");
  await see("Order 1: Ada Obi");
  await press("Change it");
  await see("Change order 1");
  await press("Add another line");
  await page.keyboard.type("Discount"); // adding a line puts the cursor in it
  await type("Price for one", "-5,000");
  await see("₦165,000.00");
  await sure("Save the change", "Save it");
  await see("changed the total from ₦170,000.00 to ₦165,000.00");
  await sure("Cancel this order");
  await see("This order is cancelled");
  await picture("order");
  await sure("Open it again");
  await see("opened it again");

  // The money that came is matched to an order, taken off it, and matched again by its number.
  await go("Orders");
  await newOrder("Type an order");
  await type("Customer", "Musa Bello");
  await type("What", "Beans");
  await type("Price for one", "5,000.50");
  await press("Save this order");
  await see("Not paid");
  await see("The amount is exactly right");
  await picture("match");
  await sure("Match them", "Yes, match them");
  await see("Matched by Ada Obi");
  assert.match(await main(), /Order 2: Musa Bello\s+Paid\s/);
  await picture("paid");
  await sure("Undo this match", "Undo it");
  await see("1 undone match");
  await see("Not paid");
  await press("Musa <img");
  await see("₦5,000.50 of this payment has no order yet");
  await press("Match it by order number");
  await type("Order number", "2");
  await press("Match them");
  await see("Matched by Ada Obi");
  await go("Orders");
  await see("What customers ordered");
  assert.match(await main(), /Musa Bello\s+Order 2[^\n]*\s+₦5,000\.50\s+Paid/);

  // A problem appears on the first screen, leads to where it is settled, and goes once it is.
  await go("Home");
  // One of the refunds that was looked up is still on its way.
  await press("A payment may be going back");
  await press("Check this payment");
  await see("This money may be going back");
  await sure("I still have this money", "Yes, I still have it");
  await go("Home");
  await see("Nothing needs you now");
  await go("Orders");
  await press("Musa Bello");
  await press("Change it");
  await see("Change order");
  await type("Price for one", "4,000.50");
  await sure("Save the change", "Save it");
  await see("₦1,000.00 more was paid than ordered");
  await go("Home");
  await press("A customer paid too much");
  await see("Keep what the order needs.");
  await fits();
  await picture("over");
  await press("Open order 2");
  await sure("Undo this match", "Undo it");
  await see("Not paid");
  await go("Home");
  await see("Nothing needs you now");
  await go("Payments");
  await press("Musa <img");
  await sure("This is not for an order", "Yes, it is not");
  await see("is not for an order.");
  await see("This is for an order");
  await go("Payments");

  // A customer's message waits on the first screen until it is an order.
  await go("Orders");
  await newOrder("Paste a message");
  await type("What the customer wrote", "Abeg 2 bags rice <img src=x onerror=alert(1)>");
  await press("Save this message");
  await see("Make an order from this message");
  await go("Home");
  await press("Messages that may be orders");
  await see("say that it is not an order");
  await press("Open this message");
  // AI is off until the owner turns it on, and then there is nothing about it here.
  assert.doesNotMatch(await main(), /\bAI\b/);
  await see("Send your price list, and we will fill in the products for you.");
  await type("Customer", "Chidi Eze");
  await type("What", "Rice, 50 kg");
  await type("How many", "2");
  await type("Price for one", "80,000");
  await picture("message");
  await page.setViewportSize({ width: 1200, height: 800 });
  await picture("message-wide");
  await page.setViewportSize({ width: 360, height: 740 });
  await press("Save this order");
  await see("Order 3: Chidi Eze");
  await see("Abeg 2 bags rice <img");
  await go("Home");
  await see("Nothing needs you now");

  // A price list is checked before it is used, replaced, and brought back.
  const sendList = async (list: string | Buffer) => {
    const chooser = page.waitForEvent("filechooser");
    await press("List file");
    const name = typeof list === "string" ? "made-up.csv" : "made-up.xlsx";
    const mimeType = "application/octet-stream";
    await (await chooser).setFiles({ name, mimeType, buffer: Buffer.from(list) });
    await press("Open this file");
    await see("Is this right?");
  };
  await go("Lists");
  await press("Products and prices");
  const columns = ["Item", "Unit", "Price"].map((title) => ({ title, width: 12 }));
  await sendList(
    workbook("Stock", columns, [
      ["Rice, 50 kg", "bag", { minor: 8_500_000n }],
      ["Beans", "bag", { minor: 6_000_000n }],
    ]),
  );
  await sure("Use this list");
  await see("In use");
  await sendList('Item,Unit,Price\n"Rice, 50 kg",bag,"90,000"\n');
  await see("₦85,000.00 → ₦90,000.00");
  await see("1 line on your list now would go");
  await picture("list-check");
  await tabTo("I have read the warnings");
  await page.keyboard.press("Space");
  await sure("Use this list");
  await see("1 product");
  await sure("Undo this file");
  await see("2 products");
  await see("Undone by Ada Obi");

  // The order is checked against the list that is in use again.
  await go("Orders");
  await press("Chidi Eze");
  await see("₦80,000.00 is less than your price of ₦85,000.00");
  await see("for one bag");
  await picture("checked");
  await see("Not approved yet");
  await tabTo("I have read the line marked with ?");
  await page.keyboard.press("Space");
  await sure("Approve this order", "Approve it");
  await see("Approved by Ada Obi");
  await picture("approved");
  await press("Change it");
  await see("Change order");
  await type("Price for one", "85,000");
  await sure("Save the change", "Save it");
  await see("Changed after it was approved. Approve it again");
  await see("changed the total from ₦160,000.00 to ₦170,000.00");
  assert.doesNotMatch(await main(), /\? ₦80,000/);
  await picture("changed");
  await sure("Approve this order", "Approve it");
  await see("Approved by Ada Obi");

  // It goes out in one file, once, and the file can be fetched again.
  await go("Orders");
  await press("Orders in Excel");
  await sure("Make a file with 1 order", "Make it");
  await see("No approved order is waiting");
  await see("1 order, made by Ada Obi");
  await picture("files");
  for (let i = 0; i < 2; i++) {
    const coming = page.waitForEvent("download");
    await press("Download file 1");
    const file = await coming;
    assert.equal(file.suggestedFilename(), "orders-1.xlsx");
    const [, row] = readWorkbook(readFileSync(await file.path()));
    assert.deepEqual(row?.slice(0, 8), [
      ...["3", "New", "Chidi Eze", "1", "Rice, 50 kg", "2", "85000", "170000"],
    ]);
  }
  await go("Orders");
  await press("Chidi Eze");
  await see("In Excel file 1");

  // With a price list, a message is filled in without AI, and a customer on the list is known.
  await newOrder("Paste a message");
  await type("What the customer wrote", "Good evening, abeg send 3 bags of rice, 50 kg");
  await press("Save this message");
  await see("Check what we filled in");
  assert.equal(await page.getByLabel("How many").first().inputValue(), "3");
  assert.equal(await page.getByLabel("Price for one").first().inputValue(), "₦85,000.00");
  assert.doesNotMatch(await main(), /\bAI\b/);
  await fits();
  await picture("filled-in");
  await sure("This is not an order", "It is not an order");
  await see("Someone said this is not an order");

  // Shared from another app on the phone: kept by the share menu, and refused from another website.
  const share = (from: string) =>
    page.request.post(`${site}/orders/shared`, {
      ...{ headers: { "sec-fetch-site": from }, maxRedirects: 0 },
      multipart: { text: "2 bags rice, 50 kg, from the share menu", url: "" },
    });
  const shared = (await share("none")).headers().location ?? "";
  assert.match(shared, /^\/orders\/messages\/[0-9a-f-]{36}$/);
  assert.equal((await share("cross-site")).headers().location, "/not-allowed");
  const file = { name: "order.pdf", mimeType: "application/pdf", buffer: pdf([[]]) };
  const sharedFile = await page.request.post(`${site}/orders/shared`, {
    ...{ headers: { "sec-fetch-site": "none" }, maxRedirects: 0, multipart: { file } },
  });
  await page.goto(site + sharedFile.headers().location);
  await see("The pages are pictures, so we can't read the words.");
  await sure("This is not an order", "It is not an order");
  await see("Someone said this is not an order");
  await page.goto(site + shared);
  await see("from the share menu");
  await sure("This is not an order", "It is not an order");
  await see("Someone said this is not an order");

  // A PDF gives its words here, without AI. A photo stays beside the order, and is typed.
  const sendFile = async (name: string, mimeType: string, buffer: Buffer) => {
    await go("Orders");
    await newOrder("Send a PDF or a photo");
    const chooser = page.waitForEvent("filechooser");
    await press("What the customer sent");
    await (await chooser).setFiles({ name, mimeType, buffer });
    await press("Open this file");
  };
  await sendFile("trick.pdf", "application/pdf", Buffer.from("<script>alert(1)</script>"));
  await see("Send a PDF, or a photo in JPEG, PNG or WebP.");
  await fits();
  // The browser notes a refused file as an error of its own. Any other is still a fault.
  const refused = wrong.findIndex((one) => /422 .*\/orders\/messages$/.test(one));
  assert(refused >= 0);
  wrong.splice(refused, 1);
  await sendFile("order.pdf", "application/pdf", pdf([[[50, 700, "4 bags rice, 50 kg"]]]));
  await see("Check what we filled in");
  assert.equal(await page.getByLabel("How many").first().inputValue(), "4");
  await see("Open the PDF");
  await fits();
  await picture("pdf");
  const opened = page.waitForEvent("popup");
  await press("Open the PDF");
  await (await opened).close();
  await sure("This is not an order", "It is not an order");
  await see("Someone said this is not an order");
  const paper = await browser.newPage({ viewport: { width: 2400, height: 1200 } });
  await paper.setContent(
    `<body style="margin:0;padding:160px;font:120px cursive;background:#efe9d6;color:#223">2 bags rice, 50 kg<br>1 ctn indomie<br>Thank you</body>`,
  );
  const photo = await paper.screenshot({ type: "png" });
  await paper.close();
  await sendFile("list.png", "image/png", photo);
  await see("We can't read a picture without AI.");
  // It was drawn again, smaller, before it was sent, and it shows.
  const drawn = page.locator(".photo img");
  await drawn.evaluate((img: HTMLImageElement) => img.decode());
  assert.equal(await drawn.evaluate((img: HTMLImageElement) => img.naturalWidth), 2000);
  await fits();
  await picture("photo");
  const photoAt = page.url();

  // The settings: a switch by keyboard, and what the copy says of itself.
  await go("Settings");
  await sure("Off", "Turn it on");
  await page.getByRole("switch", { name: "Match payments for me", checked: true }).waitFor();
  await fits();
  await picture("settings");
  await press("Alerts");
  await see("For the whole business");
  await fits();
  await go("People");
  await press("Manage");
  await see("New password link");
  await fits();
  await go("Backups");
  await see("No backups are made here");
  await fits();
  await go("System");
  await see("All messages are read");
  await see("We have not checked for a newer one");
  await fits();
  await picture("system");

  // The AI page. Nothing is sent from here: the answer below was written by hand and saved.
  await go("AI");
  await see("No AI in use");
  assert.equal(await page.getByRole("textbox").count(), 0, "a company was picked for the owner");
  await press("OpenAI, 3 models");
  await see("Turn on GPT");
  await see("go to OpenAI, a company in the United States");
  await press("Google, 3 models");
  await see("Turn on Gemini");
  await fits();
  await picture("ai");
  // Another company's key is refused here, and is sent to nobody.
  await type("Your Google key", KEYS.openai as string);
  await type("Most to spend", "5");
  await tabTo("I agree that messages");
  await page.keyboard.press("Space");
  await sure("Turn on AI");
  await see("This is not the right kind of Google key");
  await go("Orders");
  await newOrder("Paste a message");
  await type("What the customer wrote", "Good morning. 2 bags rice, 50 kg\n1 carton indomie");
  await press("Save this message");
  await see("Make an order from this message");
  await savedReading(page.url().split("/").at(-1) ?? "");
  await see("Check what the AI read");
  await see("Not used: “1 carton indomie”");
  assert.equal(await page.getByLabel("Price for one").first().inputValue(), "₦85,000.00");
  assert.equal(await page.locator("input[name=customer]").inputValue(), "");
  await picture("ai-draft");
  await type("Customer", "Ngozi Ali");
  await press("Save this order");
  await see("Order 4: Ngozi Ali");
  await see("₦170,000.00");
  // The same for the photo, where the words are the model's too.
  await page.goto(photoAt);
  await see("Fill it in with AI");
  await press("Fill it in with AI");
  await see("Send this file to the AI?");
  await see("We can't hide");
  await fits();
  await picture("photo-ask");
  await press("Go back");
  await savedReading(
    photoAt.split("/").at(-1) ?? "",
    "2 bags rice, 50 kg\n1 ctn indomie\nThank you",
  );
  await see("The words the AI saw");
  await see("AI can misread a picture");
  await see("Not used: “1 ctn indomie”");
  await fits();
  await picture("photo-read");
  await sure("This is not an order", "It is not an order");
  await go("AI");
  await see("Gemini Helium");
  await see("On, since");
  await sure("Turn off AI and delete the key");
  await see("Off");
  await go("Lists");
  await press("Products and prices");
  await see("What you sell and the price");
  await picture("list");

  // The co-pilot: on a phone it covers the screen, and a link in it leads to the screen behind.
  await go("Orders");
  await press("Ask AI");
  await askFor("order 4", "1 order matches");
  await fits();
  await picture("copilot");
  await askFor("did Musa pay?", "onerror="); // as words, as everywhere else
  await askFor("sing me a song", "I can't answer that");
  await page.keyboard.press("Escape");
  assert(await panel().isHidden());
  assert.equal(await page.evaluate(() => document.activeElement?.id), "ask");
  await page.keyboard.press("Control+k");
  await askFor("order 4", "1 order matches");
  await page.locator(".turn").last().locator(".told li a").press("Enter");
  await see("Order 4: Ngozi Ali");
  assert(await panel().isHidden());

  // On a wide screen it stands beside the screens, follows no matter where, and can be moved by keys.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("Control+k");
  await askFor("Is this order paid?", "is still owed. Don't treat it as paid.");
  const where = async () => {
    // It slides in, so its place is only known once it stands still.
    await panel().evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
    return (await panel().boundingBox()) ?? assert.fail("the panel is not there");
  };
  const beside = await page.locator(".app").boundingBox();
  assert(beside && beside.x + beside.width <= (await where()).x, "the panel lies over the screen");
  await page.getByRole("button", { name: "Dock at the left" }).press("Enter");
  assert.equal((await where()).x, 0);
  await page.getByRole("button", { name: "Undock" }).press("Enter");
  const floats = await where();
  await page.getByRole("button", { name: "Move it" }).press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  assert((await where()).x < floats.x, "the keys did not move it");
  await page.mouse.move(floats.x, 5);
  await page.getByRole("link", { name: "Payments", exact: true }).first().press("Enter");
  await see("All the money that came in");
  assert.equal(await page.locator(".turn").count(), 5, "it forgot on the way to another screen");
  // Loaded again, it is as it was: open, in its place, with what was said and what was half typed.
  await page.getByLabel("Your question").fill("half a quest");
  const [stood, talk] = [await where(), await page.locator(".told").allInnerTexts()];
  await page.reload();
  await page.locator(".turn").nth(4).waitFor();
  assert.deepEqual(await where(), stood, "it did not stay where it was");
  assert.deepEqual(await page.locator(".told").allInnerTexts(), talk, "it forgot what was said");
  assert.equal(await page.getByLabel("Your question").inputValue(), "half a quest");
  assert.match(await panel().innerText(), /Answered at \d\d:\d\d\. Ask again/);
  await page.getByLabel("Your question").fill("");
  // Whoever signs in next must not read what was asked before.
  await page.getByLabel("Your question").focus();
  await askFor("order 4", "1 order matches");
  await page.getByRole("button", { name: "Sign out" }).first().press("Enter");
  await answered("Sign out");
  await page.waitForURL(`${site}/sign-in`);
  assert(await panel().isHidden());
  await page.getByLabel("Email").fill("ada@example.com");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await page.waitForURL(`${site}/`);
  assert.equal(await page.locator(".turn").count(), 0, "another person can read the questions");
  await page.reload();
  assert.equal(await page.locator(".turn").count(), 0, "the questions came back after signing out");
  assert.equal(await page.evaluate(() => sessionStorage.getItem("copilot-talk")), null);
  await page.keyboard.press("Control+k");
  await page.getByLabel("Your question").focus();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 360, height: 740 });
  await go("Payments");

  // Text from outside stayed text, and a script that was slipped in could not run.
  await press("Musa <img");
  await see("onerror=");
  assert.equal(wrong.length, 0);
  assert.deepEqual(await harm(page), [], "a script from outside ran");
  assert(wrong.some((w) => w.includes("Content Security Policy")));

  await page.goto(tool);
  await fits();

  // A made-up order form, connected without code. What it sends is an order to approve, never money.
  await go("Connections");
  await page
    .locator("main")
    .getByRole("link", { name: /^Orders/ })
    .press("Enter");
  await press("Any shop or form");
  await type("What do you call this shop or form?", "Order form");
  await page.keyboard.press("Enter");
  await see("Your private address");
  await press("Make the address");
  await see("/in/");
  const formAddress = (await page.locator("output").innerText()).trim();
  const order = (id: string) =>
    fetch(formAddress, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...{ id, customer: HARMFUL, items: [{ name: "Cement", quantity: 3, price: 9500 }] },
        total: 28500,
      }),
    });
  assert.equal((await order("OF-1")).status, 200);
  await until("Choose what each part means");
  await fits();
  await press("Show me what we read");
  await see("3 × Cement at ₦9,500.00");
  await tabTo("only a test");
  await page.keyboard.press("Space");
  await sure("Yes, save this", "Save it");
  await see("Change what each part means");
  assert.equal((await order("OF-2")).status, 200);
  await go("Home");
  await until("New orders to approve");
  await press("New orders to approve");
  await until("Order form, order OF-2");
  assert(!(await main()).includes("OF-1"), "the try-out became an order");
  await fits();

  // A customer asks to be removed. The name is never in an address, and the total stays.
  await go("Settings");
  await press("Customer data");
  await see("asks to be removed");
  await type("Name", "Ngozi Ali");
  await page.keyboard.press("Enter");
  await see("Is this the right person?");
  await fits();
  const [copy] = await Promise.all([page.waitForEvent("download"), press("Download a copy")]);
  assert.match(copy.suggestedFilename(), /^customer\.(xlsx|zip)$/);
  await sure("Remove this customer", "Remove for good");
  await see("This customer is removed");
  await see("Where their name may still be");
  await fits();
  assert.equal(page.url(), `${site}/settings/customers`);
  await go("Orders");
  await see("Removed customer");
  assert(!(await main()).includes("Ngozi Ali"), "the name is still there");

  // The second step. The spare codes stay until they are kept, and this browser stays signed in.
  await go("Settings");
  await press("Sign-in");
  await see("How you sign in");
  await press("Turn it on");
  await type("Your password", PASSWORD);
  await page.keyboard.press("Enter");
  await see("Scan this with an app");
  await press("I can’t scan it");
  const secret = (await page.locator("dialog[open] output").innerText()).replace(/\s/g, "");
  await type("The code you see now", phoneCode(secret));
  await page.keyboard.press("Enter");
  await see("It is on. If you lose your phone");
  const [spare = "", ...others] = (await page.locator("dialog[open] output").innerText())
    .trim()
    .split(/\s+/);
  assert.equal(others.length, 9);
  await fits();
  await press("I saved them");
  await see("10 spare codes are left");
  await press("More");
  await sure("Sign out");
  await page.waitForURL(`${site}/sign-in`);
  await page.getByLabel("Email").fill("ada@example.com");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.keyboard.press("Enter");
  await page.waitForURL(`${site}/sign-in/code`);
  await page.goto(`${site}/orders`);
  await page.waitForURL(`${site}/sign-in`); // The password alone opens nothing.
  await page.goto(`${site}/sign-in/code`);
  await page.getByLabel("Code from your phone").fill(spare);
  await page.keyboard.press("Enter");
  await page.waitForURL(`${site}/`);

  // Without the policy each of them runs, so the check above can fail.
  const open = await (await browser.newContext({ bypassCSP: true })).newPage();
  await open.goto(`${site}/sign-in`);
  assert.deepEqual(await harm(open), ["frame", "image", "link"]);
  console.info("the first day works by keyboard, on a small screen");
} catch (error) {
  console.error(`at ${page.url()}\n${await main().catch(() => "")}\n${wrong.join("\n")}`);
  throw error;
} finally {
  await browser.close();
}
