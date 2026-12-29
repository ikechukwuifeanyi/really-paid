import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

/**
 * Every action a person can press. "asks": a pop-up says first what will happen.
 * Anything else is the reason why one press is enough. A new action must be put in this list.
 */
const ACTIONS: Record<string, "asks" | string> = {
  signOutForm: "asks",
  matchingForm: "asks",
  planBackupsForm: "asks",
  aiForm: "asks",
  aiOffForm: "asks",
  inviteForm: "it is a pop-up already, which says what the link does",
  passwordLinkForm: "asks",
  changePersonForm: "asks",
  endWayForm: "asks",
  matchForm: "asks, unless the number was just typed in a pop-up",
  undoMatchForm: "asks",
  forOrderForm: "asks",
  undoForm: "asks",
  bringBackForm: "asks",
  sameMoneyForm: "asks",
  otherMoneyForm: "asks",
  setAsideForm: "asks",
  notLumpForm: "asks",
  stayedForm: "asks",
  acceptListForm: "asks",
  undoImportForm: "asks",
  acceptFileForm: "asks",
  saveFieldsForm: "asks",
  changeToolForm: "asks",
  shopForm: "asks",
  approveForm: "asks",
  readForm: "asks",
  messageForm: "asks",
  cancelOrderForm: "asks",
  sendOutForm: "asks",
  makeFileForm: "asks",
  changeOrderForm: "asks",
  addressForm: "asks when an address is replaced; the first one replaces nothing",
  keysForm: "asks when a key is replaced; the first one replaces nothing",
  signInForm: "it is the door",
  codeForm: "it is the door",
  joinForm: "it is the door",
  beginStepForm: "it is a pop-up already, and changes nothing until a code is right",
  finishStepForm: "it is a pop-up already, which says what will change",
  spareCodesForm: "it is a pop-up already, and asks for the password",
  stepOffForm: "it is a pop-up already, and asks for the password",
  findCustomerForm: "it only looks",
  removeCustomerForm: "asks",
  addToolForm: "it adds an empty connection, from a pop-up already",
  addOrderForm: "the order still waits for its approval",
  pasteForm: "it keeps a message, and nothing else",
  slackForm: "it is a pop-up already",
  emailForm: "it is a pop-up already",
  phoneForm: "the browser itself asks",
  updatesForm: "it only looks, and is as easily turned back",
  lookForUpdateForm: "it only looks",
  backUpNowForm: "it makes a copy, and removes nothing",
  previewForm: "it only shows",
  previewFileForm: "it only shows",
  previewListForm: "it only shows",
};
/** Components that ask by themselves, whoever uses them. */
const ASKING = new Set(["AskFirst", "Approve", "OrderForm"]);

const pages = globSync("src/app/**/*.tsx").map((file) => ({
  file,
  code: readFileSync(file, "utf8"),
}));
const actions = globSync("src/app/**/*.ts").flatMap((file) =>
  [...readFileSync(file, "utf8").matchAll(/^export async function (\w+Form)\(/gm)]
    .map(([, name = ""]) => name)
    .filter((name) => name !== "ourForm"),
);

/** The opening tag around a place in the code, with its name and all it is given. */
function tagAround(code: string, at: number) {
  const from = [...code.slice(0, at).matchAll(/<([A-Z]\w*)(?=\s)/g)].at(-1);
  if (!from) return { name: "", given: "" };
  let depth = 0;
  for (let i = from.index; i < code.length; i++) {
    if (code[i] === "{") depth++;
    if (code[i] === "}") depth--;
    if (code[i] === ">" && depth === 0 && code[i - 1] !== "=")
      return { name: from[1] ?? "", given: code.slice(from.index, i) };
  }
  return { name: from[1] ?? "", given: code.slice(from.index) };
}

test("every action is in the list, and nothing else is", () => {
  expect([...actions].sort()).toEqual(Object.keys(ACTIONS).sort());
});

test("what must ask first does, wherever it is used", () => {
  const silent: string[] = [];
  const seen = new Set<string>();
  for (const { file, code } of pages)
    for (const use of code.matchAll(/\b(act|accept|save)(?:=\{|: )(\w+Form)\b/g)) {
      const [, , action = ""] = use;
      seen.add(action);
      if (!ACTIONS[action]?.startsWith("asks")) continue;
      const { name, given } = tagAround(code, use.index);
      const asks =
        ASKING.has(name) ||
        /\bask\b/.test(given) ||
        // These only look, through an action that can also do more.
        /change="look now"/.test(given) ||
        // Passed on by name: the component that gets it asks.
        (use[1] !== "act" && componentAsks(name, use[1] ?? "")) ||
        (action === "matchForm" && /act: matchForm[\s\S]{0,250}ask: number/.test(code));
      if (!asks) silent.push(`${file}: ${action}`);
    }
  expect(silent).toEqual([]);
  const asking = Object.keys(ACTIONS).filter((one) => ACTIONS[one]?.startsWith("asks"));
  expect(asking.filter((one) => !seen.has(one))).toEqual([]);
});

test("the components that ask by themselves really do", () => {
  for (const name of ASKING) {
    const code = pages.find((page) =>
      new RegExp(`export (function|const) ${name}\\b`).test(page.code),
    )?.code;
    const from = code?.slice(code.search(new RegExp(`export (function|const) ${name}\\b`))) ?? "";
    // The first form after its name is its own.
    const at = from.search(/<(Form|PersonButton)\s/);
    expect(tagAround(from, at + 20).given, name).toMatch(/\bask=/);
  }
});

/** Whether the form inside a component that is given an action by name asks before it. */
function componentAsks(name: string, prop: string) {
  const home = pages.find(({ code }) => new RegExp(`export function ${name}\\b`).test(code));
  const at = home?.code.indexOf(`act={${prop}}`) ?? -1;
  return !!home && at >= 0 && /\bask=/.test(tagAround(home.code, at).given);
}

test("no screen tells anyone to load it again: it does that by itself", () => {
  const words = /reload|refresh (this|the) page|open (this page|it) again to|load this page/i;
  const asked = globSync("src/app/**/*.{ts,tsx}").flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => words.test(line) && !/^\s*(\/\/|\/?\*)/.test(line))
      .map((line) => `${file}: ${line.trim()}`),
  );
  expect(asked).toEqual([]);
});
