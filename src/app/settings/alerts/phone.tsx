"use client";

import { useEffect, useState, useTransition } from "react";
import type { Act } from "../../forms.tsx";

type State = "asking" | "no" | "install" | "denied" | "off" | "on";
const device = () => {
  const said = navigator.userAgent;
  const [, name = "This browser"] =
    [
      [/iPhone/, "iPhone"],
      [/iPad/, "iPad"],
      [/Android/, "Android phone"],
      [/Windows/, "Windows computer"],
      [/Mac/, "Mac"],
      [/Linux/, "Linux computer"],
    ].find(([sign]) => (sign as RegExp).test(said)) ?? [];
  return name as string;
};
const markOf = async (place: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(place)))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

/** Some browsers never answer when their maker's service can't be reached. */
const soon = <T,>(work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, fail) => setTimeout(() => fail(new Error("too slow")), 20_000)),
  ]);

/** Turns alerts on for the phone in your hand. The browser asks once more, and only after a press. */
export function ThisPhone({
  act,
  publicKey,
  marks,
}: {
  act: Act;
  publicKey: string;
  marks: string[];
}) {
  const [state, setState] = useState<State>("asking");
  const [everything, setEverything] = useState(true);
  const [problem, setProblem] = useState<string>();
  const [busy, start] = useTransition();
  const all = marks.join(" ");
  const [round, setRound] = useState(0);
  // Allowed again in the browser's own settings, this notices it.
  useEffect(() => {
    const look = () => setRound((n) => n + 1);
    let allowed: PermissionStatus | undefined;
    navigator.permissions
      ?.query({ name: "notifications" })
      .then((status) => {
        allowed = status;
        status.addEventListener("change", look);
      })
      .catch(() => {});
    window.addEventListener("focus", look);
    return () => {
      allowed?.removeEventListener("change", look);
      window.removeEventListener("focus", look);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round asks the browser again
  useEffect(() => {
    void (async () => {
      if (!("serviceWorker" in navigator && "PushManager" in window)) {
        // On an iPhone it is there only once the app is on the first screen.
        return setState(/iPhone|iPad/.test(navigator.userAgent) ? "install" : "no");
      }
      if (Notification.permission === "denied") return setState("denied");
      const known = await navigator.serviceWorker.getRegistration("/alerts.js");
      const phone = await known?.pushManager.getSubscription();
      setState(phone && all.includes(await markOf(phone.endpoint)) ? "on" : "off");
    })().catch(() => setState("no"));
  }, [all, round]);

  const turnOn = () =>
    start(async () => {
      setProblem(undefined);
      try {
        if ((await Notification.requestPermission()) !== "granted")
          return setState(Notification.permission === "denied" ? "denied" : "off");
        const worker = await navigator.serviceWorker.register("/alerts.js");
        await soon(navigator.serviceWorker.ready);
        const old = await worker.pushManager.getSubscription();
        await old?.unsubscribe(); // it may belong to an earlier copy or key
        const phone = await soon(
          worker.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: publicKey,
          }),
        );
        const form = new FormData();
        form.set("phone", JSON.stringify(phone));
        form.set("label", device());
        form.set("everything", everything ? "yes" : "no");
        const said = await act({}, form);
        if (said.problem) setProblem(said.problem);
      } catch {
        setProblem(
          "This browser could not turn on alerts. Check its settings, or try another browser.",
        );
      }
    });

  if (state === "asking") return <p className="soft">Asking this browser…</p>;
  if (state === "no")
    return (
      <p>This browser can't show alerts. Open Really Paid in Chrome, Edge, Firefox or Safari.</p>
    );
  if (state === "install")
    return (
      <p>
        On an iPhone or iPad, press Share, then “Add to Home Screen”. Open Really Paid from there,
        then turn on alerts here.
      </p>
    );
  if (state === "denied")
    return (
      <p>
        This browser blocks alerts from Really Paid. Allow them in the browser's settings for this
        site, then turn them on here.
      </p>
    );
  return (
    <div className="stack">
      {state === "on" && <p>Alerts are on. To change what you get, turn them on again.</p>}
      <label className="choice">
        <input
          type="checkbox"
          checked={everything}
          onChange={(event) => setEverything(event.target.checked)}
        />{" "}
        Also tell me about new orders and questions, not only problems
      </label>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <button
        type="button"
        className={state === "on" ? "quiet" : "main"}
        disabled={busy}
        onClick={turnOn}
      >
        {busy ? "Turning on…" : state === "on" ? "Turn on again" : "Turn on for this device"}
      </button>
    </div>
  );
}
