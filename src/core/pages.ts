/** Long lists are shown in pages. So many lines fit without a long scroll on a phone. */
export const PAGE = 25;
/** Counting further would slow the list down, and nobody turns this many pages. */
export const COUNTED = 5_000;

/** A page number from an address. Anything else is the first page. */
export const readPage = (text: string) => (/^[1-9]\d{0,5}$/.test(text) ? Number(text) : 1);

export const lastPage = (total: number, most = PAGE) => Math.max(1, Math.ceil(total / most));

/** The page numbers to offer: the ends, and those around this one. A gap is where some are left out. */
export function offered(page: number, last: number): (number | "gap")[] {
  const near = [1, page - 1, page, page + 1, last].filter((n) => n >= 1 && n <= last);
  const shown: (number | "gap")[] = [];
  let before = 0;
  for (const n of [...new Set(near)].sort((a, b) => a - b)) {
    // A gap of one page is as short as its number.
    if (n - before === 2) shown.push(before + 1);
    else if (n - before > 2) shown.push("gap");
    shown.push(n);
    before = n;
  }
  return shown;
}
