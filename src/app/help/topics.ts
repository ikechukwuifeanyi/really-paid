import type { Action } from "../../auth/permissions.ts";

/** Where this program's own code and documents are. */
export const SOURCE = "https://github.com/ikechukwuifeanyi/really-paid";

export type Topic = {
  id: string;
  ask: string;
  say: string[];
  /** Where to do it, and what a person must be allowed to do for that link to be any use. */
  go?: { to: string; name: string; needs?: Action };
  /** Other words people use for it. */
  also: string;
};

/** Short answers to what people ask, in the words of the screens. */
export const HELP: { title: string; id: string; topics: Topic[] }[] = [
  {
    title: "Payments",
    id: "payments",
    topics: [
      {
        id: "sure",
        ask: "What do Confirmed, Reported and Not proven mean?",
        say: [
          "Confirmed: your bank statement or your payment company's records show the money. You can trust it.",
          "Reported: your payment company told us it was paid. It is not on your bank statement yet.",
          "Not proven: someone only says they paid, or it came from a tool you have not trusted yet. Check your bank app before you give out goods.",
        ],
        go: { to: "/payments", name: "See your payments" },
        also: "trust sure proof status colours green signs tick difference release goods fake alert",
      },
      {
        id: "twice",
        ask: "My POS and my bank both show the same money. Is it counted twice?",
        say: [
          "No. We join them and count the money once. Open a payment to see every place it came from.",
          "If we are not sure, we ask you first and do not count it until you answer. You can always separate two payments again.",
        ],
        go: { to: "/todo/waiting", name: "See what waits for an answer" },
        also: "duplicate double same report joined new money",
      },
      {
        id: "missing",
        ask: "A customer says they paid, but I can't see it",
        say: [
          "First look for the amount or the name under Payments. It may have come in under another name.",
          "Then check that your connections work. A transfer into your bank account shows after you send that account's statement, or when its alert comes in.",
          "Until it shows here, treat it as not paid, even if they show you a receipt or an alert.",
        ],
        go: { to: "/payments", name: "Look for the payment" },
        also: "lost not showing where missing transfer alert screenshot receipt sent",
      },
      {
        id: "aside",
        ask: "Something is not a customer payment. How do I stop counting it?",
        say: [
          "An owner can open it and set it aside. It stops counting, but we keep it, with the name of who did it.",
          "You can bring it back from Set aside.",
        ],
        go: { to: "/set-aside", name: "See what is set aside" },
        also: "remove delete ignore wrong test mistake set aside",
      },
    ],
  },
  {
    title: "Orders",
    id: "orders",
    topics: [
      {
        id: "order",
        ask: "How do I add an order?",
        say: [
          "Press New order. Paste what the customer wrote, send their PDF or photo, or type the order yourself.",
          "Orders from your online shop come in on their own, and wait for you to approve them.",
          "Orders sent to your WhatsApp number wait there too, for you to check and save.",
          "When you paste a message, we fill in the products on your price list. Check each line before you save.",
          "A PDF works the same way. Only AI can read a photo, if an owner turned it on. If not, you see the photo beside the order while you type.",
        ],
        go: { to: "/orders/paste", name: "Paste a message", needs: "order.change" },
        also: "new create make write whatsapp pdf photo picture scan file paste type customer message website online shop",
      },
      {
        id: "match",
        ask: "How does an order become paid?",
        say: [
          "You match a payment to it. Open the order, and we suggest payments with the same name or amount.",
          "One payment can cover many orders, and one order can be paid in parts. You can undo any match.",
        ],
        go: { to: "/orders?show=owed", name: "See what is still owed", needs: "order.view" },
        also: "match link join connect pay part split undo owed balance",
      },
      {
        id: "approve",
        ask: "Why does an order need approval?",
        say: [
          "So that someone checks every order before it goes anywhere. If the order changes later, you approve it again.",
          "A ? shows what is different from your lists, such as another price.",
        ],
        go: {
          to: "/orders?show=approve",
          name: "See what waits for approval",
          needs: "order.view",
        },
        also: "approve approval check doubt question mark price confirm order",
      },
      {
        id: "excel",
        ask: "How do I get my orders into Excel?",
        say: [
          "Orders in Excel puts every new approved order into one file. No order goes into a file twice by accident.",
          "If an order changes later, we tell you, so you can correct it there too.",
        ],
        go: { to: "/orders/files", name: "Orders in Excel", needs: "order.send" },
        also: "export spreadsheet excel download file accounting csv",
      },
      {
        id: "sent-on",
        ask: "Can approved orders go into my accounts on their own?",
        say: [
          "Yes. They can go to a Google Sheet, or to Zoho Books as draft quotes. An owner sets this up in Connections, under Where orders go.",
          "Each order goes there once, after it is approved. If it changes or is cancelled later, we tell you what to remove there.",
        ],
        go: { to: "/connections?show=out", name: "Open connections", needs: "connection.manage" },
        also: "google sheets zoho books accounting bookkeeping quote invoice send automatically sync",
      },
    ],
  },
  {
    title: "Setting up",
    id: "setting-up",
    topics: [
      {
        id: "connect",
        ask: "How do I connect my bank, POS or shop?",
        say: [
          "For a bank account, download the statement as an Excel or CSV file and send it here. Send it as often as you like. We count each line once.",
          "For bank alerts by email, make a mailbox just for them, and forward them to it automatically. We check that each one is really from your bank.",
          "For a POS or payment company on our list, the screen shows you each step.",
          "You can also connect any other tool that can send messages to a web address.",
        ],
        go: { to: "/connections", name: "Open connections", needs: "connection.manage" },
        also: "connect add bank alert email mailbox statement pos card machine gateway webhook shop till setup set up tool",
      },
      {
        id: "quiet",
        ask: "What does “a connection has a problem” mean?",
        say: [
          "It stopped sending messages, or we can't trust or read them. Payments or orders may be missing until it is fixed.",
          "Open it to see what is wrong and what to do. If your shop is closed, this is normal.",
        ],
        go: { to: "/connections", name: "Open connections", needs: "connection.manage" },
        also: "broken stopped quiet problem not working connection error silent",
      },
      {
        id: "lists",
        ask: "What are the lists for?",
        say: [
          "They are your customers, your prices, and who owes you. You send them as Excel or CSV files. We check orders against them.",
          "You see what will change before you save, and you can undo it.",
        ],
        go: { to: "/lists", name: "Open lists", needs: "list.view" },
        also: "import customers products prices list upload balances debt undo import",
      },
      {
        id: "second-step",
        ask: "How do I make my sign-in safer?",
        say: [
          "Go to Settings, then Sign-in, and turn on the second step. We then ask for a code from your phone, so a stolen password is not enough.",
          "Keep your spare codes on paper. If you lose your phone, use one to sign in, or ask an owner to turn your second step off.",
        ],
        go: { to: "/settings/sign-in", name: "Open sign-in", needs: "account.own" },
        also: "two factor 2fa authenticator code phone lost password security safe spare codes",
      },
      {
        id: "customer-data",
        ask: "A customer wants to see or remove their data. What do I do?",
        say: [
          "Go to Settings, then Customer data. Look for their name or number, and tick what is about them. You can download a copy, or remove them for good.",
          "Amounts and products stay, so your totals don’t change. We also tell you where else their name may be.",
        ],
        go: { to: "/settings/customers", name: "Open customer data", needs: "customer.data" },
        also: "privacy erase delete remove export personal data ndpa forget customer copy",
      },
      {
        id: "alerts",
        ask: "How do I hear when something needs me?",
        say: [
          "Go to Settings, then Alerts, and turn them on for this phone or computer. An owner can also send alerts to Slack or email. An alert never shows a customer's name or an amount.",
          "On an iPhone, first add Really Paid to your Home Screen, then open it from there.",
        ],
        go: { to: "/settings/alerts", name: "Open alerts", needs: "alerts.own" },
        also: "notification notify alert push phone slack email tell me warn sound",
      },
      {
        id: "people",
        ask: "How do I add my staff?",
        say: [
          "An owner goes to Settings, then People, and makes a link to send them. Staff can see payments, add orders and match them. Only an owner can change connections, lists, AI and people.",
          "If someone loses their phone, sign them out everywhere on the same screen.",
        ],
        go: { to: "/settings/people", name: "Open people", needs: "people.manage" },
        also: "staff invite user team password reset role owner lost phone sign out",
      },
    ],
  },
  {
    title: "Your data and AI",
    id: "data",
    topics: [
      {
        id: "money",
        ask: "Can Really Paid move my money?",
        say: [
          "No. It can't pay, transfer or refund, and it never asks for your bank password. It only reads what your bank and tools send.",
        ],
        also: "move send transfer refund withdraw safe bank password pin",
      },
      {
        id: "where",
        ask: "Where is my data?",
        say: [
          "On your own computer or server, where Really Paid runs. Nothing is sent to the makers of Really Paid, and nobody is tracked.",
          "It goes to another company only if an owner turns it on, such as AI, Google Sheets or Zoho Books. The screen always says what is sent and where.",
        ],
        also: "privacy data where stored server sent tracking personal",
      },
      {
        id: "copilot",
        ask: "What can I ask here?",
        say: [
          "It finds payments and orders, tells you what needs you, and explains how things work. Press Ask AI at the top, or Ctrl K.",
          "It shows only what you are allowed to see. It can't move money, approve or change anything.",
          "You can ask common questions even before you connect an AI company. If an owner allows it, a question it does not understand is sent to the AI company. Nothing else is sent.",
        ],
        also: "copilot co-pilot pilot assistant ask chat bot panel dock undock questions",
      },
      {
        id: "ai",
        ask: "What does AI do here?",
        say: [
          "It can fill in an order from a customer's message, for you to check. It never sees your payments, sets a price, approves an order or decides what is paid.",
          "AI is off until an owner adds a key and a monthly limit. Everything works without it.",
        ],
        go: { to: "/settings/ai", name: "AI settings", needs: "ai.manage" },
        also: "ai artificial intelligence claude anthropic key cost limit model",
      },
    ],
  },
];
export const TOPICS = HELP.flatMap(({ topics }) => topics);
