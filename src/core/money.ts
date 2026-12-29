/** Money is a whole number of kobo or cents, with its currency. Decimals never touch it. */
export type Money = { minor: bigint; currency: string };

/** Only currencies with two decimal places. Another kind needs its own rule before it is added. */
const MARKS: Record<string, string[]> = {
  NGN: ["NGN", "₦", "N"],
  USD: ["USD", "US$", "$"],
  GBP: ["GBP", "£"],
  EUR: ["EUR", "€"],
  GHS: ["GHS", "GH₵", "₵"],
  KES: ["KES", "KSH"],
  ZAR: ["ZAR", "R"],
};
export const CURRENCIES = Object.keys(MARKS);

const LARGEST = 10n ** 15n; // ten trillion naira: beyond it, the text is not an amount
const SHORT: Record<string, bigint> = { K: 1_000n, M: 1_000_000n };

export type MoneyReading =
  | { ok: true; money: Money }
  | { ok: false; why: "empty" | "zero" | "unclear" | "other currency" | "too large" };

/**
 * Read an amount a person or a file wrote: "5,000", "₦5000.00", "5k".
 * Anything that could mean two amounts is refused. "5.000" is five or five thousand, so it is unclear.
 */
export function readMoney(text: string, currency: string): MoneyReading {
  const marks = MARKS[currency];
  if (!marks) throw new Error(`${currency} is not supported`);
  let rest = text.trim().toUpperCase();
  if (!rest) return { ok: false, why: "empty" };

  for (const [name, others] of Object.entries(MARKS)) {
    const mark = [...others]
      .sort((a, b) => b.length - a.length)
      .find((m) => rest.startsWith(m) || (m.length === 3 && rest.endsWith(m)));
    if (!mark) continue;
    if (name !== currency) return { ok: false, why: "other currency" };
    rest = (rest.startsWith(mark) ? rest.slice(mark.length) : rest.slice(0, -mark.length)).trim();
    break;
  }

  const found = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?([KM])?$/.exec(rest);
  if (!found) return { ok: false, why: "unclear" };
  const [, whole = "", decimals = "", short] = found;
  if (short ? whole.includes(",") || decimals.length > 3 : decimals.length > 2)
    return { ok: false, why: "unclear" };

  const scaled = BigInt(whole.replaceAll(",", "") + decimals) * (short ? (SHORT[short] ?? 1n) : 1n);
  const minor = (scaled * 100n) / 10n ** BigInt(decimals.length);
  if (minor === 0n) return { ok: false, why: "zero" };
  if (minor >= LARGEST) return { ok: false, why: "too large" };
  return { ok: true, money: { minor, currency } };
}

/** "₦5,000.00". Always to the kobo, so two amounts that differ never look the same. */
export function showMoney({ minor, currency }: Money): string {
  const sign = minor < 0n ? "-" : "";
  const size = minor < 0n ? -minor : minor;
  const whole = String(size / 100n).replace(/\B(?=(\d{3})+$)/g, ",");
  const mark = currency === "NGN" ? "₦" : `${currency} `;
  return `${sign}${mark}${whole}.${String(size % 100n).padStart(2, "0")}`;
}
