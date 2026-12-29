/** What people most often want to know on each screen. Each is answered without AI. */
const BY_SCREEN: [RegExp, string[]][] = [
  [/^\/orders\/files/, ["How do I get my orders into Excel?", "Which orders wait for approval?"]],
  [/^\/orders\/(?:new|paste|messages)/, ["How do I add an order?", "What are the lists for?"]],
  [
    /^\/orders\/[^/]+$/,
    ["Is this order paid?", "How does an order become paid?", "Why does an order need approval?"],
  ],
  [/^\/orders/, ["Who has not paid?", "Which orders wait for approval?", "How do I add an order?"]],
  [
    /^\/payments\/[^/]+$/,
    ["Can I rely on this payment?", "What do Confirmed, Reported and Not proven mean?"],
  ],
  [
    /^\/(?:payments|reports|set-aside)/,
    [
      "How much came in today?",
      "A customer says they paid, but I can't see it",
      "What do Confirmed, Reported and Not proven mean?",
    ],
  ],
  [/^\/lists/, ["What are the lists for?", "Who has not paid?"]],
  [/^\/connections/, ["Are my connections working?", "How do I connect my bank, POS or shop?"]],
  [/^\/settings\/ai/, ["What does AI do here?", "Where is my data?"]],
  [/^\/settings/, ["How do I add my staff?", "Where is my data?"]],
];
const FIRST = ["What needs me now?", "How much came in today?", "Who has not paid?"];
export const suggest = (at: string) => BY_SCREEN.find(([screen]) => screen.test(at))?.[1] ?? FIRST;
export const ALL_SUGGESTED = [...FIRST, ...BY_SCREEN.flatMap(([, asks]) => asks)];
