/** Nigeria is an hour ahead of UTC all year. A time without a zone is read as Nigerian. */
const LAGOS = 60;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const TIME = String.raw`(?:[T\s,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(AM|PM)?\s*(Z|[+-]\d{2}:?\d{2})?)?`;
const YEAR_FIRST = new RegExp(`^(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})${TIME}$`);
const NUMBERS = new RegExp(`^(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4}|\\d{2})${TIME}$`);
const DAY_MONTH = new RegExp(`^(\\d{1,2})[-/\\s]+([A-Z]{3,9})[-/\\s,]+(\\d{4}|\\d{2})${TIME}$`);
const MONTH_DAY = new RegExp(`^([A-Z]{3,9})\\s+(\\d{1,2}),?\\s+(\\d{4})${TIME}$`);

export type When = { from: number; to: number };
export type DateOrder = "day first" | "month first";

/**
 * Read a date or time a tool or a bank wrote. A date alone, or exactly midnight, covers the whole
 * day. Nothing is returned when it is not a real date.
 */
export function readWhen(text: string, order: DateOrder = "day first"): When | undefined {
  const t = text.trim().toUpperCase();
  if (/^\d{10}$/.test(t)) return moment(Number(t) * 1000);
  if (/^\d{13}$/.test(t)) return moment(Number(t));

  let found = YEAR_FIRST.exec(t);
  if (found) return build([found[1], found[2], found[3]], found.slice(4));
  found = NUMBERS.exec(t);
  if (found) {
    const [, a, b, year] = found;
    return build(order === "day first" ? [year, b, a] : [year, a, b], found.slice(4));
  }
  found = DAY_MONTH.exec(t);
  if (found) return build([found[3], monthOf(found[2]), found[1]], found.slice(4));
  found = MONTH_DAY.exec(t);
  if (found) return build([found[3], monthOf(found[1]), found[2]], found.slice(4));
  return undefined;
}

const moment = (at: number): When => ({ from: at, to: at });
const FULL = [
  "JANUARY",
  "FEBRUARY",
  "MARCH",
  "APRIL",
  "MAY",
  "JUNE",
  "JULY",
  "AUGUST",
  "SEPTEMBER",
  "SEPT",
  "OCTOBER",
  "NOVEMBER",
  "DECEMBER",
];
const monthOf = (name = "") =>
  name.length === 3 || FULL.includes(name) ? String(MONTHS.indexOf(name.slice(0, 3)) + 1) : "0";

type Text = string | undefined;
function build([y, m, d]: Text[], [h, min, s, half, zone]: Text[]): When | undefined {
  const year = Number(y) + (y?.length === 2 ? 2000 : 0);
  const [month, day] = [Number(m), Number(d)];
  const midnight = Date.UTC(year, month - 1, day);
  const real = new Date(midnight);
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day) return undefined;

  let hour = Number(h ?? 0);
  if (half && (hour < 1 || hour > 12)) return undefined;
  if (half) hour = (hour % 12) + (half === "PM" ? 12 : 0);
  const [minute, second] = [Number(min ?? 0), Number(s ?? 0)];
  if (hour > 23 || minute > 59 || second > 59) return undefined;

  const at = midnight - minutesAhead(zone) * 60_000 + ((hour * 60 + minute) * 60 + second) * 1000;
  return hour + minute + second === 0 ? { from: at, to: at + 86_399_999 } : moment(at);
}

function minutesAhead(zone: Text): number {
  if (!zone) return LAGOS;
  if (zone === "Z") return 0;
  const size = Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2));
  return zone.startsWith("-") ? -size : size;
}

const DAY = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Africa/Lagos" });
const CLOCK = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "Africa/Lagos" });
/** "1 December 2026, 10:00", or only the day when that is all we were told. */
export const showWhen = ({ from, to }: When): string =>
  from === to ? `${DAY.format(from)}, ${CLOCK.format(from)}` : DAY.format(from);

export const showClock = (at: number): string => CLOCK.format(at);
const DAY_MS = 86_400_000;
/** "Today", "Yesterday", or the day itself. */
export function showDay(at: number, now = Date.now()): string {
  const day = DAY.format(at);
  if (day === DAY.format(now)) return "Today";
  return day === DAY.format(now - DAY_MS) ? "Yesterday" : day;
}
