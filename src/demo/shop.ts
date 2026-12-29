/** A made-up shop. No real business, customer, account or price is in this file. */

/** Days ago, the time in Nigeria, who, and how much in naira. */
export type Sale = [daysAgo: number, time: string, who: string, naira: number];

/** Straight to the bank account. An app on the phone passes on each alert, and the statement has it too. */
export const TRANSFERS: Sale[] = [
  [12, "10:12", "Ngozi Ali", 170_000],
  [11, "15:40", "Musa Bello", 38_000],
  [9, "09:05", "Chidi Eze", 100_000],
  [8, "13:22", "Funke Ade", 57_000],
  [6, "11:48", "Bayo Cole", 72_000],
  [5, "16:30", "Ngozi Ali", 43_500],
  [3, "12:15", "Halima Sani", 85_000],
];
/** On the POS. The bank pays these in later, as one amount for each day. */
export const POS: Sale[] = [
  [10, "12:02", "Grace Udo", 21_000],
  [10, "14:37", "Sade Bakare", 9_500],
  [7, "10:20", "Emeka Obi", 15_500],
  [7, "17:55", "Amina Yusuf", 18_600],
  [4, "09:41", "Tola Akin", 7_200],
  [2, "10:03", "Tunde Ojo", 50_000],
  [1, "17:20", "Ada Nwosu", 9_000],
];
/** On the statement only, with no number to tell which payment it is. The owner is asked. */
export const UNCLEAR: Sale = [2, "00:00", "Tunde Ojo", 50_000];

export const PRODUCTS = `Item,Unit,Price
Rice 50kg,bag,"85,000"
Rice 25kg,bag,"43,500"
Rice 5kg,bag,"9,000"
Beans,bag,"62,000"
Garri,bag,"38,000"
Indomie,carton,"9,500"
Peak Milk,carton,"21,000"
Groundnut oil 5L,gallon,"15,500"
Sugar,pack,"2,100"
Coke 50cl,crate,"7,200"
`;
export const CUSTOMERS = `Customer name
Ngozi Ali
Musa Bello
Chidi Eze
Funke Ade
Bayo Cole
Grace Udo
Halima Sani
Kemi Bright
`;
export const BALANCES = `Customer name,Balance owed
Kemi Bright,"12,000"
`;

type Line = [what: string, many: string, naira: string];
export type Made = {
  customer: string;
  lines: Line[];
  /** What the customer wrote, when the order came as a message. */
  message?: string;
  approved?: true;
  /** The payment that a person matched to it: who paid, and how much. */
  paid?: [who: string, naira: number];
  cancelled?: true;
  /** Goes out in the first Excel file. */
  sent?: true;
};
export const ORDERS: Made[] = [
  {
    ...{ customer: "Ngozi Ali", approved: true, sent: true, paid: ["Ngozi Ali", 170_000] },
    lines: [["Rice 50kg", "2", "85,000"]],
  },
  {
    ...{ customer: "Musa Bello", approved: true, sent: true, paid: ["Musa Bello", 38_000] },
    lines: [["Garri", "1", "38,000"]],
  },
  // Paid in part.
  {
    ...{ customer: "Chidi Eze", approved: true, paid: ["Chidi Eze", 100_000] },
    lines: [["Beans", "2", "62,000"]],
  },
  {
    ...{ customer: "Funke Ade", approved: true, paid: ["Funke Ade", 57_000] },
    message: "Good afternoon, abeg I need 6 cartons Indomie. I go send the money now now",
    lines: [["Indomie", "6", "9,500"]],
  },
  // Paid, and not matched yet: the app suggests it.
  { customer: "Bayo Cole", lines: [["Coke 50cl", "10", "7,200"]] },
  // The POS says so, and the bank has not confirmed it.
  {
    ...{ customer: "Grace Udo", approved: true, paid: ["Grace Udo", 21_000] },
    lines: [["Peak Milk", "1", "21,000"]],
  },
  // The price is not the one on the list.
  { customer: "Halima Sani", lines: [["Rice 50kg", "1", "80,000"]] },
  { customer: "Emeka Obi", cancelled: true, lines: [["Groundnut oil 5L", "2", "15,500"]] },
  // Already owes, and has not paid.
  {
    customer: "Kemi Bright",
    lines: [
      ["Rice 25kg", "1", "43,500"],
      ["Sugar", "3", "2,100"],
    ],
  },
];
/** Placed in the made-up online shop. They come in by themselves, and wait for a yes. */
export const SHOP_ORDERS: Pick<Made, "customer" | "lines">[] = [
  { customer: "Amaka Eze", lines: [["Rice 25kg", "2", "43500"]] },
  {
    customer: "Segun Alabi",
    lines: [
      ["Peak Milk", "1", "21000"],
      ["Sugar", "4", "2100"],
    ],
  },
];
/** Written to the shop's own number, one after another. The numbers can't be anyone's. */
export const CHATS: [who: string, phone: string, words: string][] = [
  ["Bisi Adeyemi", "2340000000001", "Good afternoon"],
  ["Bisi Adeyemi", "2340000000001", "1 bag of Rice 50kg and 2 cartons indomie"],
  ["Bisi Adeyemi", "2340000000001", "Bring it to Ogba, thank you"],
  ["Sadiq Bello", "2340000000002", "Are you open on Sunday?"],
];

/** Still to be made into orders. */
export const MESSAGES = [
  "Good morning. Please send 2 bags of Rice 50kg and 3 packs of sugar. Thank you.",
  "Oga how far, bring 4 carton indomie and that oil make e be 2. Same address",
];
