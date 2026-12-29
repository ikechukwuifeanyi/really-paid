import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { appUrl, authSecret, masterKey, setupCode } from "../src/config.ts";

/** The template owners start a copy with. A real one is started by scripts/smoke-deploy. */
const ROOT = join(import.meta.dirname, "..");
const COMMITTED =
  "Caddyfile backup common compose.yaml demo first-start.sh go-back keep-backups.sh restore start update".split(
    " ",
  );
let home: string;
let deploy: string;

/** Stands in for Docker: nothing is started, and VOLUME says whether old data is there. */
const FAKE = `#!/bin/sh
[ "$1" = volume ] && [ -z "$VOLUME" ] && exit 1
[ "$1" = info ] && [ -n "$STOPPED" ] && exit 1
exit 0
`;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "rp-deploy-"));
  deploy = join(home, "deploy");
  // Only what is in the repository. A copy running from this folder has its own settings here.
  mkdirSync(deploy);
  for (const file of COMMITTED) cpSync(join(ROOT, "deploy", file), join(deploy, file));
  mkdirSync(join(home, "bin"));
  writeFileSync(join(home, "bin/docker"), FAKE);
  chmodSync(join(home, "bin/docker"), 0o755);
});
afterEach(() => rmSync(home, { recursive: true }));

function start(args: string[] = [], env: Record<string, string> = {}) {
  const PATH = `${join(home, "bin")}:/usr/bin:/bin`;
  const run = spawnSync(join(deploy, "start"), args, {
    env: { NODE_ENV: "test", PATH, CERTIFICATE_SECONDS: "0", ...env },
    encoding: "utf8",
  });
  return { ok: run.status === 0, said: run.stdout + run.stderr };
}
const made = () => existsSync(join(deploy, ".env"));
const settings = (): NodeJS.ProcessEnv => ({
  NODE_ENV: "test",
  ...Object.fromEntries(
    readFileSync(join(deploy, ".env"), "utf8")
      .split("\n")
      .filter((line) => line.includes("=") && !line.startsWith("#"))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  ),
});

test("the first start makes settings that the program accepts, for the owner's eyes only", () => {
  const { ok, said } = start(["https://paid.example.com"]);
  expect(ok).toBe(true);
  const env = settings();
  expect(appUrl(env)).toBe("https://paid.example.com");
  for (const read of [authSecret, setupCode, masterKey]) expect(read(env)).toMatch(/^\w{24,48}$/);
  expect(said).toContain(env.SETUP_CODE);
  for (const name of ["OWNER_PASSWORD", "APP_PASSWORD", "AUTH_SECRET", "MASTER_KEY"]) {
    expect(env[name]?.length).toBeGreaterThanOrEqual(40);
    expect(said).not.toContain(env[name] ?? "");
  }
  expect(statSync(join(deploy, ".env")).mode & 0o777).toBe(0o600);
  expect(readdirSync(deploy).sort()).toEqual([".env", ...COMMITTED, "backups"].sort());
});

test("no two secrets are alike, in one copy or in two", () => {
  start();
  const first = settings();
  rmSync(join(deploy, ".env"));
  start();
  const names = ["SETUP_CODE", "OWNER_PASSWORD", "APP_PASSWORD", "AUTH_SECRET", "MASTER_KEY"];
  const random = [first, settings()].flatMap((env) => names.map((name) => env[name]));
  expect(random).toHaveLength(10);
  expect(new Set(random).size).toBe(10);
});

test("starting again changes no setting, and does not repeat the setup code", () => {
  start();
  const before = readFileSync(join(deploy, ".env"), "utf8");
  const again = start();
  expect(again.ok).toBe(true);
  expect(readFileSync(join(deploy, ".env"), "utf8")).toBe(before);
  expect(again.said).not.toContain(settings().SETUP_CODE);
  expect(start([settings().APP_URL ?? ""]).ok).toBe(true);
  expect(readFileSync(join(deploy, ".env"), "utf8")).toBe(before);
});

test("a copy moves from this computer to the internet, and keeps every secret", () => {
  start();
  const before = settings();
  const { ok, said } = start(["https://paid.example.com"]);
  expect(ok).toBe(true);
  expect(said).toContain("moves from http://localhost:3000 to https://paid.example.com");
  expect(said).not.toContain(before.SETUP_CODE);
  expect(settings()).toEqual({
    ...before,
    APP_URL: "https://paid.example.com",
    COMPOSE_PROFILES: "https",
    HTTPS_PORT: "443",
    CLIENT_ADDRESS_HEADER: "X-Real-IP",
  });
  expect(statSync(join(deploy, ".env")).mode & 0o777).toBe(0o600);
  // Payment companies know this address now, so it doesn't change by a slip.
  const after = readFileSync(join(deploy, ".env"), "utf8");
  for (const other of ["https://other.example.com", "http://localhost:3000"])
    expect(start([other])).toMatchObject({ ok: false });
  expect(readFileSync(join(deploy, ".env"), "utf8")).toBe(after);
});

test("HTTPS is in front of an internet address, unless the owner has their own", () => {
  start(["https://paid.example.com:8443"]);
  expect(settings()).toMatchObject({ COMPOSE_PROFILES: "https", HTTPS_PORT: "8443" });
  rmSync(join(deploy, ".env"));
  start(["https://paid.example.com", "--own-front"]);
  const own = settings();
  expect(own.APP_URL).toBe("https://paid.example.com");
  // Without a front that is known to replace it, a caller could write this header.
  expect([own.COMPOSE_PROFILES, own.CLIENT_ADDRESS_HEADER]).toEqual([undefined, undefined]);
  rmSync(join(deploy, ".env"));
  expect(start(["https://paid.example.com", "--no-https"])).toMatchObject({ ok: false });
  expect(made()).toBe(false);
});

test("without a certificate, it says what to check and does not say that it is ready", () => {
  const { ok, said } = start(["https://paid.example.com"]);
  expect(ok).toBe(true);
  expect(said).toContain("ports 80 and 443");
  expect(said).not.toContain("is ready");
});

test("old data without its settings is never given new ones", () => {
  const { ok, said } = start([], { VOLUME: "yes" });
  expect(ok).toBe(false);
  expect(said).toContain("Put that file back");
  expect(made()).toBe(false);
});

test.each([
  "http://paid.example.com", // passwords would travel openly
  "https://paid.example.com/shop",
  "paid.example.com",
  "https://paid.example.com\nMASTER_KEY=chosen-by-someone-else-and-long-enough",
  "https://$(whoami).example.com",
])("the address %j is refused, and nothing is made", (address) => {
  expect(start([address])).toMatchObject({ ok: false });
  expect(made()).toBe(false);
});

test("a Docker that is not running is named, and nothing is made", () => {
  const { ok, said } = start([], { STOPPED: "yes" });
  expect(ok).toBe(false);
  expect(said).toContain("isn't running");
  expect(made()).toBe(false);
});

type Service = {
  image: string;
  environment?: Record<string, string>;
  ports?: { host_ip?: string }[];
  networks: Record<string, unknown>;
  read_only?: boolean;
  cap_drop?: string[];
  security_opt?: string[];
};
type Template = {
  services: Record<"postgres" | "prepare" | "app" | "https", Service>;
  networks: Record<string, { internal?: boolean }>;
};
let template: Template | undefined;
/** What Docker itself makes of the template, with recognisable values in place of the secrets. */
function resolved(): Template {
  if (template) return template; // asking Docker takes seconds, and the answer is always the same
  const names = ["OWNER_PASSWORD", "APP_PASSWORD", "AUTH_SECRET", "SETUP_CODE", "MASTER_KEY"];
  const lines = [...names.map((name) => `${name}=the-${name}`), "APP_URL=https://paid.example.com"];
  lines.push("COMPOSE_PROFILES=https"); // everything the template can start
  writeFileSync(join(deploy, ".env"), `${lines.join("\n")}\n`);
  const text = execFileSync("docker", ["compose", "config", "--format", "json"], {
    cwd: deploy,
    encoding: "utf8",
  });
  template = JSON.parse(text) as Template;
  return template;
}

test("only the step that prepares the database is given the owner's login", () => {
  const { services } = resolved();
  expect(JSON.stringify(services.prepare)).toContain("the-OWNER_PASSWORD");
  expect(JSON.stringify(services.app)).not.toMatch(/OWNER|rp_owner/);
  // It needs none of the others, so it gets none.
  expect(JSON.stringify(services.prepare)).not.toMatch(/the-(AUTH|SETUP|MASTER)/);
  expect(JSON.stringify(services.postgres)).not.toMatch(/the-(APP|AUTH|SETUP|MASTER)/);
});

test("the app gets every setting the program reads", () => {
  const { services } = resolved();
  const code = readFileSync(join(ROOT, "src/config.ts"), "utf8");
  const read = [...code.matchAll(/(?:setting|secret)\("([A-Z_]+)"|env\.([A-Z_]+)/g)].map(
    ([, a, b]) => a ?? b ?? "",
  );
  expect(read.length).toBeGreaterThan(5);
  expect(Object.keys(services.app.environment ?? {}).sort()).toEqual([...new Set(read)].sort());
});

test("only this computer can open the app, and nothing can open the database", () => {
  const { services, networks } = resolved();
  expect(services.app.ports?.map(({ host_ip }) => host_ip)).toEqual(["127.0.0.1"]);
  expect(services.postgres.ports).toBeUndefined();
  expect(Object.keys(services.postgres.networks)).toEqual(["inside"]);
  expect(networks.inside?.internal).toBe(true);
});

test("what does HTTPS knows no secret, and can't reach the database", () => {
  const { https, app } = resolved().services;
  expect(JSON.stringify(https)).not.toMatch(/the-|rp_app|rp_owner/);
  expect(Object.keys(https.networks)).toEqual(["outside"]);
  expect(Object.keys(app.networks)).toContain("outside");
  expect(https.image).toMatch(/^caddy:.*@sha256:/);
  expect(https).toMatchObject({
    ...{ read_only: true, cap_drop: ["ALL"], cap_add: ["NET_BIND_SERVICE"] },
    security_opt: ["no-new-privileges:true"],
  });
});

test("it runs as scripts/smoke tests it: no writing, no extra rights, the same database", () => {
  const { services } = resolved();
  for (const { read_only, cap_drop, security_opt } of [services.app, services.prepare]) {
    expect({ read_only, cap_drop, security_opt }).toEqual({
      read_only: true,
      cap_drop: ["ALL"],
      security_opt: ["no-new-privileges:true"],
    });
  }
  expect(readFileSync(join(ROOT, "compose.yaml"), "utf8")).toContain(services.postgres.image);
  expect(services.postgres.image).toMatch(/@sha256:/);
});

test("its settings can't enter the repository", () => {
  for (const name of ["deploy/.env", "deploy/.env.new", "deploy/backups/made-up.dump"])
    expect(spawnSync("git", ["check-ignore", "-q", name], { cwd: ROOT }).status).toBe(0);
});

/** Runs a command with a Docker that writes down what it was asked, and fails when asked for FAIL. */
function run(command: string, args: string[], fail: string) {
  start(["https://paid.example.com"]);
  const asked = join(home, "asked");
  writeFileSync(
    join(home, "bin/docker"),
    `#!/bin/sh
echo "$*" >>"${asked}"
case "$*" in
  *"${fail}"*) exit 1 ;;
  *"ps --quiet app"*) echo running ;;
  *inspect*) echo sha256:the-same-version ;;
esac
`,
  );
  const PATH = `${join(home, "bin")}:/usr/bin:/bin`;
  const done = spawnSync(join(deploy, command), args, {
    env: { NODE_ENV: "test", PATH },
    encoding: "utf8",
  });
  return {
    ok: done.status === 0,
    said: done.stdout + done.stderr,
    asked: readFileSync(asked, "utf8"),
  };
}

test.each(["CREATE DATABASE", "pg_restore -U postgres", "pg_terminate_backend", "RENAME TO"])(
  "a restore that fails at %s starts the app again",
  (step) => {
    const backup = join(home, "made-up.dump");
    writeFileSync(backup, "made up");
    const { ok, said, asked } = run("restore", [backup, "--yes"], step);
    expect(ok).toBe(false);
    expect(said).toContain("This copy has what it had before");
    expect(asked.lastIndexOf(" up ")).toBeGreaterThan(asked.indexOf("stop app"));
  },
);

test("an update that was cut short is not called finished until the app is ready", () => {
  // The backup is another command, with a test of its own in scripts/smoke-update.
  writeFileSync(join(deploy, "backup"), "#!/bin/sh\n");
  const broken = run("update", [], " up ");
  expect(broken.ok).toBe(false);
  expect(broken.said).toContain("doesn't start");
  expect(run("update", [], "nothing")).toMatchObject({
    ok: true,
    said: expect.stringContaining("already runs the version"),
  });
});

test.each(["backup", "update", "go-back", "restore"])(
  "%s says what to do when there is no copy",
  (command) => {
    const PATH = `${join(home, "bin")}:/usr/bin:/bin`;
    const run = spawnSync(join(deploy, command), ["x.dump"], {
      env: { NODE_ENV: "test", PATH },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("There is no copy here yet");
  },
);
