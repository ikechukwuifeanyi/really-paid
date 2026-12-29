import { PgBoss } from "pg-boss";
import { sortChats } from "../db/chats.ts";
import { openKeys } from "../db/keys.ts";
import { matchNamed } from "../db/matches.ts";
import { database } from "../db/pool.ts";
import { CONNECTORS } from "../receiving/connectors.ts";
import { type LookupDesk, lookUp, lookUpDue } from "../receiving/lookup.ts";
import { readMailbox, readMailboxesDue } from "../receiving/mailbox.ts";
import { type Desk, readNotice, sweep } from "../receiving/receive.ts";
import { checkReleaseDue } from "../receiving/release.ts";
import { sendDue } from "../sending/send.ts";
import { tell } from "../telling/tell.ts";
import { READ_NOTICE, SELF_CHECK } from "./queues.ts";

// The framework bundles the start-up file and the pages apart, so a plain variable would exist twice.
type State = {
  boss?: PgBoss | undefined;
  asking?: NodeJS.Timeout | undefined;
  sweeping?: NodeJS.Timeout | undefined;
  look?: (() => Promise<unknown>) | undefined;
  alert?: (() => Promise<unknown>) | undefined;
  ask?: ((connection?: string) => Promise<unknown>) | undefined;
  send?: ((now?: string) => Promise<unknown>) | undefined;
  checked: boolean;
  /** Changes when the worker is stopped, so that an attempt still waiting knows to give up. */
  turn?: symbol | undefined;
};
const shared = globalThis as typeof globalThis & { reallyPaidWorker?: State };
shared.reallyPaidWorker ??= { checked: false };
const state = shared.reallyPaidWorker;

/** True once a job has gone through the database and come back. */
export const workerReady = () => state.checked;

const LONGEST_WAIT = 5000;

/**
 * Tries until it works. After a power cut the program can be back before its database, and nobody
 * is there to start it again. Until then /readyz says no.
 */
export async function keepStarting(...given: Parameters<typeof startWorker>): Promise<void> {
  const turn = Symbol("turn");
  state.turn = turn;
  let said: string | undefined;
  for (let wait = 500; state.turn === turn; wait = Math.min(wait * 2, LONGEST_WAIT)) {
    try {
      return await startWorker(...given);
    } catch (error) {
      const { code = "unknown" } = error as { code?: string };
      // Once for each reason, or a long outage would fill the log.
      if (code !== said) console.error(JSON.stringify({ event: "worker.waiting", code }));
      said = code;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

export async function startWorker(
  databaseUrl: string,
  master: () => string,
  given: Pick<Desk, "pool" | "connectors"> & Partial<LookupDesk> = {
    pool: database(),
    connectors: CONNECTORS,
  },
): Promise<void> {
  if (state.boss) return;
  const desk: LookupDesk = { secrets: (id) => openKeys(given.pool, master, id), ...given };
  const boss = new PgBoss({ connectionString: databaseUrl, migrate: false, max: 3 });
  state.boss = boss;
  boss.on("error", (error: Error & { code?: string }) =>
    console.error(JSON.stringify({ event: "worker.error", code: error.code ?? error.name })),
  );
  try {
    await boss.start();
    // On a busy day messages come faster than one at a time, which is how the queue hands them out.
    const pace = { batchSize: 100, burstWhenBatchFull: true, pollingIntervalSeconds: 1 };
    await boss.work<{ id: string }>(READ_NOTICE, pace, async (jobs) => {
      let trouble: unknown;
      // One that fails does not hold up the others. All are tried again, and a read one is skipped.
      for (const { data } of jobs)
        await readNotice(desk, data.id).catch((error) => {
          trouble = error;
        });
      if (trouble) throw trouble;
    });
  } catch (error) {
    state.boss = undefined; // or the next try would think it had already started
    await boss.stop({ graceful: false }).catch(() => {});
    throw error;
  }
  // The queue is only a nudge. What was saved and never read is found here, whatever happened to it.
  const failed = (event: string) => (error: Error & { code?: string }) =>
    console.error(JSON.stringify({ event, code: error.code ?? error.name }));
  const look = () => sweep(desk).catch(failed("sweep.error"));
  const sort = () => sortChats(given.pool).catch(failed("chats.error"));
  // One at a time: a provider can take minutes, and the next minute must not start a second round.
  const inTurn = (work: (connection?: string) => Promise<unknown>, event: string) => {
    let asking: Promise<unknown> = Promise.resolve();
    let queued = false;
    return (connection?: string) => {
      if (queued && !connection) return asking;
      queued = true;
      asking = asking
        .then(() => work(connection))
        .catch(failed(event))
        .finally(() => {
          queued = false;
        });
      return asking;
    };
  };
  const askProviders = inTurn((id) => (id ? lookUp(desk, id) : lookUpDue(desk)), "lookup.error");
  const openMailboxes = inTurn(
    (id) => (id ? readMailbox(desk, id) : readMailboxesDue(desk)),
    "mailbox.error",
  );
  // Each leaves alone what is the other's. A slow provider must not hold up a bank's alerts.
  const ask = (connection?: string) =>
    Promise.all([askProviders(connection), openMailboxes(connection)]);
  // Kept while the program runs, and never written down.
  const passes = new Map();
  // An order that is approved while others go out is taken in the same round, or right after it.
  const send = inTurn(() => sendDue({ ...desk, passes }), "sending.error");
  const match = () => matchNamed(given.pool).catch(failed("matching.error"));
  const news = () => checkReleaseDue(given.pool).catch(failed("release.error"));
  let telling = false;
  // One round at a time: a mail server can take its time.
  const alert = async () => {
    if (telling) return;
    telling = true;
    await tell(given.pool, master)
      .catch(failed("alerts.error"))
      .finally(() => {
        telling = false;
      });
  };
  state.look = look;
  state.alert = alert;
  state.ask = ask;
  state.send = send;
  void look().then(match);
  void sort();
  void ask();
  void send();
  state.sweeping = setInterval(() => {
    void look().then(match).then(alert);
    void sort();
    void ask();
    void send();
    void news();
  }, 60_000);
  state.sweeping.unref();
  if (await selfCheck(boss)) return;
  state.asking = setInterval(() => selfCheck(boss), 1000);
  state.asking.unref();
}

/**
 * Put in a job, then collect it at once. During an update the old copy still runs, and a check that
 * waited its turn could lose every job to it. The update would then never finish.
 */
async function selfCheck(boss: PgBoss): Promise<boolean> {
  try {
    await boss.send(SELF_CHECK, {});
    const [job] = await boss.fetch(SELF_CHECK);
    if (!job) return false;
    await boss.complete(SELF_CHECK, job.id);
    state.checked = true;
    clearInterval(state.asking);
    return true;
  } catch (error) {
    const { code, name } = error as Error & { code?: string };
    console.error(JSON.stringify({ event: "worker.error", code: code ?? name }));
    return false;
  }
}

export async function nudge(id: string): Promise<void> {
  await state.boss?.send(READ_NOTICE, { id });
}

/** Reads what is waiting now, instead of at the next minute. */
export const readWaiting = () => void state.look?.();

/** Sends what waits to be told now. */
export const alertNow = () => void state.alert?.();

/** Asks one provider, or opens one mailbox, now. */
export const lookNow = (connection: string) => void state.ask?.(connection);

/** Sends approved orders on now. */
export const sendNow = () => void state.send?.("now");

export async function stopWorker(): Promise<void> {
  state.turn = undefined;
  state.look = undefined;
  state.alert = undefined;
  state.ask = undefined;
  state.send = undefined;
  clearInterval(state.sweeping);
  clearInterval(state.asking);
  await state.boss?.stop();
  state.boss = undefined;
  state.checked = false;
}
