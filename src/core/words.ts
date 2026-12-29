/** One line of text, without the odd spaces and hidden marks that files and phones add. */
export const tidy = (text: string) => text.replaceAll(/[\s\p{Cc}]+/gu, " ").trim();

/**
 * The same name written another way gives the same key: "Rice, 50 kg" and "RICE 50KG". Nothing is
 * guessed: a gap between two numbers stays, so "1.5 L" is not "15 L", and "Pipe 1 12m" not "Pipe 11 2m".
 */
export function nameKey(text: string): string {
  const upper = text.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().trim();
  const key = upper
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    .replace(/[^\p{L}\p{N}+%]+/gu, (gap, at: number, all: string) => {
      if (!/\d/.test(all[at - 1] ?? "") || !/\d/.test(all[at + gap.length] ?? "")) return "";
      const mark = gap.replace("⁄", "/").trim();
      return /^[./-]$/.test(mark) ? mark : " ";
    });
  return key || upper;
}

/**
 * A phone number as "+2348031234567", or nothing when it is unclear. Spreadsheets drop the first 0 of
 * a Nigerian number, so ten digits that start like a mobile get it back.
 */
export function readPhone(text: string): string | undefined {
  const t = text
    .trim()
    .replace(/\.0$/, "")
    .replace(/[\s().-]/g, "")
    .replace(/^00/, "+");
  const home = /^(?:\+?234)0?([1-9]\d{6,9})$/.exec(t) ?? /^0([1-9]\d{6,9})$/.exec(t);
  if (home) return `+234${home[1]}`;
  if (/^[789]\d{9}$/.test(t)) return `+234${t}`;
  return /^\+[1-9]\d{7,14}$/.test(t) ? t : undefined;
}

/** "0803 123 4567" for a Nigerian mobile, and as it is for any other. */
export const showPhone = (phone: string) =>
  phone.replace(/^\+234(\d{3})(\d{3})(\d{4})$/, "0$1 $2 $3");
