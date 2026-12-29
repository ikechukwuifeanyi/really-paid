/**
 * A copy on a real address, with something else doing HTTPS in front of it. Run by scripts/smoke-https.
 * "own": the front is this small stand-in, as when an owner has something of their own.
 * "caddy": the front is the one in the template. The names are made up, and so are the certificates.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { request as plain } from "node:http";
import { createServer, request } from "node:https";
import { chromium } from "playwright-core";
import moniepoint from "../connectors/moniepoint/samples.ts";

const [kind, folder = "", address = "", inside = "", code = ""] = process.argv.slice(2);
const own = kind === "own";
const site = new URL(address);
/** The stand-in's own certificate, or the authority that Caddy made for names that are not public. */
const cert = readFileSync(`${folder}/cert.pem`);

/** All that a front must do: keep the name, name the caller itself, and pass everything on. */
const key = own ? { key: readFileSync(`${folder}/key.pem`) } : {};
const front = createServer({ cert, ...key }, (from, to) => {
  const headers = { ...from.headers, "x-real-ip": String(from.headers["made-up-caller"] ?? "") };
  const { method, url: path } = from;
  const on = plain(
    { host: "127.0.0.1", port: inside, method, path, headers, agent: false },
    (answer) => {
      to.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
      answer.pipe(to);
    },
  );
  on.on("error", () => to.destroy());
  // A browser that leaves ends its line to us too, as with any real front.
  to.on("close", () => on.destroy());
  from.pipe(on);
});
if (own) await new Promise<void>((done) => front.listen(Number(site.port), "127.0.0.1", done));

/** As a payment company would: over HTTPS, to the name, with the certificate checked. */
const post = (to: string, headers: Record<string, string>, body: string) =>
  new Promise<number>((done, fail) => {
    const lookup = (_host: string, _options: object, found: (...given: unknown[]) => void) =>
      found(null, [{ address: "127.0.0.1", family: 4 }]);
    const call = request(to, { method: "POST", headers, ca: cert, lookup: lookup as never });
    call.on("response", (answer) => {
      answer.resume();
      done(answer.statusCode ?? 0);
    });
    call.on("error", fail);
    call.end(body);
  });

const browser = await chromium.launch({
  channel: "chrome",
  args: [`--host-resolver-rules=MAP ${site.hostname} 127.0.0.1`],
});
const caller = async (ip: string) => {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true, // the certificate is made up
    extraHTTPHeaders: { "made-up-caller": ip },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  return page;
};

/** What the front in the template has to do besides passing things on. */
async function throughCaddy(page: Awaited<ReturnType<typeof caller>>) {
  const answer = await page.goto(`${address}/connections`);
  assert.match(answer?.headers()["strict-transport-security"] ?? "", /max-age=\d{7}/);
  const moved = await new Promise<{ status: number | undefined; to: string | undefined }>(
    (done, fail) =>
      plain(
        { host: "127.0.0.1", port: inside, path: "/payments", headers: { host: site.hostname } },
        ({ statusCode, headers }) => done({ status: statusCode, to: headers.location }),
      )
        .on("error", fail)
        .end(),
  );
  assert.equal(moved.status, 308);
  assert.match(moved.to ?? "", /^https:\/\/paid\.example\.internal.*\/payments$/);

  // A file of the largest size gets through, and one that is larger is refused by us, in words.
  await page.getByRole("button", { name: "Bank account" }).click();
  await page
    .locator("dialog[open]")
    .getByLabel("What do you call this account?")
    .fill("Main account");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Send a statement" }).waitFor();
  const send = (size: number) =>
    page.evaluate(
      async ([to, bytes]) => {
        const body = "x".repeat(bytes);
        const answer = await fetch(`${to}/files`, { method: "POST", body });
        return { status: answer.status, said: await answer.text() };
      },
      [page.url(), size] as [string, number],
    );
  const largest = await send(10 * 1024 * 1024);
  assert(largest.status < 400, `the largest file was refused: ${largest.status} ${largest.said}`);
  const large = await send(10 * 1024 * 1024 + 1);
  assert.equal(large.status, 413);
  assert.match(large.said, /larger than 10 MB/);
}

try {
  const page = await caller("192.0.2.1");
  await page.goto(`${address}/setup#code=${code}`);
  await page.locator("input[type=hidden][name=code]").waitFor({ state: "attached" });
  await page.getByLabel("Your name").fill("Ada Obi");
  await page.getByLabel("Email").fill("ada@example.com");
  await page.getByLabel("Password").fill("made-up words for a test");
  await page.keyboard.press("Enter");
  await page.getByText("You and anyone you invite").waitFor();
  const cookies = await page.context().cookies();
  assert(cookies.length > 0, "nobody is signed in");
  for (const { name, secure, httpOnly, sameSite } of cookies)
    assert.deepEqual(
      { name: name.slice(0, 9), secure, httpOnly, sameSite },
      {
        ...{ name: "__Secure-", secure: true, httpOnly: true, sameSite: "Lax" },
      },
    );

  // A payment company is given the real address, and its message arrives there and is counted.
  await page.goto(`${address}/connections`);
  await page.getByRole("button", { name: "Moniepoint POS" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Make the address" }).click();
  const given = (await page.locator("output").innerText()).trim();
  assert(given.startsWith(`${address}/in/`), `the address for messages is ${given}`);
  await page.getByLabel("Webhook secret").fill("made-up-webhook-secret");
  await page.keyboard.press("Enter");
  await page.getByText("One is saved").waitFor();
  const [sale] = moniepoint.messages;
  assert(sale && moniepoint.sign);
  assert.equal(await post(given, {}, sale.body), 401);
  const signed = moniepoint.sign(sale.body, moniepoint.secrets, Date.now());
  await page.goto(`${address}/payments`);
  assert.equal(await post(given, signed, sale.body), 200);
  // It shows by itself: the line that says so gets through the front too.
  await page.getByText("5,000.50").first().waitFor();
  assert.match(await page.innerText("main"), /5,000\.50/);

  // Somebody who guesses passwords is stopped. Everybody else can still sign in.
  const guess = async (on: Awaited<ReturnType<typeof caller>>, password: string) => {
    await on.goto(`${address}/sign-in`);
    await on.getByLabel("Email").fill("ada@example.com");
    await on.getByLabel("Password").fill(password);
    const answered = on.waitForResponse((r) => r.request().method() === "POST");
    await on.keyboard.press("Enter");
    await answered;
  };
  const bad = await caller("192.0.2.66");
  for (let i = 0; i < 11; i++) {
    // It says that it is somebody else each time. The front must not believe that.
    await bad.context().setExtraHTTPHeaders({
      ...{ "made-up-caller": "192.0.2.66", "x-real-ip": `192.0.2.${100 + i}` },
    });
    await guess(bad, "not the password");
  }
  await bad.getByText(/wait/i).waitFor();
  if (own) {
    // Through Docker on a Mac, everybody has the same address, so only the stand-in can show this.
    const good = await caller("192.0.2.2");
    await guess(good, "made-up words for a test");
    await good.getByRole("link", { name: "Payments" }).first().waitFor();
    console.info(
      "https: behind an owner's own front, a payment came and a guesser was stopped alone",
    );
  } else {
    await throughCaddy(page);
    console.info(
      "https: behind Caddy, a payment came and a guesser's made-up addresses didn't help",
    );
  }
} finally {
  await browser.close();
  front.close();
  front.closeAllConnections();
}
