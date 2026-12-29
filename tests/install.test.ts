import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";

/** The questions an owner answers. Docker, the browser and the name lookup are stand-ins here. */
const ROOT = join(import.meta.dirname, "..");
let home: string;
let bin: string;

const STAND_INS: Record<string, string> = {
  docker: `[ "$1" = info ] && [ -n "$DENIED" ] && { echo "permission denied while trying to connect" >&2; exit 1; }
[ "$1" = info ] && [ -n "$STOPPED" ] && [ ! -e "$HOME/opened" ] && exit 1
[ "$1" = info ] && [ "$2" = --format ] && echo "\${MEMORY:-8000000000}"
[ "$1" = volume ] && exit 1
[ -n "$SLOW" ] && case "$*" in *" up "*) echo $$ >"$HOME/busy"; exec /bin/sleep 15;; *" down "*) echo down >>"$HOME/removed";; esac
[ -n "$BROKEN" ] && case "$*" in *" up "*) echo "made-up trouble" >&2; exit 1;; esac
case "$*" in *"exec -T https find"*) [ -n "$NO_CERTIFICATE" ] || echo found;; *demo/cli*) echo "Email: demo@example.com";; esac
exit 0`,
  uname: `echo "\${SYSTEM:-Darwin}"`,
  df: `echo head; echo "disk 1 1 \${ROOM:-90000000} 1% /"`,
  open: `echo "$*" >>"$HOME/opened"`,
  "xdg-open": `echo "$*" >>"$HOME/opened"`,
  dscacheutil: `[ -z "$LEADS" ] || echo "ip_address: $LEADS"`,
  getent: `[ -z "$LEADS" ] && exit 2; echo "$LEADS name"`,
  curl: `[ -n "$UNCLAIMED" ] && printf 200 || printf 307`,
  sleep: "exit 0",
};

// Written once: macOS inspects every new program before its first run, which takes a second each.
beforeAll(() => {
  bin = mkdtempSync(join(tmpdir(), "rp-install-bin-"));
  for (const [name, body] of Object.entries(STAND_INS))
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
});
afterAll(() => rmSync(bin, { recursive: true }));

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "rp-install-"));
  mkdirSync(join(home, "deploy"));
  cpSync(join(ROOT, "install"), join(home, "install"));
  symlinkSync(join(ROOT, "src"), join(home, "src"));
  for (const file of ["common", "compose.yaml", "start", "demo"])
    symlinkSync(join(ROOT, "deploy", file), join(home, "deploy", file));
});
afterEach(() => rmSync(home, { recursive: true }));

const settings = (env: Record<string, string>) => ({
  ...{ NODE_ENV: "test" as const, HOME: home, TMPDIR: home, PATH: `${bin}:/usr/bin:/bin` },
  // Ports that nothing uses, whatever this computer really has on 80 and 443.
  ...{ CERTIFICATE_SECONDS: "1", HTTP_PORT: "1", HTTPS_PORT: "2", ...env },
});
function install(answers: string[], env: Record<string, string> = {}) {
  const run = spawnSync("bash", [join(home, "install")], {
    env: settings(env),
    input: answers.map((a) => `${a}\n`).join(""),
    encoding: "utf8",
    timeout: 20_000,
  });
  const opened = existsSync(join(home, "opened"))
    ? readFileSync(join(home, "opened"), "utf8").trim().split("\n")
    : [];
  return { ok: run.status === 0, said: run.stdout + run.stderr, opened };
}
const file = (name = ".env") => join(home, "deploy", name);
const value = (name: string, of = ".env") =>
  new RegExp(`^${name}=(.*)$`, "m").exec(readFileSync(file(of), "utf8"))?.[1];

test("a copy on this computer takes one answer, and opens with its code filled in", () => {
  const { ok, said, opened } = install(["2"]);
  expect(ok, said).toBe(true);
  const page = `${value("APP_URL")}/setup#code=${value("SETUP_CODE")}`;
  expect(value("APP_URL")).toBe(`http://localhost:${value("PORT")}`);
  expect(opened).toEqual([page]);
  expect(said).toContain(page);
  expect(said).toContain("Keep a second copy of deploy/.env");
  for (const secret of ["OWNER_PASSWORD", "APP_PASSWORD", "AUTH_SECRET", "MASTER_KEY"])
    expect(said).not.toContain(value(secret));
  // What the start command said holds the code, so no trace of it stays behind.
  expect(readdirSync(home).filter((name) => name.startsWith("tmp"))).toEqual([]);
});

test("Enter alone is the harmless choice: a made-up shop, and no copy", () => {
  const { ok, said, opened } = install([""]);
  expect(ok, said).toBe(true);
  expect(said).toContain("demo@example.com");
  expect([existsSync(file()), existsSync(file(".env.demo"))]).toEqual([false, true]);
  expect(opened).toEqual([value("APP_URL", ".env.demo")]);
  expect(install(["1"]).said).toContain("There is one already");
});

test("a copy on the internet: the name is tidied, looked up and confirmed first", () => {
  const { ok, said, opened } = install(["3", " https://Paid.Example.com/ ", "y", "y"], {
    LEADS: "192.0.2.7",
  });
  expect(ok, said).toBe(true);
  expect(said).toContain("paid.example.com leads to 192.0.2.7");
  expect(value("APP_URL")).toBe("https://paid.example.com");
  expect(opened).toEqual([`https://paid.example.com/setup#code=${value("SETUP_CODE")}`]);
});

test("a wrong answer is asked again, and is never run or saved", () => {
  const odd = ["9", "", "$(touch hit)", "-1", "3"].filter(Boolean);
  const names = ["paid", "192.0.2.7", "a b.com", "$(touch hit).example.com", "paid.example.com"];
  const { ok, said } = install([...odd, ...names, "maybe", "y", "y"], { LEADS: "192.0.2.7" });
  expect(ok, said).toBe(true);
  expect(said.match(/That is not one of them/g)).toHaveLength(3);
  expect(said.match(/A name looks like/g)).toHaveLength(4);
  expect(existsSync(join(home, "hit"))).toBe(false);
});

test.each([
  ["a name that leads elsewhere", ["3", "paid.example.com", "n"], { LEADS: "192.0.2.7" }],
  ["a name that leads nowhere", ["3", "paid.example.com", ""], {}],
  ["second thoughts at the end", ["3", "paid.example.com", "y", "n"], { LEADS: "192.0.2.7" }],
  ["a full disk", ["2"], { ROOM: "1000000" }],
  ["too little memory", [""], { MEMORY: "1000000000" }],
  ["a login that may not use Docker", ["2"], { DENIED: "yes" }],
  ["nobody there to answer", [], {}],
])("%s: it says what to do, and makes nothing", (_, answers, env) => {
  const { ok, said, opened } = install(answers, env);
  expect(ok).toBe(false);
  expect(said).toMatch(/Nothing was changed|run this again|deploy\/start/);
  expect([existsSync(file()), opened.length]).toEqual([false, 0]);
});

test("a Docker that sleeps is opened after asking, and then it goes on", () => {
  const { ok, said, opened } = install(["y", "2"], { STOPPED: "yes" });
  expect(ok, said).toBe(true);
  expect(opened[0]).toBe("-a Docker");
});

test("without Docker it says how to get it on this kind of computer, and waits", () => {
  // Nothing else of the real computer, or its own Docker would be found.
  const few = join(home, "few");
  mkdirSync(few);
  for (const tool of "bash cat cut dirname env grep head mktemp rm sed tail tr awk".split(" ")) {
    const at = [`/bin/${tool}`, `/usr/bin/${tool}`].find(existsSync);
    if (at) symlinkSync(at, join(few, tool));
  }
  symlinkSync(join(bin, "uname"), join(few, "uname"));
  for (const [system, words] of [
    ["Darwin", "choose Mac"],
    ["Linux", "steps for your Linux"],
  ] as const) {
    const run = spawnSync("/bin/bash", [join(home, "install")], {
      env: { NODE_ENV: "test", HOME: home, TMPDIR: home, PATH: few, SYSTEM: system },
      ...{ input: "\n", encoding: "utf8", timeout: 20_000 },
    });
    expect(run.status).toBe(1);
    expect(run.stdout.match(/Docker is missing/g), run.stdout + run.stderr).toHaveLength(2);
    expect(run.stdout).toContain(words);
  }
});

test("a start that fails shows why, and the next try goes on from there with the same code", () => {
  const first = install(["2"], { BROKEN: "yes" });
  expect(first.ok).toBe(false);
  expect(first.said).toContain("made-up trouble");
  expect(first.said).toContain("run this again");
  const code = value("SETUP_CODE") ?? "none";
  expect(first.said).not.toContain(code);
  // Nobody is its owner yet, so the code is shown again.
  const second = install([""], { UNCLAIMED: "yes" });
  expect(second.ok, second.said).toBe(true);
  expect(second.said).toContain(`/setup#code=${code}`);
});

test("a copy in use is started again as it is, and its code stays hidden", () => {
  install(["2"]);
  const before = readFileSync(file(), "utf8");
  const again = install([""]);
  expect(again.ok, again.said).toBe(true);
  expect(readFileSync(file(), "utf8")).toBe(before);
  expect(again.said).not.toContain(value("SETUP_CODE"));
  expect(again.opened.at(-1)).toBe(value("APP_URL"));
  // It can move to the internet, with every secret, and not twice.
  const code = value("SETUP_CODE");
  expect(install(["2", "paid.example.com", "y"], { LEADS: "192.0.2.7" }).ok).toBe(true);
  expect([value("APP_URL"), value("SETUP_CODE")]).toEqual(["https://paid.example.com", code]);
  expect(install(["2"])).toMatchObject({ ok: false });
});

test("without its certificate it does not say that it is ready, and opens nothing", () => {
  const env = { LEADS: "192.0.2.7", NO_CERTIFICATE: "yes" };
  const { ok, said, opened } = install(["3", "paid.example.com", "y", "y"], env);
  expect(ok, said).toBe(true);
  expect(said).toContain("certificate hasn't come yet");
  expect(said).not.toContain("Really Paid runs at");
  expect(opened).toEqual([]);
});

test("a port that another program uses is left to it", async () => {
  const other = createServer().listen(3000, "127.0.0.1");
  const mine = await new Promise((done) =>
    other.once("listening", () => done(true)).once("error", () => done(false)),
  );
  const { ok, said } = install(["2"]);
  if (mine) other.close();
  expect(ok, said).toBe(true);
  expect(Number(value("PORT"))).toBeGreaterThan(3000);
  expect(said).toContain("Another program uses port 3000");
});

test("a web server that is there already: asked about, and never pushed aside", async () => {
  const other = createServer().listen(0, "127.0.0.1");
  await new Promise((done) => other.once("listening", done));
  const busy = String((other.address() as AddressInfo).port);
  const answers = ["3", "paid.example.com", "y"];
  const env = { LEADS: "192.0.2.7" };
  const refused = install([...answers, ""], { ...env, HTTPS_PORT: busy });
  const blocked = install(answers, { ...env, HTTP_PORT: busy });
  expect([refused.ok, blocked.ok, existsSync(file())]).toEqual([false, false, false]);
  const kept = install([...answers, "y", "y"], { ...env, HTTPS_PORT: busy });
  other.close();
  expect(kept.ok, kept.said).toBe(true);
  expect(value("COMPOSE_PROFILES")).toBeUndefined();
  expect(kept.said).toContain(`pass everything on to http://127.0.0.1:${value("PORT")}`);
});

/** Starts it, and stops it as Ctrl C or a closed window does while Docker is at work. */
async function stopHalfway(answer: string, signal: "SIGINT" | "SIGHUP") {
  const run = spawn("bash", [join(home, "install")], { env: settings({ SLOW: "1" }) });
  let said = "";
  run.stdout.on("data", (part) => (said += part));
  run.stdin.write(`${answer}\n`);
  const busy = join(home, "busy");
  await expect
    .poll(() => existsSync(busy) && readFileSync(busy, "utf8").trim(), { timeout: 10_000 })
    .toMatch(/^\d+$/);
  const ended = new Promise((done) => run.on("close", done));
  run.kill(signal);
  await ended;
  let docker = true;
  try {
    process.kill(Number(readFileSync(busy, "utf8")), 0);
  } catch {
    docker = false;
  }
  return { said, docker };
}

test.each(["SIGINT", "SIGHUP"] as const)(
  "%s halfway really stops the work, and the next try goes on with the same code",
  async (signal) => {
    const { said, docker } = await stopHalfway("2", signal);
    expect(said).toContain("Stopped.");
    expect(docker).toBe(false);
    const code = /^SETUP_CODE=(.+)$/m.exec(readFileSync(file(), "utf8"))?.[1];
    const again = install(["1"], { UNCLAIMED: "1" });
    expect(again.ok).toBe(true);
    expect(again.opened[0]).toContain(`/setup#code=${code}`);
  },
);

test("a made-up shop that was stopped halfway is taken away, so the next one is whole", async () => {
  const { docker } = await stopHalfway("1", "SIGINT");
  expect(docker).toBe(false);
  expect(existsSync(join(home, "removed"))).toBe(true);
  expect(existsSync(file(".env.demo"))).toBe(false);
  expect(install(["1"]).said).toContain("demo@example.com");
});

test("a file that was cut off does nothing", () => {
  const whole = readFileSync(join(ROOT, "install"), "utf8");
  for (const part of [0.3, 0.6, 0.9, 0.995]) {
    writeFileSync(join(home, "install"), whole.slice(0, Math.floor(whole.length * part)));
    const { said, opened } = install(["2", "y", "y"]);
    expect([said.includes("1 of 4"), existsSync(file()), opened.length]).toEqual([false, false, 0]);
  }
});
