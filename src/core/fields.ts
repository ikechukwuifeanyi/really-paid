/** Reading what a provider sent. Nothing in it is trusted to be there, or to be what it should. */
export type Fields = Record<string, unknown>;

export const fields = (value: unknown): Fields =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};

export const listOf = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : []);

/** Nothing means it is not JSON, or not an object. */
export function parse(raw: Uint8Array): Fields | undefined {
  try {
    const read = JSON.parse(Buffer.from(raw).toString("utf8"));
    return read && typeof read === "object" && !Array.isArray(read) ? read : undefined;
  } catch {
    return undefined;
  }
}

/** Words on one line, without characters that can't be shown. */
export const text = (value: unknown, longest = 200): string | undefined =>
  typeof value === "string"
    ? value
        .replaceAll(/\p{Cc}+/gu, " ")
        .trim()
        .slice(0, longest)
        .trim() || undefined
    : undefined;

/** A number that names something, which some providers write as text and some as a number. */
export const numberOf = (value: unknown): string | undefined =>
  Number.isSafeInteger(value) ? String(value) : text(value);

/**
 * Naira, as 1199, 93.6 or "1199.00", in whole kobo. Part of a kobo is refused, because it would mean
 * that we misread the amount. A fee is worked out by the provider, so it may be rounded.
 */
export function naira(value: unknown, part: "refuse" | "round" = "refuse"): bigint | undefined {
  const written =
    typeof value === "number" ? String(value) : typeof value === "string" ? value : "";
  const [, whole, decimals = ""] = /^(\d{1,13})(?:\.(\d{1,17}))?$/.exec(written.trim()) ?? [];
  if (!whole) return undefined;
  const rest = decimals.slice(2);
  if (part === "refuse" && /[1-9]/.test(rest)) return undefined;
  const kobo = BigInt(whole + decimals.slice(0, 2).padEnd(2, "0"));
  return /^[5-9]/.test(rest) ? kobo + 1n : kobo;
}

/** An amount that is already in kobo: 119900 or "119900". */
export const kobo = (value: unknown): bigint | undefined =>
  /^\d{1,15}$/.test(String(value)) && ["number", "string"].includes(typeof value)
    ? BigInt(String(value))
    : undefined;

/** The number a bank gives to each transfer between banks in Nigeria: always 30 digits. */
export const sessionIn = (value: unknown): { scheme: string; value: string }[] =>
  typeof value === "string" && /^\d{30}$/.test(value) ? [{ scheme: "nip-session", value }] : [];
