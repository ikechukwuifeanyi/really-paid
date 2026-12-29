"use client";

import { type ReactNode, useActionState, useEffect, useRef, useState } from "react";
import type { KeyAsked } from "../connections/contract.ts";
import type { FormState } from "./actions.ts";
import { Copy } from "./ui/copy.tsx";
import { Modal, useDone } from "./ui/modal.tsx";
import { say } from "./ui/toast.tsx";

export type Act = (state: FormState, form: FormData) => Promise<FormState>;

/** The server sends people to another screen by failing in this way. To a door means it was refused. */
const sentOn = (error: unknown) => {
  const { digest } = (error ?? {}) as { digest?: unknown };
  return (
    typeof digest === "string" &&
    digest.startsWith("NEXT_REDIRECT") &&
    !/;\/(sign-in|not-allowed);/.test(digest)
  );
};

/**
 * Runs the action, then says that it was done and closes the pop-up around the form. On the server
 * it is the action itself, so that a form can be sent before its script has loaded.
 */
function useAct(act: Act, said: string | undefined, answered: (next?: FormState) => void) {
  const done = useDone();
  const finish = () => {
    done();
    if (said) say(said);
  };
  const run: Act = async (state, form) => {
    let next: FormState;
    try {
      next = await act(state, form);
    } catch (error) {
      answered();
      if (sentOn(error)) finish();
      throw error;
    }
    answered(next);
    if (!next.problem && !next.shown) finish();
    return next;
  };
  return useActionState(typeof window === "undefined" ? act : run, {});
}

export const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="problem">
    {children}
  </p>
);

/** What a person is asked before it is done: what will happen, in words, and a way back. */
export type Ask = {
  title: string;
  about: ReactNode;
  /** On the button that does it, when it says more than the first one. */
  sure?: string;
  /** It takes something away. */
  risky?: boolean;
};

/** The two answers. "Go back" comes first, so that pressing on without reading changes nothing. */
function Answers({ sure, risky, busy, waiting }: Omit<Ask, "title" | "about"> & Going) {
  const close = useDone();
  return (
    <div className="back-or-on">
      <button type="button" className="quiet" onClick={close}>
        Go back
      </button>
      <button type="submit" className={risky ? "danger" : "main"} disabled={waiting}>
        {waiting ? busy : sure}
      </button>
    </div>
  );
}
type Going = { busy: string; waiting: boolean };

/** A form that keeps what was typed, says what went wrong, and works before its script has loaded. */
export function Form({
  act,
  button,
  busy,
  children,
  look,
  said,
  press,
  ask,
  entered,
}: {
  act: Act;
  button: ReactNode;
  busy: string;
  children?: ReactNode | ((state: FormState) => ReactNode);
  /** Without it the button is the main one, under the form. With it, the form is only a button. */
  look?: "quiet" | "bare" | "bare square" | "main" | "switch";
  /** What to say once it is done, when the screen that follows doesn't make it plain. */
  said?: string;
  /** What else the button says of itself, for those who can't see it. */
  press?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  /** Asked before it is sent, however it is sent. Which actions need it: tests/asking-first.test.ts. */
  ask?: Ask | undefined;
  /** Someone is in it now, by finger or by key. */
  entered?: () => void;
}) {
  const box = useRef<HTMLFormElement>(null);
  const wrong = useRef(false);
  const question = () => box.current?.querySelector("dialog[open]");
  const [state, submit, waiting] = useAct(act, said, (next) => {
    wrong.current = !!next?.problem;
    (question() as HTMLDialogElement | null)?.close();
  });
  return (
    <form
      ref={box}
      action={submit}
      className={look ? "inline" : "stack"}
      onFocus={entered}
      // Every sent form is emptied. After a mistake, what was typed is still needed.
      onReset={(event) => wrong.current && event.preventDefault()}
      onSubmit={(event) => {
        // The Enter key sends a form past its button, so there the question is opened instead.
        if (!ask || question()) return;
        event.preventDefault();
        box.current?.querySelector<HTMLButtonElement>("button[aria-haspopup=dialog]")?.click();
      }}
    >
      {typeof children === "function" ? children(state) : children}
      {ask ? (
        <Modal
          open={waiting ? busy : button}
          look={look ?? "main"}
          title={ask.title}
          about={ask.about}
          press={{ disabled: waiting, ...press }}
          before={(pressed) => pressed.form?.reportValidity() ?? true}
        >
          <Answers
            {...{ busy, waiting }}
            sure={ask.sure ?? (typeof button === "string" ? button : "Yes, do it")}
            risky={ask.risky ?? false}
          />
        </Modal>
      ) : (
        <button type="submit" className={look ?? "main"} disabled={waiting} {...press}>
          {waiting ? busy : button}
        </button>
      )}
      {state.problem && <Problem>{state.problem}</Problem>}
      {state.shown && (
        <div role="status" className="shown-once">
          <p>{state.shown.note}</p>
          <output>{state.shown.text}</output>
          <Copy text={state.shown.text} />
        </div>
      )}
    </form>
  );
}

export function Box({
  label,
  hint,
  ...input
}: { label: string; hint?: string; name: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label>
      {label}
      {hint && <small>{hint}</small>}
      <input {...input} required={input.required ?? true} />
    </label>
  );
}

/** What a provider gave the owner. One that is already saved is never shown, only replaced. */
export const KeyBoxes = ({ asked, saved }: { asked: KeyAsked[]; saved: string[] }) =>
  asked.map(({ name, label, hint, opens, plain, optional, choices, file }) => {
    const held = saved.includes(name);
    const required = !opens && !optional && !held;
    if (choices)
      return (
        <label key={name}>
          {label}
          <small>{hint}</small>
          <select name={`key-${name}`} defaultValue="" required={required}>
            <option value="" disabled={!held}>
              {held ? "As it is saved" : "Choose one"}
            </option>
            {choices.map((one) => (
              <option key={one.value} value={one.value}>
                {one.label}
              </option>
            ))}
          </select>
        </label>
      );
    return (
      <Box
        key={name}
        label={label}
        hint={held ? `${hint} One is saved. Leave this empty to keep it.` : hint}
        name={`key-${name}`}
        {...(file
          ? { type: "file", accept: file }
          : { type: plain ? "text" : "password", autoComplete: "off", maxLength: 2000 })}
        required={required}
      />
    );
  });

const NAME = { label: "Your name", name: "name", autoComplete: "name", maxLength: 80 };
const EMAIL = { label: "Email", name: "email", type: "email", autoComplete: "username" };
const NEW_PASSWORD = {
  label: "Password",
  hint: "At least 12 characters. Three or four words work well.",
  name: "password",
  type: "password",
  autoComplete: "new-password",
  minLength: 12,
  maxLength: 128,
};

/** The installer opens this page with the code after a "#", which browsers never send to a server. */
export function SetUp({ act }: { act: Act }) {
  const [code, setCode] = useState("");
  const [given, setGiven] = useState(false);
  useEffect(() => {
    const [, found] = /^#code=([A-Za-z0-9-]{20,100})$/.exec(location.hash) ?? [];
    if (!found) return;
    setCode(found);
    setGiven(true);
    // Not in the address bar, nor in the browser's history.
    history.replaceState(history.state, "", location.pathname);
  }, []);
  return (
    <Form act={act} button="Set up" busy="Setting up…">
      {(state) => (
        <>
          {given && !state.wrongCode ? (
            <input type="hidden" name="code" value={code} />
          ) : (
            <Box
              label="Setup code"
              hint="The installer showed you this code. It is also saved as SETUP_CODE in the settings file."
              name="code"
              autoComplete="off"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          )}
          <Box {...NAME} defaultValue={state.name} />
          <Box {...EMAIL} defaultValue={state.email} />
          <Box {...NEW_PASSWORD} />
        </>
      )}
    </Form>
  );
}

export const SignIn = ({ act }: { act: Act }) => (
  <Form act={act} button="Sign in" busy="Signing in…">
    {(state) => (
      <>
        <Box {...EMAIL} defaultValue={state.email} />
        <Box label="Password" name="password" type="password" autoComplete="current-password" />
      </>
    )}
  </Form>
);

export const Join = ({ act, code, email }: { act: Act; code: string; email: string | null }) => (
  <Form act={act} button={email ? "Save password" : "Join"} busy="Saving…">
    {(state) => (
      <>
        <input type="hidden" name="code" value={code} />
        {email ? (
          <p>For {email}</p>
        ) : (
          <>
            <Box {...NAME} defaultValue={state.name} />
            <Box {...EMAIL} defaultValue={state.email} />
          </>
        )}
        <Box {...NEW_PASSWORD} />
      </>
    )}
  </Form>
);

export const Invite = ({ act }: { act: Act }) => (
  <Form act={act} button="Make a link" busy="Making…">
    <fieldset>
      <legend>What may this person do?</legend>
      <label className="choice">
        <input type="radio" name="role" value="staff" defaultChecked /> See payments, answer
        questions about them, add orders and match payments to orders
      </label>
      <label className="choice">
        <input type="radio" name="role" value="owner" /> Everything, including staff, bank
        statements and connections
      </label>
    </fieldset>
  </Form>
);

type Change = { act: Act; id: string; change: string; said?: string | undefined };
const About = ({ id, change }: { id: string; change: string }) => (
  <>
    <input type="hidden" name="id" value={id} />
    <input type="hidden" name="change" value={change} />
  </>
);

/** One change to one thing. */
export const PersonButton = ({
  act,
  id,
  change,
  children,
  said,
  ask,
  look = "quiet",
}: Change & { children: ReactNode; ask?: Ask; look?: "quiet" | "bare" | "main" }) => (
  <Form act={act} button={children} busy="Saving…" {...{ look, ask }} {...(said && { said })}>
    <About id={id} change={change} />
  </Form>
);

/** One that is hard to undo, or that others will feel: its last button is red. */
export const AskFirst = ({
  title,
  about,
  sure,
  ...given
}: Change & { children: ReactNode; look?: "quiet" | "bare" } & Omit<Ask, "risky">) => (
  <PersonButton {...given} ask={{ title, about, ...(sure && { sure }), risky: true }} />
);
