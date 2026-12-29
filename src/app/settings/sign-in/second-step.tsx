"use client";

import { useActionState, useEffect, useState } from "react";
import type { FormState } from "../../actions.ts";
import { Box, Form, Problem } from "../../forms.tsx";
import { Copy } from "../../ui/copy.tsx";
import { Modal, useDone } from "../../ui/modal.tsx";
import { say } from "../../ui/toast.tsx";
import type { Begun } from "./actions.ts";

type Act = (state: FormState, form: FormData) => Promise<FormState>;
const PASSWORD = {
  label: "Your password",
  name: "password",
  type: "password",
  autoComplete: "current-password",
};

/** First the password, then the phone, then the codes for when the phone is lost. */
function TurnOn({
  begin,
  finish,
  stay,
}: {
  begin: (state: Begun, form: FormData) => Promise<Begun>;
  finish: Act;
  stay: (open: boolean) => void;
}) {
  const close = useDone();
  const [begun, start, starting] = useActionState(begin, {});
  const [done, setDone] = useState(false);
  // From the square until it is closed, however it is closed. The codes are shown only here.
  useEffect(() => {
    stay(!!begun.square);
    return () => stay(false);
  }, [begun.square, stay]);
  if (done)
    return (
      <div className="stack">
        <div className="shown-once" role="status">
          <p>
            It is on. If you lose your phone, use one of these codes to sign in. Each works once.
            Keep them on paper or in a password manager, not on your phone. You will not see them
            again.
          </p>
          <output className="codes">{begun.codes?.join("\n")}</output>
          <Copy text={begun.codes?.join("\n") ?? ""} />
        </div>
        <button
          type="button"
          className="main"
          onClick={() => {
            close();
            say("The second step is on");
          }}
        >
          I saved them
        </button>
      </div>
    );
  if (!begun.square)
    return (
      <form action={start} className="stack">
        <Box {...PASSWORD} />
        <button type="submit" className="main" disabled={starting}>
          {starting ? "Checking…" : "Continue"}
        </button>
        {begun.problem && <Problem>{begun.problem}</Problem>}
      </form>
    );
  const { size, path } = begun.square;
  return (
    <div className="stack">
      <p>
        Scan this with an app that shows sign-in codes, such as Google Authenticator, Microsoft
        Authenticator or your password manager.
      </p>
      <svg
        className="scan"
        viewBox={`-4 -4 ${size + 8} ${size + 8}`}
        role="img"
        aria-label="A code to scan with your phone"
      >
        <path d={path} />
      </svg>
      <details>
        <summary>I can’t scan it</summary>
        <p className="soft">In the app, choose to type a key, then type this one:</p>
        <p className="shown-once">
          <output>{begun.key}</output>
          <Copy text={begun.key ?? ""} />
        </p>
      </details>
      <Finish finish={finish} done={() => setDone(true)} />
    </div>
  );
}

/** Its own form, because the pop-up must stay open for the spare codes. */
function Finish({ finish, done }: { finish: Act; done: () => void }) {
  const [state, submit, busy] = useActionState(async (was: FormState, form: FormData) => {
    const next = await finish(was, form);
    if (!next.problem) done();
    return next;
  }, {});
  return (
    <form action={submit} className="stack">
      <Box
        label="The code you see now"
        hint="Six numbers. After this, we ask for a code each time you sign in. We also sign you out on your other devices."
        name="code"
        autoComplete="one-time-code"
        inputMode="numeric"
        maxLength={10}
      />
      <button type="submit" className="main" disabled={busy}>
        {busy ? "Checking…" : "Turn it on"}
      </button>
      {state.problem && <Problem>{state.problem}</Problem>}
    </form>
  );
}

export function SecondStep({
  on,
  begin,
  finish,
  codes,
  off,
}: {
  on: boolean;
  begin: (state: Begun, form: FormData) => Promise<Begun>;
  finish: Act;
  codes: Act;
  off: Act;
}) {
  // The screen behind says "on" as soon as it is, and the pop-up with the codes must outlive that.
  const [showing, setShowing] = useState(false);
  if (!on || showing)
    return (
      <Modal
        look="main"
        open="Turn it on"
        title="A second step at sign-in"
        about="If someone steals your password, they still can’t get in without your phone."
      >
        <TurnOn begin={begin} finish={finish} stay={setShowing} />
      </Modal>
    );
  return (
    <>
      <Modal
        open="New spare codes"
        title="Make new spare codes?"
        about="Your old codes will stop working."
      >
        <Form act={codes} button="Make new codes" busy="Making…">
          <Box {...PASSWORD} />
        </Form>
      </Modal>
      <Modal
        open="Turn it off"
        title="Turn off the second step?"
        about="Anyone who knows your password can then get in."
      >
        <Form act={off} button="Turn it off" busy="Saving…" said="The second step is off">
          <Box {...PASSWORD} />
        </Form>
      </Modal>
    </>
  );
}
