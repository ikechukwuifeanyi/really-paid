"use client";

import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  GripHorizontal,
  PanelLeft,
  PanelRight,
  PictureInPicture2,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { LONGEST_QUESTION } from "../../core/asking.ts";
import type { Reply } from "../ask/route.ts";
import { Coin } from "../ui/coin.tsx";
import { Reads } from "../ui/drawings.tsx";
import { type Dock, inside, type Place, type Spot, writePlace } from "./place.ts";
import { suggest } from "./suggestions.ts";
import { readTalk, type Turn, writeTalk } from "./talk.ts";

const Opened = createContext<{ open: boolean; toggle: () => void }>({
  open: false,
  toggle: () => {},
});

/** In the bar of every screen. */
export function Ask() {
  const { open, toggle } = useContext(Opened);
  return (
    <button
      type="button"
      id="ask"
      className="quiet"
      aria-expanded={open}
      aria-controls="copilot"
      aria-keyshortcuts="Control+K Meta+K"
      title="Ask AI (Ctrl K)"
      onClick={toggle}
    >
      <Sparkles size={20} aria-hidden="true" />
      <span>Ask AI</span>
    </button>
  );
}

const SMALL = "(max-width: 47.99rem)";
const DOCKING: [Dock, string, typeof PanelLeft][] = [
  ["left", "Dock at the left", PanelLeft],
  ["float", "Undock", PictureInPicture2],
  ["right", "Dock at the right", PanelRight],
];
const STEP = 24;
const FAR = 100_000;
const [TALK, SPOT] = ["copilot-talk", "copilot-spot"];
/** The person this screen is for. Screens before signing in are for nobody. */
const whose = () => document.querySelector<HTMLElement>(".app")?.dataset.who;
/** This tab's own memory. It ends with the tab. Some browsers refuse it, and then nothing is kept. */
const keep = (name: string, text?: string) => {
  try {
    if (text === undefined) sessionStorage.removeItem(name);
    else sessionStorage.setItem(name, text);
  } catch {}
};
const kept = (name: string) => {
  try {
    return sessionStorage.getItem(name);
  } catch {
    return null;
  }
};

/**
 * The panel that answers questions, beside every screen. It lives outside the screens, so it stays as
 * it is while someone follows its links. What was said stays in this tab, also when the page is loaded
 * again, until the tab is closed, someone signs out, or a day has passed.
 */
export function Copilot({ place: first, children }: { place: Place; children: ReactNode }) {
  const at = usePathname();
  const [place, setPlace] = useState(first);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [words, setWords] = useState("");
  const panel = useRef<HTMLElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const spot = useRef<Spot>({ x: FAR, y: FAR });
  const going = useRef<AbortController>(null);
  const called = useRef(false);
  const owner = useRef<string>(undefined);
  /** When this page was loaded. Answers from before it may have changed since. */
  const [since, setSince] = useState(0);
  const { dock, open } = place;
  const waiting = turns.at(-1) && !turns.at(-1)?.reply && !turns.at(-1)?.lost;

  const move = useCallback((next: Partial<Place>) => {
    setPlace((was) => {
      const now = { ...was, ...next };
      const safe = location.protocol === "https:" ? "; secure" : "";
      // biome-ignore lint/suspicious/noDocumentCookie: the newer way is missing in some phones
      document.cookie = `copilot=${writePlace(now)}; path=/; max-age=31536000; samesite=lax${safe}`;
      return now;
    });
  }, []);
  const close = useCallback(() => {
    move({ open: false });
    // The screen behind is still locked on a phone, and what is locked can't have the focus.
    document.querySelector(".app")?.removeAttribute("inert");
    document.getElementById("ask")?.focus();
  }, [move]);
  const show = useCallback(() => {
    called.current = true;
    move({ open: true });
    box.current?.focus();
  }, [move]);
  // Only once it is on the screen can it have the focus, and only if someone just asked for it.
  useEffect(() => {
    if (open && called.current) box.current?.focus();
    called.current = false;
  }, [open]);

  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey)
        return;
      if (!document.getElementById("ask") || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (panel.current?.contains(document.activeElement)) close();
      else show();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close, show]);

  // Another person may sign in at this screen, and must not read what the last one asked. Otherwise a
  // page that was loaded again goes on where it was.
  useEffect(() => {
    const who = /^\/(?:sign-in|join|setup)/.test(at) ? "" : whose();
    if (who === undefined || who === owner.current) return;
    going.current?.abort();
    const now = Date.now();
    const before = readTalk(kept(TALK), who, now);
    if (!owner.current) {
      const [, x, y] = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(kept(SPOT) ?? "") ?? [];
      if (x && y) spot.current = { x: Number(x), y: Number(y) };
    }
    owner.current = who;
    setSince(now);
    setTurns(before.turns);
    setWords(before.words);
  }, [at]);
  useEffect(() => {
    if (owner.current === undefined) return;
    if (owner.current && (turns.length || words))
      keep(TALK, writeTalk(owner.current, { turns, words }));
    else keep(TALK);
  }, [turns, words]);

  // On a phone it covers the screen, so what is behind it can't be reached, and a new screen closes it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each screen brings its own frame
  useEffect(() => {
    const small = matchMedia(SMALL);
    const cover = () =>
      document.querySelector(".app")?.toggleAttribute("inert", open && small.matches);
    cover();
    small.addEventListener("change", cover);
    return () => small.removeEventListener("change", cover);
  }, [open, at]);
  const seen = useRef(at);
  useEffect(() => {
    if (seen.current !== at && matchMedia(SMALL).matches) move({ open: false });
    seen.current = at;
  }, [at, move]);

  const put = useCallback((wanted: Spot) => {
    const it = panel.current;
    if (!it) return;
    const { width, height } = it.getBoundingClientRect();
    spot.current = inside(wanted, { x: width, y: height }, { x: innerWidth, y: innerHeight });
    it.style.setProperty("--x", `${spot.current.x}px`);
    it.style.setProperty("--y", `${spot.current.y}px`);
    keep(SPOT, `${spot.current.x},${spot.current.y}`);
  }, []);
  useEffect(() => {
    if (!open || dock !== "float") return;
    const stay = () => put(spot.current);
    stay();
    window.addEventListener("resize", stay);
    return () => window.removeEventListener("resize", stay);
  }, [open, dock, put]);

  const drag = (event: PointerEvent<HTMLButtonElement>) => {
    const { x, y } = spot.current;
    const [fromX, fromY] = [event.clientX, event.clientY];
    const grip = event.currentTarget;
    grip.setPointerCapture(event.pointerId);
    const follow = (now: globalThis.PointerEvent) =>
      put({ x: x + now.clientX - fromX, y: y + now.clientY - fromY });
    const drop = (now: globalThis.PointerEvent) => {
      grip.removeEventListener("pointermove", follow);
      // Pushed against a side of the window, it docks there.
      if (now.clientX < 12) move({ dock: "left" });
      if (now.clientX > innerWidth - 12) move({ dock: "right" });
    };
    grip.addEventListener("pointermove", follow);
    grip.addEventListener("lostpointercapture", drop as EventListener, { once: true });
  };
  const nudge = (event: KeyboardEvent) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      event.key
    ];
    if (!by) return;
    event.preventDefault();
    const [x = 0, y = 0] = by;
    put({ x: spot.current.x + x * STEP, y: spot.current.y + y * STEP });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new answer, or another place, is what moves it
  useEffect(() => {
    log.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [turns, dock, open]);

  async function ask(question: string) {
    const said = question.trim();
    if (!said || waiting) return;
    const id = Date.now();
    setTurns((all) => [...all, { id, ask: said }]);
    setWords("");
    box.current?.focus();
    const stop = new AbortController();
    going.current = stop;
    const finish = (end: Partial<Turn>) =>
      setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, ...end } : turn)));
    try {
      const answer = await fetch("/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: said, at }),
        signal: stop.signal,
      });
      // Signed out in the meantime: the sign-in page comes back instead of an answer.
      if (answer.redirected) return location.assign("/sign-in");
      if (!answer.ok) throw new Error("no answer");
      finish({ reply: (await answer.json()) as Reply });
    } catch {
      if (!stop.signal.aborted) finish({ lost: true });
    }
  }
  const last = turns.at(-1);
  const offers = turns.length ? (last?.reply?.next ?? []) : suggest(at);

  return (
    <Opened value={{ open, toggle: open ? close : show }}>
      <div className={`stage ${open ? dock : "shut"}`}>
        <div className="frame">{children}</div>
        <aside
          id="copilot"
          ref={panel}
          className="copilot"
          aria-label="Ask AI"
          hidden={!open}
          onKeyDown={(event) => {
            if (event.key === "Escape") close();
          }}
        >
          <header>
            <h2>Ask AI</h2>
            {dock === "float" && (
              <button
                type="button"
                className="bare square grip"
                aria-label="Move it: drag, or use the arrow keys"
                title="Move it: drag, or use the arrow keys"
                onPointerDown={drag}
                onKeyDown={nudge}
              >
                <GripHorizontal size={18} aria-hidden="true" />
              </button>
            )}
            {turns.length > 0 && (
              <button
                type="button"
                className="bare square"
                aria-label="Start again"
                title="Start again"
                onClick={() => {
                  going.current?.abort();
                  setTurns([]);
                  box.current?.focus();
                }}
              >
                <RotateCcw size={18} aria-hidden="true" />
              </button>
            )}
            <div className="docking">
              {DOCKING.map(([to, name, Icon]) => (
                <button
                  key={to}
                  type="button"
                  className="bare square"
                  aria-label={name}
                  title={name}
                  aria-pressed={dock === to}
                  onClick={() => move({ dock: to })}
                >
                  <Icon size={18} aria-hidden="true" />
                </button>
              ))}
            </div>
            <button type="button" className="bare square" aria-label="Close" onClick={close}>
              <X size={20} aria-hidden="true" />
            </button>
          </header>
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link is a click too */}
          <div
            className="talk"
            ref={log}
            role="log"
            aria-label="Questions and answers"
            onClick={(event) => {
              // The link may lead to another place on the same screen, which is behind this on a phone.
              if ((event.target as Element).closest("a") && matchMedia(SMALL).matches)
                move({ open: false });
            }}
          >
            {turns.length === 0 && (
              <div className="hello">
                <Reads />
                <p className="big">What do you want to know?</p>
                <p>
                  I find payments and orders, and show you where they are. I can't change anything.
                </p>
              </div>
            )}
            {turns.map(({ id, ask: said, reply, lost }) => (
              <div key={id} className="turn">
                <p className="asked">
                  <span className="unseen">You asked: </span>
                  {said}
                </p>
                {reply && <Told reply={reply} />}
                {reply && id < since && (
                  <p className="soft by">
                    Answered at{" "}
                    {new Date(id).toLocaleTimeString("en-GB", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    . Ask again to see what has changed.
                  </p>
                )}
                {lost && (
                  <p className="problem">I couldn't get an answer. Check your connection.</p>
                )}
                {!reply && !lost && (
                  <p className="soft thinking">
                    <span>Looking it up…</span>
                    <button
                      type="button"
                      className="bare"
                      onClick={() => {
                        going.current?.abort();
                        setTurns((all) => all.filter((turn) => turn.id !== id));
                        setWords(said);
                        box.current?.focus();
                      }}
                    >
                      Stop
                    </button>
                  </p>
                )}
              </div>
            ))}
            {offers.length > 0 && !waiting && (
              <ul
                className={turns.length ? "offers" : "offers first"}
                aria-label="Questions you can ask"
              >
                {offers.map((one) => (
                  <li key={one}>
                    <button type="button" onClick={() => ask(one)}>
                      {one}
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <form
            className="composer"
            onSubmit={(event) => {
              event.preventDefault();
              ask(words);
            }}
          >
            <textarea
              ref={box}
              rows={1}
              value={words}
              maxLength={LONGEST_QUESTION}
              aria-label="Your question"
              placeholder="Ask a question"
              onChange={(event) => setWords(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                ask(words);
              }}
            />
            <button type="submit" aria-label="Ask it" disabled={waiting || !words.trim()}>
              <ArrowUp size={18} strokeWidth={2.5} aria-hidden="true" />
            </button>
          </form>
          <p className="small-print">Answers come from your own records.</p>
        </aside>
      </div>
    </Opened>
  );
}

const Told = ({ reply: { say, rows = [], go, ai } }: { reply: Reply }) => (
  <div className="told">
    {say.map((words) => (
      <p key={words}>{words}</p>
    ))}
    {rows.length > 0 && (
      <ul>
        {rows.map(({ to, name, about, worth, word, tone }) => (
          <li key={to}>
            {word && (
              <Coin
                fill={tone === "confirmed" ? "full" : tone === "reported" ? "half" : "open"}
                tone={tone ?? "soft"}
              />
            )}
            <Link href={to}>
              <strong>{name}</strong>
              {about && <small>{about}</small>}
            </Link>
            {worth && (
              <span className="worth">
                <strong>{worth}</strong>
                {word && <small className={`word ${tone ?? ""}`}>{word}</small>}
              </span>
            )}
          </li>
        ))}
      </ul>
    )}
    {go && (
      <Link className="go" href={go.to}>
        {go.name} <ArrowRight size={16} aria-hidden="true" />
      </Link>
    )}
    {ai && (
      <p className="soft by">AI worked out what you meant. The answer is from your records.</p>
    )}
  </div>
);
