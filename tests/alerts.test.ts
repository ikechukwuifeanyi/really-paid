import { execFileSync } from "node:child_process";
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { type AddressInfo, createServer as createPlain } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type TLSSocket } from "node:tls";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import {
  CallRefused,
  guardedClient,
  operationProblem,
  publicAddress,
} from "../src/connections/client.ts";
import type { Operation } from "../src/connections/contract.ts";
import { alertWords, type Waits, waitAfter } from "../src/core/alerts.ts";
import { addWay, endWay, listWays, noteAlerts, whatWaits } from "../src/db/alerts.ts";
import { isEmail, mailboxIn, sendMail } from "../src/telling/mail.ts";
import { close, phoneIn, proof, publicKey, pushTo } from "../src/telling/push.ts";
import { SLACK, tell, type Wires } from "../src/telling/tell.ts";
import { migratedDatabase } from "./database.ts";
import { ME, shop } from "./shop.ts";

const MASTER = "made-up-master-key-of-forty-characters-0";
const master = () => MASTER;
const b64 = (text: string) => Buffer.from(text, "base64url");

test("an alert says what kind of thing waits, worst first, and nothing more", () => {
  const some: Waits[] = [
    { kind: "arrived", what: "arrived:1" },
    { kind: "arrived", what: "arrived:2" },
    { kind: "lost", what: "lost:1" },
  ];
  expect(alertWords(some, true)).toBe("Money for an order is gone.\n2 new orders to approve.");
  expect(alertWords(some, false)).toBe("Money for an order is gone.");
  expect(alertWords(some.slice(0, 2), false)).toBeUndefined();
  expect([1, 2, 3, 7, 30].map(waitAfter)).toEqual([1, 2, 4, 60, 60]);
});

test("the example in RFC 8291, byte for byte", () => {
  const own = createECDH("prime256v1");
  own.setPrivateKey(b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"));
  // Printed in the standard, for everyone to try.
  const phone = {
    endpoint: "",
    key: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", // gitleaks:allow
    auth: "BTBZMqHH6r4Tts7J_aSIgg", // gitleaks:allow
  };
  const closed = close(
    "When I grow up, I want to be a watermelon",
    phone,
    own,
    b64("DGv6ra1nlYgDCS1FRnbzlw"),
  );
  expect(closed.toString("base64url")).toBe(
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

/** A made-up phone, which can open what is sent to it. */
function phone(host = "https://fcm.googleapis.com/fcm/send/abc:APA91b-_x") {
  const own = createECDH("prime256v1");
  own.generateKeys();
  const auth = Buffer.from("sixteen-bytes-16");
  const given = JSON.stringify({
    endpoint: host,
    keys: { p256dh: own.getPublicKey("base64url"), auth: auth.toString("base64url") },
  });
  const read = (sent: Uint8Array) => {
    const all = Buffer.from(sent);
    const [salt, theirs, rest] = [all.subarray(0, 16), all.subarray(21, 86), all.subarray(86)];
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), own.getPublicKey(), theirs]);
    const shared = Buffer.from(hkdfSync("sha256", own.computeSecret(theirs), auth, info, 32));
    const part = (name: string, size: number) =>
      Buffer.from(hkdfSync("sha256", shared, salt, `Content-Encoding: ${name}\0`, size));
    const cipher = createDecipheriv("aes-128-gcm", part("aes128gcm", 16), part("nonce", 12));
    cipher.setAuthTag(rest.subarray(-16));
    return Buffer.concat([cipher.update(rest.subarray(0, -16)), cipher.final()])
      .subarray(0, -1)
      .toString();
  };
  return { given, read };
}

test("only a browser maker's own service is written to", () => {
  for (const host of [
    "https://web.push.apple.com/QOabc",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAA",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA%2bx",
  ])
    expect(phoneIn(phone(host).given)?.endpoint).toBe(host);
  for (const host of [
    "https://evil.example/fcm.googleapis.com",
    "https://fcm.googleapis.com.evil.example/x",
    "http://fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://evilpush.apple.com/x",
    "https://169.254.169.254/x",
  ])
    expect(phoneIn(phone(host).given), host).toBeUndefined();
  expect(phoneIn("{}")).toBeUndefined();
  expect(phoneIn("[")).toBeUndefined();
  const windows = phoneIn(phone("https://a.notify.windows.com/w/?token=BQ%2bx").given);
  if (!windows) throw new Error("refused");
  const { operation, query } = pushTo(windows);
  expect(operationProblem(operation)).toBeUndefined();
  expect([operation.url, query]).toEqual(["https://a.notify.windows.com/w/", { token: "BQ+x" }]);
});

test("the proof of who sends holds, and is used for hours", () => {
  const at = Date.UTC(2026, 11, 24);
  const url = "https://web.push.apple.com/abc";
  const first = proof(MASTER, url, "https://paid.example.com", at);
  const [, said = "", signed = "", key = ""] =
    /^vapid t=([^.]+\.[^.]+)\.([^,]+), k=(.+)$/.exec(first) ?? [];
  const point = b64(key);
  const jwk = { kty: "EC", crv: "P-256", x: "", y: "" };
  jwk.x = point.subarray(1, 33).toString("base64url");
  jwk.y = point.subarray(33).toString("base64url");
  const open = { key: createPublicKey({ format: "jwk", key: jwk }), dsaEncoding: "ieee-p1363" };
  expect(verify("sha256", Buffer.from(said), open as never, b64(signed))).toBe(true);
  expect(key).toBe(publicKey(MASTER));
  expect(JSON.parse(b64(said.split(".")[1] ?? "").toString())).toEqual({
    aud: "https://web.push.apple.com",
    exp: at / 1000 + 12 * 3600,
    sub: "https://paid.example.com",
  });
  expect(proof(MASTER, `${url}d`, "https://paid.example.com", at + 3_600_000)).toBe(first);
  expect(proof(MASTER, url, "https://paid.example.com", at + 7 * 3_600_000)).not.toBe(first);
});

test("bytes leave only by an operation that says so", async () => {
  const push: Operation = {
    ...{ name: "push", method: "POST", url: "https://fcm.googleapis.com/x" },
    ...{ bytes: true, effect: "alert" },
  };
  expect(operationProblem({ ...push, effect: "read" })).toBe("only an alert sends bytes");
  const { bytes: _, ...plain } = push;
  const body = new Uint8Array(3);
  await expect(guardedClient([plain])("push", { bytes: body })).rejects.toThrow(
    "bytes_not_allowed",
  );
  await expect(guardedClient([push])("push")).rejects.toThrow("no_bytes");
});

test("Slack's own webhooks, and no other address", () => {
  const good = `https://hooks.slack.com/services/T00000000/B00000000/${"X".repeat(24)}`;
  expect(SLACK.test(good)).toBe(true);
  for (const bad of [
    good.replace("hooks.slack.com", "hooks.slack.com.evil.example"),
    `${good}?x=1`,
    `${good}\n`,
    good.replace("https", "http"),
  ])
    expect(SLACK.test(bad), bad).toBe(false);
});

let db: Awaited<ReturnType<typeof migratedDatabase>>;
let owner: Client;
let person: string;
beforeAll(async () => {
  vi.stubEnv("APP_URL", "https://paid.example.com");
  db = await migratedDatabase();
  owner = new Client({ connectionString: db.owner });
  await owner.connect();
  person = (
    await owner.query(
      "INSERT INTO person (name, email, role) VALUES ('Ada', 'ada@example.com', 'owner') RETURNING id",
    )
  ).rows[0].id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await owner?.end();
  await db?.drop();
});
beforeEach(() => owner.query("TRUNCATE alert, alert_told, alert_way"));

const HOOK = "https://hooks.slack.com/services/T0/B0/abc";
const slack = (everything = true) =>
  addWay(
    db.pool,
    master,
    { kind: "slack", label: "#shop", everything, address: HOOK, place: HOOK },
    ME,
  );
/** Stands in for the companies, and remembers what was sent. */
function world(status = 200) {
  const sent: { url: string; given: Parameters<ReturnType<Wires["client"]>>[1] }[] = [];
  const wires: Wires = {
    client:
      ([operation]) =>
      async (_, given) => {
        sent.push({ url: operation?.url ?? "", given });
        return { status, body: new Uint8Array() };
      },
    mail: vi.fn(async () => "sent" as const),
  };
  return { sent, wires };
}
const texts = (sent: ReturnType<typeof world>["sent"]) =>
  sent.map(({ given }) => given?.body?.text);

test("one thing is told once, and again only when it comes back", async () => {
  await slack();
  const { sent, wires } = world();
  await tell(db.pool, master, wires);
  expect(sent).toHaveLength(1);
  expect(texts(sent)[0]).toBe(
    "*Really Paid*\nAlerts work. We will tell you here when something needs you.\n<https://paid.example.com|Open it>",
  );
  const { pay, order } = shop(db.pool);
  await order("Ada", 1000);
  const loose = await pay(1000, { from: Date.now(), to: Date.now() });
  await tell(db.pool, master, wires);
  expect(texts(sent)[1]).toContain("A payment has no order yet.");
  expect(JSON.stringify(sent)).not.toMatch(/1000|1,000|Ada/);
  await tell(db.pool, master, wires);
  expect(sent).toHaveLength(2);
  // Dealt with, so it is forgotten.
  await db.pool.query(
    "INSERT INTO event (actor, action, subject_id) VALUES ($1, 'payment.no_order', $2)",
    [...[ME, loose.id]],
  );
  await tell(db.pool, master, wires);
  await db.pool.query(
    "INSERT INTO event (actor, action, subject_id) VALUES ($1, 'payment.for_order', $2)",
    [...[ME, loose.id]],
  );
  await tell(db.pool, master, wires);
  expect(sent).toHaveLength(3);
  expect((await whatWaits(db.pool)).map(({ what }) => what)).toContain(`loose:${loose.id}`);
});

test("without a way, nothing is looked at or kept", async () => {
  expect(await noteAlerts(db.pool)).toBe(0);
  expect((await db.pool.query("SELECT 1 FROM alert_told")).rowCount).toBe(0);
});

test("two rounds at once send one alert", async () => {
  await slack();
  const { sent, wires } = world();
  await Promise.all([1, 2, 3].map(() => tell(db.pool, master, wires)));
  expect(texts(sent).filter((text) => String(text).includes("Alerts work"))).toHaveLength(1);
});

test("a company that does not answer is tried again later, and one that is gone ends the way", async () => {
  await slack(false);
  const down = world();
  down.wires.client = () => async () => {
    throw new CallRefused("too_slow");
  };
  await tell(db.pool, master, down.wires);
  expect((await listWays(db.pool))[0]).toMatchObject({ problem: "down", endedWhy: null });
  const { sent, wires } = world(410);
  await tell(db.pool, master, wires);
  expect(sent).toHaveLength(0); // its minute has not passed
  await owner.query("UPDATE alert SET tried_at = now() - interval '2 minutes'");
  await tell(db.pool, master, wires);
  expect(sent).toHaveLength(1);
  expect((await listWays(db.pool))[0]).toMatchObject({ endedWhy: "gone" });
  expect((await db.pool.query("SELECT sealed FROM alert_way")).rows).toEqual([{ sealed: null }]);
  await slack(); // on again: the old one is no longer shown
  expect(await listWays(db.pool)).toHaveLength(1);
});

test("a phone gets what only it can read, and an old alert is let go", async () => {
  const one = phone();
  const read = phoneIn(one.given);
  if (!read) throw new Error("refused");
  const given = {
    ...{ kind: "phone" as const, label: "iPhone", everything: true, person },
    ...{ address: one.given, place: read.endpoint },
  };
  await addWay(db.pool, master, given, ME);
  await addWay(db.pool, master, given, ME); // pressed again: still one
  expect(await listWays(db.pool)).toHaveLength(1);
  const { sent, wires } = world(201);
  await owner.query(
    "INSERT INTO alert (way_id, words, made_at) SELECT id, 'old', now() - interval '2 days' FROM alert_way WHERE ended_at IS NULL",
  );
  await tell(db.pool, master, wires);
  const opened = sent.map(({ given }) => one.read(given?.bytes ?? new Uint8Array()));
  expect(opened[0]).toContain("Alerts work");
  expect(opened).not.toContain("old");
  expect(sent[0]?.given?.headers).toMatchObject({ ttl: "86400", "content-encoding": "aes128gcm" });
});

test("another master key ends a way instead of holding up the others", async () => {
  await slack();
  await tell(db.pool, () => MASTER.replace("0", "1"), world().wires);
  expect((await listWays(db.pool))[0]).toMatchObject({ endedWhy: "locked" });
});

test("staff can end only their own", async () => {
  const id = await slack();
  expect(await endWay(db.pool, id, ME, person)).toBe(false);
  expect(await endWay(db.pool, id, ME)).toBe(true);
  expect(await listWays(db.pool)).toEqual([]);
});

test("what is an email address, and what is a saved mail account", () => {
  expect(["ada@example.com", "a.b+c@mail.example.co.uk"].every(isEmail)).toBe(true);
  for (const bad of ["ada", "a@b", "a@localhost", "a b@example.com", "a@example.com\nBcc: x@y.com"])
    expect(isEmail(bad), bad).toBe(false);
  expect(mailboxIn("{}")).toBeUndefined();
});

describe("a mail server", () => {
  const folder = mkdtempSync(join(tmpdir(), "rp-mail-"));
  let port: number;
  let heard: string[] = [];
  let refuse: Record<string, string> = {};
  let ca: Buffer;
  const server = { close: () => {} };
  beforeAll(async () => {
    const [key, cert] = [join(folder, "key"), join(folder, "cert")];
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
        ...["-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=smtp.example.com"],
        ...["-addext", "subjectAltName=DNS:smtp.example.com"],
      ],
      { stdio: "ignore" },
    );
    ca = readFileSync(cert);
    const made = createServer({ key: readFileSync(key), cert: ca }, talk);
    made.on("tlsClientError", () => {});
    await new Promise<void>((done) => made.listen(0, "127.0.0.1", done));
    port = (made.address() as AddressInfo).port;
    server.close = () => made.close();
  });
  afterAll(() => {
    server.close();
    rmSync(folder, { recursive: true });
  });
  beforeEach(() => {
    heard = [];
    refuse = {};
  });
  /** Enough of RFC 5321 to take one message. */
  function talk(socket: TLSSocket) {
    let body = false;
    let left = "";
    socket.on("error", () => {});
    socket.write("220 made up\r\n");
    socket.on("data", (data) => {
      const lines = (left + data).split("\r\n");
      left = lines.pop() ?? "";
      for (const line of lines) {
        heard.push(line);
        if (body && line !== ".") continue;
        const word = body ? "END" : (line.split(/[ :]/)[0] ?? "").toUpperCase();
        body = word === "DATA";
        const usual: Record<string, string> = {
          EHLO: "250-hello\r\n250 AUTH PLAIN",
          AUTH: "235 welcome",
          DATA: "354 go on",
          QUIT: "221 bye",
        };
        socket.write(`${refuse[word] ?? usual[word] ?? "250 fine"}\r\n`);
      }
    });
  }
  const box = {
    host: "smtp.example.com",
    login: "shop@example.com",
    password: "p",
    to: "ada@example.com",
  };
  const send = (given = {}) =>
    sendMail(box, "Really Paid: test", "Two words\n.\nand a dot", {
      resolve: async () => ({ address: "127.0.0.1", family: 4 }),
      ...{ ports: [{ port, closed: true }], tls: { ca }, longest: 3000, ...given },
    });

  test("takes one message over TLS", async () => {
    expect(await send()).toBe("sent");
    const all = heard.join("\n");
    expect(all).toContain("RCPT TO:<ada@example.com>");
    expect(all).toMatch(/From: Really Paid <shop@example.com>/);
    expect(all).toContain("Auto-Submitted: auto-generated");
    expect(all).toContain("\n..\nand a dot"); // a line of one dot would end the message
  });
  test("the other port is tried when nobody is there, and never without encryption", async () => {
    expect(await send({ ports: [1, port].map((one) => ({ port: one, closed: true })) })).toBe(
      "sent",
    );
    heard = [];
    const open = createPlain((socket) => {
      socket.on("error", () => {});
      socket.write("220 made up\r\n");
      socket.on("data", (data) => {
        heard.push(String(data));
        socket.write("250 AUTH PLAIN\r\n"); // it offers no encryption
      });
    });
    await new Promise<void>((done) => open.listen(0, "127.0.0.1", done));
    const plain = (open.address() as AddressInfo).port;
    expect(await send({ ports: [{ port: plain, closed: false }] })).toBe("down");
    expect(heard.join("")).toContain("EHLO");
    expect(heard.join("")).not.toMatch(/AUTH|MAIL|p@|ada/);
    open.close();
  });
  test("a wrong password, a refusal and a server that can't be trusted are told apart", async () => {
    refuse = { AUTH: "535 no" };
    expect(await send()).toBe("key");
    refuse = { RCPT: "550 no such person" };
    expect(await send()).toBe("refused");
    refuse = { MAIL: "451 later" };
    expect(await send()).toBe("down");
    refuse = {};
    heard = [];
    expect(await send({ tls: {} })).toBe("down"); // nobody vouches for its certificate
    expect(heard).toEqual([]);
    expect(await send({ resolve: publicAddress })).toBe("down"); // the made-up name leads nowhere
  });
});
