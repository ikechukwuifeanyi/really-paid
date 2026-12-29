/** What a customer may send in place of words. */
export const FILE_KINDS = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** A photo grows by a third on its way to an AI company, and one of them takes no more than 10 MB. */
export const LARGEST_ORDER_FILE = 7 * 1024 * 1024;
/** The most that is kept of what a customer wrote. */
export const LONGEST_WORDS = 10_000;
