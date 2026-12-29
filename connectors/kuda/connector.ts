import { timingSafeEqual } from "node:crypto";
import type { Connector, Translation } from "../../src/connections/contract.ts";
import { fields, kobo, parse, sessionIn, text } from "../../src/core/fields.ts";
import { readWhen } from "../../src/core/when.ts";

const nothing: Translation = { reports: [], problems: [] };
const problem = (why: string): Translation => ({ reports: [], problems: [{ why }] });

/** Compared in the same time whatever is wrong, so that nobody can guess it letter by letter. */
function same(given: string, right: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(right)];
  return a.length === b.length && timingSafeEqual(a, b);
}

const connector: Connector = {
  name: "kuda",
  title: "Kuda Business",
  gives: "Transfers into your Kuda Business account, as soon as they come in.",
  // The mark that business.kuda.com shows while it loads, on 24 December 2026.
  logo: {
    size: [32, 32.1],
    shapes: [
      "M0 0.0153198H6.51947V4.88359C7.63733 4.88359 8.54613 3.97692 8.54613 2.85692V0.0153198H15.2427L12.128 4.92839H13.4613C14.2997 4.92839 14.9803 5.57265 14.9803 6.36625V15.098H8.53547V9.65159C8.53547 9.28039 8.23467 8.97959 7.86347 8.97959H6.5216V15.098H0V0.0153198Z",
      "M12.0043 16.9348C13.6896 16.9348 15.0549 18.2233 15.0549 19.8105V29.1438C15.0549 30.731 13.6896 32.0153 12.0043 32.0153H0V16.9348H12.0043ZM6.51947 21.594V27.307H7.86133C8.23253 27.307 8.53333 27.0062 8.53333 26.635V22.2638C8.53333 21.8926 8.23253 21.5918 7.86133 21.5918H6.51947V21.594Z",
      "M23.4666 0.0195865V9.71559C23.4666 10.0868 23.7674 10.3876 24.1386 10.3876H24.8106C25.1818 10.3876 25.4826 10.0868 25.4826 9.71559V0.0195865L32.0021 0.0153198V12.2201C32.0021 13.8073 30.6368 15.0959 28.9514 15.0959H20C18.3146 15.0959 16.9493 13.8073 16.9493 12.2201V0.0153198L23.4688 0.0195865H23.4666Z",
      "M32 32.0153L30.4107 16.9348H18.4128L16.9451 32.0153H23.2043L23.4667 29.3465H25.4805L25.7323 32.0153H32ZM23.4667 25.9033L23.8187 21.8116H25.1264L25.4784 25.9033H23.4645H23.4667Z",
    ].map((path) => ({ path, fill: "ink" })),
  },
  operations: [],
  keys: [
    {
      name: "username",
      label: "Username for messages",
      hint: "One you make up for this, and type at Kuda too. It is not how you sign in to Kuda.",
      plain: true,
    },
    {
      name: "password",
      label: "Password for messages",
      hint: "Make up a new one of up to 25 characters. Never use the password you sign in to Kuda with.",
    },
  ],
  steps: [
    "Make up a username and a password that you use nowhere else. They only prove to us that a message comes from Kuda, and can't open your account.",
    "Sign in to Kuda Business on the web, open Business API, then Settings, then Webhooks.",
    "Choose Transactions, not Bills. Paste the private address, and type the username and password you made up.",
    "Save there, then type the same two here in step 3.",
  ],
  limits: [
    "Kuda proves who sent a message, but not that the amount is unchanged.",
    "It does not show the fee.",
    "We show you card settlements and reversals, but we can't link them, because Kuda does not say which payments they are for.",
    "If a message does not reach us, we can't check for it later. Your bank statement will show the payment.",
  ],
  unsealed: ["number", "amount", "date", "details"],

  verify(_raw, headers, { username = "", password = "" }) {
    if (!username || !password) return false;
    const given = Buffer.from(headers.get("password") ?? "", "base64").toString("utf8");
    return same(headers.get("username") ?? "", username) && same(given, password);
  },

  translate(raw) {
    const data = fields(parse(raw));
    if (data.eventType === "Bill.Transaction") return nothing;
    if (data.eventType !== "Transaction.Notification")
      return problem("it is not a transaction from Kuda");
    if (data.transactionType === "Debit") return nothing;
    if (data.transactionType === "Reversal")
      return problem("Kuda reversed a transaction, but does not say which; check it there");
    if (data.transactionType !== "Credit")
      return problem("it does not say whether money came in or went out");
    if (/settlement/i.test(text(data.transactionScope) ?? ""))
      return problem("it is a card settlement, which may hold many sales, so it was not counted");

    const [record, amount] = [text(data.transactionReference), kobo(data.amount)];
    if (!record) return problem("it has no payment number, so we might count it twice");
    if (!amount) return problem("its amount is missing or not clear");
    const when = readWhen(text(data.transactionDate) ?? "");
    if (!when) return problem("its date is missing or not clear");
    return {
      reports: [
        {
          record,
          kind: "payment",
          amount,
          currency: "NGN", // the message names none, and a Kuda Business account holds naira
          ...when,
          // Kuda's page says that real messages write this name in the first way, not the second.
          references: sessionIn(data.sessionId ?? data.sessionID),
          payer: text(data.senderName) ?? text(data.originalSenderName),
          account: text(data.accountNumber, 60),
          words: text(data.narrations, 300),
        },
      ],
      problems: [],
    };
  },
};
export default connector;
