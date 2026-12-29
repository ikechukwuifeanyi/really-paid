/** What has really happened in a copy since it was set up. None of these can become untrue again. */
export type Happened = {
  connected: boolean;
  paid: boolean;
  ordered: boolean;
  matched: boolean;
  priced: boolean;
  invited: boolean;
};

/** Each needs the ones before it: money can't arrive before something is connected. */
export const FIRST_STEPS = ["connected", "paid", "ordered", "matched"] as const;
/** Useful, but a shop can work without them, so they never keep the guide on the screen. */
export const EXTRA_STEPS = ["priced", "invited"] as const;
export type Step = (typeof FIRST_STEPS)[number] | (typeof EXTRA_STEPS)[number];

/** Where a new copy stands, or undefined once it has done the whole job for one order. */
export function starting(happened: Happened) {
  const next = FIRST_STEPS.find((step) => !happened[step]);
  if (!next) return undefined;
  return {
    next,
    done: FIRST_STEPS.filter((step) => happened[step]),
    extras: EXTRA_STEPS.filter((step) => !happened[step]),
  };
}
