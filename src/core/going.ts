/** An approved order on its way out, exactly as a person approved it. */
export type OrderOut = {
  /** Written on it there, and looked for before every try. No other order or version has it. */
  reference: string;
  number: string;
  /** The reference of the version that went there before. */
  replaces?: string | undefined;
  approvedAt: Date;
  approvedBy?: string | undefined;
  customer: string;
  note?: string | undefined;
  currency: string;
  total: bigint;
  lines: { what: string; milli: bigint; price: bigint; amount: bigint }[];
};
/** Where it is now: what it is called there, and what it comes to there if that is told. */
export type Placed = { name: string; total?: bigint | undefined };
