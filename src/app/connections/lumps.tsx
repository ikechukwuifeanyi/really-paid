import { showWhen } from "../../core/when.ts";
import type { Lump } from "../../db/lumps.ts";

export function bankSays({ bank, bankAt }: Lump): string {
  if (bank === "arrived" && bankAt) {
    const at = bankAt.getTime();
    // The bank line is a lump sum of the same amount. Its hour says nothing useful.
    return `On your bank statement on ${showWhen({ from: at, to: at + 1 })}`;
  }
  return bank === "several fit"
    ? "More than one line on your bank statement fits, so check it yourself"
    : "Not on any bank statement you have sent yet";
}

const PROBLEMS: Record<string, string> = {
  key: "did not accept the key. Copy it again, or make a new one there.",
  strange: "sent an answer we don't understand. Nothing is lost. We will try again.",
  full: "sent more than we can save in one day. We will try again.",
  bad_site: "needs your shop's address. Paste it again.",
  redirected:
    "moves visitors to another address. Paste it exactly as your browser shows it, with or without www.",
  key_not_opened: "could not be checked, because we can't open the saved key. Paste the key again.",
};
const MAILBOX: Record<string, string> = {
  key: "The mailbox did not accept the address and password, so nothing new is read. Paste them again.",
  key_not_opened: "The saved password can't be opened. Paste it again.",
  names_down:
    "We can't check that alerts are really from your bank right now, so new ones wait. We try again every few minutes.",
};
export const mailboxProblem = (code: string) =>
  MAILBOX[code] ??
  "We can't reach the mailbox, so nothing new is read. We try again every few minutes.";

export const lookupProblem = (code: string, title: string) =>
  `${title} ${PROBLEMS[code] ?? "could not be reached. We will try again within the hour."}`;
