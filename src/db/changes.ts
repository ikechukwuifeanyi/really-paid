import { Client } from "pg";
import { setting } from "../config.ts";

type Hear = () => void;
type State = {
  /** Who listens, and when the page they stand for was drawn, if it was. */
  hearing: Map<Hear, number | undefined>;
  client?: Client | undefined;
  wait: number;
  /** When something last changed. Before we listened anything may have, so then it is that moment. */
  changed: number;
  leaving?: NodeJS.Timeout | undefined;
};
// The framework bundles pages apart, so a plain variable would exist more than once.
const shared = globalThis as typeof globalThis & { reallyPaidChanges?: State };
shared.reallyPaidChanges ??= { hearing: new Map(), wait: 1000, changed: Number.POSITIVE_INFINITY };
const state = shared.reallyPaidChanges;

/** Someone who goes to another screen is back in a moment, and the line is still there for them. */
const LINGER = 60_000;

const all = () => {
  state.changed = Date.now();
  for (const hear of state.hearing.keys()) hear();
};

/** One connection that listens for the whole program, however many pages are open. */
async function listen(url: string) {
  if (state.client) return;
  const client = new Client({ connectionString: url, keepAlive: true });
  state.client = client;
  let over = false;
  const lost = () => {
    if (over) return;
    over = true;
    state.client = undefined;
    state.changed = Number.POSITIVE_INFINITY;
    client.end().catch(() => {});
    if (!state.hearing.size) return;
    setTimeout(() => state.hearing.size && void listen(url), state.wait).unref();
    state.wait = Math.min(state.wait * 2, 30_000);
  };
  client.on("error", lost);
  client.on("end", lost);
  client.on("notification", all);
  try {
    await client.connect();
    await client.query("LISTEN really_paid_changed");
    // What happened while nobody listened was not heard, so after a break every page asks again.
    // So does one that was drawn before we listened.
    const broke = state.wait > 1000;
    state.wait = 1000;
    state.changed = Date.now();
    for (const [hear, drawn] of state.hearing) if (broke || drawn !== undefined) hear();
  } catch {
    lost();
  }
}

/**
 * Calls `hear` after each change that a page could show, and at once if there was one after the page was
 * `drawn`. Returns how to stop.
 */
export function onChange(
  hear: Hear,
  {
    drawn,
    url = setting("DATABASE_URL"),
    linger = LINGER,
  }: { drawn?: number | undefined; url?: string; linger?: number } = {},
): () => void {
  clearTimeout(state.leaving);
  state.hearing.set(hear, drawn);
  // Without a line yet, it hears as soon as there is one.
  if (drawn !== undefined && Number.isFinite(state.changed) && state.changed >= drawn) hear();
  void listen(url);
  return () => {
    state.hearing.delete(hear);
    if (state.hearing.size) return;
    clearTimeout(state.leaving);
    state.leaving = setTimeout(() => {
      if (!state.hearing.size) void state.client?.end().catch(() => {});
    }, linger).unref();
  };
}
