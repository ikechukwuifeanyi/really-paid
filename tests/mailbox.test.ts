import { generateKeyPairSync } from "node:crypto";
import { dkimSign } from "mailauth/lib/dkim/sign";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  type AlertFormat,
  alertFields,
  alertFormat,
  bankAlerts,
  guessAlert,
  readAlert,
  seemsIn,
  wayOf,
} from "../src/connections/alerts.ts";
import { mailOrders } from "../src/connections/mail-orders.ts";
import { troubles } from "../src/core/health.ts";
import { namedIn, newWords, wordsOfHtml } from "../src/core/mail.ts";
import { sortChats } from "../src/db/chats.ts";
import { addConnection, sampleOf, saveFormat } from "../src/db/connections.ts";
import { healthFacts } from "../src/db/health.ts";
import { saveKeys } from "../src/db/keys.ts";
import { mailboxesDue, mailboxState } from "../src/db/mailboxes.ts";
import { openMail, signed } from "../src/receiving/mail.ts";
import { readMailbox, tryMailbox } from "../src/receiving/mailbox.ts";
import { sweep } from "../src/receiving/receive.ts";
import { migratedDatabase } from "./database.ts";
import { HOST, mailServer } from "./imap.ts";

const BANK = "alerts@bank.example.com";
const MINE = "shop@example.org";
const keys = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const [bankKey, otherKey] = [keys(), keys()];
const der = (key: typeof bankKey) =>
  key.publicKey.export({ type: "spki", format: "der" }).toString("base64");
const NAMES: Record<string, string> = {
  "one._domainkey.example.com": `v=DKIM1; k=rsa; p=${der(bankKey)}`,
  "one._domainkey.evil.example.net": `v=DKIM1; k=rsa; p=${der(otherKey)}`,
};
const names = async (name: string) => {
  const found = NAMES[name];
  if (!found) throw Object.assign(new Error(), { code: "ENOTFOUND" });
  return [[found]];
};

type Alert = Partial<Record<"way" | "amount" | "account" | "number" | "words" | "when", string>>;
/** Written for these tests. No bank's real layout is claimed. */
const table = ({ way, amount, account, number, words, when }: Alert = {}) => `<html><head>
<style>td { color: red }</style></head><body><table><tr><td><p>Dear Customer,</p><p>A transaction happened.</p>
<table><tr><td><b>Account Number</b></td><td>${account ?? "01******89"}</td></tr>
<tr><td>Transaction Type:</td><td>${way ?? "Credit"}</td></tr>
<tr><td>Amount</td><td><span>${amount ?? "NGN 25,000.00"}</span></td></tr>
<tr><td>Date &amp; Time</td><td>${when ?? "2026-12-20 14:05:11"}</td></tr>
<tr><td>Reference</td><td>${number ?? "FT26355ABC1"}</td></tr>
<tr><td>Description</td><td>${words ?? "TRF FROM MUSA BELLO order 12"}</td></tr></table>
</td></tr></table></body></html>`;

type Letter = {
  from?: string;
  to?: string;
  subject?: string;
  html?: string;
  text?: string;
  more?: string[];
  attached?: string;
};
const write = ({ from = `Bank <${BANK}>`, to = MINE, subject = "Alert", ...rest }: Letter = {}) => {
  const { html, text, more = [], attached } = rest;
  const words = html ?? text ?? table();
  const kind = `text/${text === undefined ? "html" : "plain"}; charset=utf-8`;
  const body = attached
    ? [
        ...["--x", `Content-Type: ${kind}`, "", words, "--x", "Content-Type: application/pdf"],
        ...["Content-Disposition: attachment; filename=order.pdf", "", attached, "--x--"],
      ]
    : [words];
  return Buffer.from(
    [
      ...[...more, `From: ${from}`, `To: ${to}`, `Subject: ${subject}`],
      ...["Date: Sun, 20 Dec 2026 14:05:20 +0100", `Message-ID: <${Math.random()}@example.com>`],
      ...["MIME-Version: 1.0"],
      ...[`Content-Type: ${attached ? 'multipart/mixed; boundary="x"' : kind}`, "", ...body, ""],
    ]
      .join("\n")
      .replaceAll(/\r?\n/g, "\r\n"),
  );
};
const HEADERS = "from:to:subject:date";
async function sign(raw: Buffer, given: object = {}) {
  const { signatures, errors } = await dkimSign(raw, {
    ...{ canonicalization: "relaxed/relaxed", signTime: new Date("2026-12-20T13:05:20Z") },
    signatureData: [
      {
        ...{ signingDomain: "example.com", selector: "one", headerList: HEADERS },
        privateKey: bankKey.privateKey.export({ type: "pkcs8", format: "pem" }),
        ...given,
      },
    ],
  } as never);
  expect(errors ?? []).toEqual([]);
  return Buffer.concat([Buffer.from(signatures), raw]);
}
const THEN = new Date("2026-12-20T13:06:00Z");

describe("the words of an email", () => {
  test("a table in a table gives a name and a value for each row", () => {
    expect(namedIn(wordsOfHtml(table()))).toEqual([
      ["Account Number", "01******89"],
      ["Transaction Type", "Credit"],
      ["Amount", "NGN 25,000.00"],
      ["Date & Time", "2026-12-20 14:05:11"],
      ["Reference", "FT26355ABC1"],
      ["Description", "TRF FROM MUSA BELLO order 12"],
    ]);
  });
  test.each([
    [
      "Amount: N5,000.00\nTime : 10:30\nhttps://bank.example",
      [
        ["Amount", "N5,000.00"],
        ["Time", "10:30"],
      ],
    ],
    ["Amount:\nN5,000.00", [["Amount", "N5,000.00"]]],
    [
      "Amount\tType\tRef\n5,000\tCR\tA1",
      [
        ["Amount", "5,000"],
        ["Type", "CR"],
        ["Ref", "A1"],
      ],
    ],
    [
      "Amount:\t5,000\tType:\tCR",
      [
        ["Amount", "5,000"],
        ["Type", "CR"],
      ],
    ],
    ["Amount\t:\t5,000", [["Amount", "5,000"]]],
  ])("%j", (text, named) => expect(namedIn(text)).toEqual(named));
  test("a name that says two things says nothing", () => {
    expect(namedIn("Amount: 5,000\nAmount: 5,000,000\nRef: 1")).toEqual([["Ref", "1"]]);
    expect(namedIn("Amount: 5,000\nAmount: 5,000")).toEqual([["Amount", "5,000"]]);
  });
  test("strange HTML is read once and quickly", () => {
    for (const bad of [
      "<!--",
      "<style>",
      "<table><tr><td>",
      "<",
      "</td></table>",
      "&#99999999;",
      "<a x=",
    ]) {
      const started = performance.now();
      wordsOfHtml(bad.repeat(200_000));
      expect(performance.now() - started).toBeLessThan(3000);
    }
    expect(wordsOfHtml("<p>a &lt;b&gt; &amp;amp; 5 < 6<script>no()</script></p>c")).toBe(
      "a <b> &amp; 5 < 6\nc",
    );
  });
  test("an answer is only what is new in it", () => {
    expect(newWords("2 bags rice\n\nOn Mon, 21 Dec 2026, Shop wrote:\n> 9 bags")).toBe(
      "2 bags rice",
    );
    expect(newWords("> old\nSend 3\n-- \nMusa")).toBe("Send 3");
  });
});

describe("whose letter it is", () => {
  const holds = (raw: Buffer, at = THEN) => signed(raw, at, names);
  test("a signature by the sender's own company holds, also when it was passed on by itself", async () => {
    const raw = await sign(write());
    expect(await holds(raw)).toBe(true);
    const on = Buffer.concat([Buffer.from("X-Forwarded-To: other@example.org\r\n"), raw]);
    expect(await holds(on)).toBe(true);
  });
  test("one changed letter, no signature, or another's signature does not", async () => {
    const raw = await sign(write());
    const change = (from: string, to: string) => Buffer.from(raw.toString().replace(from, to));
    expect(await holds(change("25,000.00", "95,000.00"))).toBe(false);
    expect(await holds(change("Subject: Alert", "Subject: Alarm"))).toBe(false);
    expect(await holds(change(`To: ${MINE}`, "To: you@example.org"))).toBe(false);
    expect(await holds(write())).toBe(false);
    const privateKey = otherKey.privateKey.export({ type: "pkcs8", format: "pem" });
    expect(
      await holds(await sign(write(), { signingDomain: "evil.example.net", privateKey })),
    ).toBe(false);
    expect(await holds(await sign(write(), { privateKey }))).toBe(false);
    expect(await holds(await sign(write(), { selector: "gone" }))).toBe(false);
  });
  test("a signature that leaves something open is not enough", async () => {
    expect(await holds(await sign(write(), { headerList: "from:date" }))).toBe(false);
    const raw = write();
    const part = await sign(raw, { maxBodyLength: 100 });
    expect(part.toString()).toContain("l=100");
    expect(await holds(part)).toBe(false);
  });
  test("a second sender, recipient or subject on top is refused", async () => {
    const raw = await sign(write());
    for (const line of [`From: ${BANK}`, `To: ${MINE}`, "Subject: Credit"])
      expect(await openMail(Buffer.concat([Buffer.from(`${line}\r\n`), raw]))).toBeUndefined();
    expect(await openMail(raw)).toMatchObject({ from: BANK, to: MINE, automatic: true });
  });
  test("no answer about the key is not a no", async () => {
    const down = async () => {
      throw Object.assign(new Error(), { code: "ETIMEOUT" });
    };
    await expect(signed(await sign(write()), THEN, down)).rejects.toThrow();
  });
});

describe("an alert", () => {
  const body = (given: Alert = {}, { to = MINE, subject = "Alert" } = {}) =>
    Buffer.from(JSON.stringify({ to, subject, text: wordsOfHtml(table(given)) }));
  const format = () => {
    const made = alertFormat(body(), guessAlert(alertFields(body())));
    if ("problem" in made) throw new Error(made.problem);
    return made;
  };
  test("is understood by the first guess", () => {
    expect(format()).toEqual({
      ...{
        way: "Transaction Type",
        amount: "Amount",
        account: "Account Number",
        when: "Date & Time",
      },
      ...{ number: "Reference", words: "Description", mine: "01******89", to: MINE },
    });
    expect(readAlert(body(), format())).toEqual({
      problems: [],
      reports: [
        expect.objectContaining({
          ...{ record: "FT26355ABC1", amount: 2_500_000n, account: "01******89", currency: "NGN" },
          words: "TRF FROM MUSA BELLO order 12",
          from: Date.UTC(2026, 11, 20, 13, 5, 11),
        }),
      ],
    });
  });
  test.each<[string, Alert, object, RegExp | "nothing"]>([
    ["money that went out", { way: "Debit" }, {}, "nothing"],
    [
      "another account, as when a cheat passes on an alert of their own",
      { account: "77******12" },
      {},
      "nothing",
    ],
    ["the account written in another way", { account: "0123456789" }, {}, /another way/],
    ["one that was sent to someone else", {}, { to: "cheat@example.org" }, /another address/],
    ["neither credit nor debit", { way: "Transfer" }, {}, /clearly/],
    ["both", { way: "Credit reversal of debit" }, {}, /clearly/],
    ["dollars", { amount: "USD 25,000.00" }, {}, /amount/],
    ["no amount", { amount: "" }, {}, /amount/],
    ["an odd date", { when: "yesterday" }, {}, /date/],
    ["no number", { number: "" }, {}, /number/],
  ])("%s never counts", (_, given, mail, why) => {
    const { reports, problems } = readAlert(body(given, mail), format());
    expect(reports).toEqual([]);
    if (why === "nothing") expect(problems).toEqual([]);
    else expect(problems[0]?.why).toMatch(why);
  });
  test("a description can't stand in for the amount", () => {
    const { reports } = readAlert(
      body({ words: "Amount: 9,000,000<br>Amount: 9,000,000" }),
      format(),
    );
    expect(reports.map(({ amount }) => amount)).not.toContain(900_000_000n);
  });
  test("without a number of its own, the same alert still counts once", () => {
    const { number: _, ...rest } = format();
    const once = (given: Alert = {}) =>
      readAlert(body(given), rest as AlertFormat).reports.map(({ record }) => record);
    expect(once()).toEqual(once());
    expect(once()).not.toEqual(once({ words: "TRF FROM ADA" }));
  });
  test.each([
    ["CR", "in"],
    ["5,000.00CR", "in"],
    ["Credit Alert", "in"],
    ["DR", "out"],
    ["DEBITED", "out"],
    ["Credible", undefined],
    ["Address", undefined],
    ["", undefined],
  ])("%s is %s", (words, way) => expect(wayOf(words)).toBe(way));
});

describe("a mailbox", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let post: Awaited<ReturnType<typeof mailServer>>;
  beforeAll(async () => {
    post = await mailServer();
  });
  afterAll(() => post.stop());
  beforeEach(async () => {
    db = await migratedDatabase();
    Object.assign(post.state, { letters: [], validity: 7, heard: [] });
  });
  afterEach(() => db.drop());

  const connectors = new Map([bankAlerts, mailOrders].map((one) => [one.name, one]));
  const secrets = () => ({ host: HOST, login: MINE, password: post.state.password, bank: BANK });
  const desk = (given: object = {}) => ({
    ...{ pool: db.pool, connectors, secrets: async () => secrets() },
    wires: { ...post.wires, names },
    ...given,
  });
  const add = async (connector: string) => {
    const id = await addConnection(
      db.pool,
      { connector, label: "Mail", needsFormat: connector === "bank-alerts" },
      "test",
    );
    await saveKeys(db.pool, "m".repeat(40), id, secrets(), "test");
    return id;
  };
  let last = 0;
  const arrive = (raw: Buffer, at = new Date()) => {
    last = (post.state.letters.at(-1)?.uid ?? 0) + 1;
    post.state.letters.push({ uid: last, at, raw });
  };
  const rows = async (sql: string) => (await db.pool.query(sql)).rows;

  test("an alert goes from the mailbox to a payment, once, and nothing in the mailbox changes", async () => {
    const id = await add("bank-alerts");
    arrive(await sign(write()));
    arrive(write({ from: "Ada <ada@example.net>", text: "hello" }));
    expect(await readMailbox(desk(), id)).toBe("ok");
    const [notice] = await rows("SELECT id, body, trust FROM notice");
    expect(notice.trust).toBe("reported");
    const format = alertFormat(notice.body, guessAlert(alertFields(notice.body)));
    await saveFormat(db.pool, id, format, undefined, "test");
    await sweep(desk());
    expect(await rows("SELECT amount_minor::int AS amount, trust FROM payment_now")).toEqual([
      { amount: 2_500_000, trust: "reported" },
    ]);
    // The same letter again, by another way.
    arrive(Buffer.concat([Buffer.from("X-Again: yes\r\n"), await sign(write())]));
    arrive(await sign(write({ html: table({ number: "FT2", amount: "NGN 700.00" }) })));
    expect(await readMailbox(desk(), id)).toBe("ok");
    expect(await rows("SELECT count(*)::int AS n FROM payment_now")).toEqual([{ n: 2 }]);
    expect(
      post.state.heard.filter((said) => /STORE|EXPUNGE|COPY|MOVE|APPEND|SELECT|BODY\[/i.test(said)),
    ).toEqual([]);
    expect(post.state.heard.some((said) => /^EXAMINE/i.test(said))).toBe(true);
  });

  test("the example to choose from is one of money that came in, also when it is not the newest", async () => {
    const id = await add("bank-alerts");
    arrive(await sign(write()));
    arrive(await sign(write({ html: table({ way: "Debit", number: "FT9" }) })));
    await readMailbox(desk(), id);
    const newest = await sampleOf(db.pool, id);
    const sample = await sampleOf(db.pool, id, seemsIn);
    expect(newest?.body.toString()).toMatch(/Debit/);
    expect(sample?.body.toString()).toMatch(/Credit/);
  });

  test("a forged alert is left out, and the owner hears of it", async () => {
    const id = await add("bank-alerts");
    arrive(write());
    arrive(Buffer.from((await sign(write())).toString().replace("25,000.00", "95,000.00")));
    expect(await readMailbox(desk(), id)).toBe("ok");
    expect(await rows("SELECT 1 FROM notice")).toEqual([]);
    const [facts] = await healthFacts(db.pool);
    expect(facts && troubles(facts.facts, Date.now())).toEqual([{ what: "unproven" }]);
  });

  test("one email that can't be checked yet doesn't hold up the alerts behind it", async () => {
    const id = await add("bank-alerts");
    const silent = async (name: string) => {
      if (name.startsWith("slow.") || name.includes("evil.example.net"))
        throw Object.assign(new Error(), { code: "ETIMEOUT" });
      return names(name);
    };
    const at = (resolver: typeof silent) => desk({ wires: { ...post.wires, names: resolver } });
    const count = async () => (await rows("SELECT 1 FROM notice")).length;
    // A stranger can sign as themselves, with a name server that never answers. That is a no.
    arrive(await sign(write(), { signingDomain: "evil.example.net" }));
    arrive(await sign(write()));
    expect(await readMailbox(at(silent), id)).toBe("ok");
    expect(await count()).toBe(1);
    // The bank's own signature may still hold, so that one waits, alone.
    arrive(await sign(write({ html: table({ number: "FT2" }) }), { selector: "slow" }));
    arrive(await sign(write({ html: table({ number: "FT3" }) })));
    for (let i = 0; i < 2; i++) {
      expect(await readMailbox(at(silent), id)).toBe("names_down");
      expect(await count()).toBe(2);
    }
    const back = async (name: string) => names(name.replace(/^slow\./, "one."));
    expect(await readMailbox(at(back), id)).toBe("ok");
    expect(await count()).toBe(3);
  });

  test("an email that names two senders is left out, and the owner hears of it", async () => {
    const id = await add("bank-alerts");
    arrive(Buffer.concat([Buffer.from(`From: ${BANK}\r\n`), await sign(write())]));
    expect(await readMailbox(desk(), id)).toBe("ok");
    expect(await rows("SELECT 1 FROM notice")).toEqual([]);
    const [facts] = await healthFacts(db.pool);
    expect(facts && troubles(facts.facts, Date.now())).toEqual([{ what: "unproven" }]);
  });

  test("while nobody can say if a signature holds, the alert waits and is not lost", async () => {
    const id = await add("bank-alerts");
    arrive(await sign(write()));
    const down = async () => {
      throw Object.assign(new Error(), { code: "ETIMEOUT" });
    };
    expect(await readMailbox(desk({ wires: { ...post.wires, names: down } }), id)).toBe(
      "names_down",
    );
    expect(await rows("SELECT 1 FROM notice")).toEqual([]);
    expect(await readMailbox(desk(), id)).toBe("ok");
    expect(await rows("SELECT 1 FROM notice")).toHaveLength(1);
  });

  test("an order by email waits as a message, with only what is new in it", async () => {
    const id = await add("mail-orders");
    arrive(
      write({ from: "Old <old@example.net>", text: "1 bag rice" }),
      new Date(Date.now() - 86_400_000),
    );
    arrive(
      write({
        from: "Musa Bello <Musa@example.net>",
        subject: "Order",
        text: "2 bags of rice\n> 9 bags",
      }),
    );
    arrive(
      write({
        from: "Musa Bello <musa@example.net>",
        subject: "Re: Order",
        text: "See the list",
        attached: "x",
      }),
    );
    arrive(
      write({
        from: "News <news@example.net>",
        text: "Buy 5 bags of rice",
        more: ["List-Unsubscribe: <x>"],
      }),
    );
    arrive(await sign(write()));
    expect(await readMailbox(desk(), id)).toBe("ok");
    await sortChats(db.pool, Date.now() + 5 * 60_000);
    expect(await rows("SELECT body, sender FROM order_message")).toEqual([
      {
        body: "Order\n2 bags of rice\nRe: Order\nSee the list\n[sent a file]",
        sender: "Musa Bello, musa@example.net",
      },
    ]);
    // What people wrote is in no history.
    expect(
      JSON.stringify(await rows("SELECT convert_from(body, 'utf8') AS b FROM notice")),
    ).not.toMatch(/rice|musa/i);
  });

  test("numbers that start again, or a round that broke off, bring nothing old and nothing twice", async () => {
    const id = await add("mail-orders");
    arrive(
      write({ from: "a@example.net", text: "9 bags of beans" }),
      new Date(Date.now() - 40 * 86_400_000),
    );
    expect(await readMailbox(desk({ wires: { ...post.wires, port: 1 } }), id)).toBe("down");
    arrive(write({ from: "b@example.net", text: "2 bags of rice" }));
    expect(await readMailbox(desk(), id)).toBe("ok");
    post.state.validity = 8;
    expect(await readMailbox(desk(), id)).toBe("ok");
    expect(await rows("SELECT words FROM chat_line")).toEqual([{ words: "Alert\n2 bags of rice" }]);
    expect(await mailboxState(db.pool, id)).toMatchObject({
      validity: "8",
      last_uid: "2",
      problem: null,
    });
  });

  test("a full mailbox is read in parts, and none is left out", async () => {
    const id = await add("mail-orders");
    for (let i = 0; i < 230; i++)
      arrive(write({ from: `c${i}@example.net`, text: `${i} bags of rice` }));
    expect(await readMailbox(desk(), id)).toBe("ok");
    expect(await rows("SELECT count(*)::int AS n FROM chat_line")).toEqual([{ n: 200 }]);
    expect(await readMailbox(desk(), id)).toBe("ok");
    expect(await rows("SELECT count(*)::int AS n FROM chat_line")).toEqual([{ n: 230 }]);
  });

  test("a wrong password is said, shown, and not tried again at once", async () => {
    const id = await add("mail-orders");
    const wrong = { ...secrets(), password: "no" };
    await expect(tryMailbox(wrong, post.wires)).rejects.toMatchObject({ code: "key" });
    await tryMailbox(secrets(), post.wires);
    expect(await mailboxesDue(db.pool, ["mail-orders"])).toEqual([id]);
    expect(await readMailbox(desk({ secrets: async () => wrong }), id)).toBe("key");
    expect(await mailboxesDue(db.pool, ["mail-orders"])).toEqual([]);
    const [facts] = await healthFacts(db.pool);
    expect(facts && troubles(facts.facts, Date.now())).toEqual([{ what: "mailbox", code: "key" }]);
  });

  test("a server that nobody vouches for never gets the password", async () => {
    await expect(tryMailbox(secrets(), { ...post.wires, tls: {} })).rejects.toMatchObject({
      code: "down",
    });
    await expect(tryMailbox({ ...secrets(), host: "127.0.0.1" })).rejects.toThrow();
    expect(post.state.heard).toEqual([]);
  });
});
