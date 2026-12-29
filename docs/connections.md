# Connections

**The rule: a business connects what it already uses, by itself, on the first day.**

No list of brands will ever be complete, so the general routes matter as much as the named ones.

## Four ways in

| Way | Works with | The owner |
|---|---|---|
| Ready-made | The brands below | Follows a guide, pastes a key or address, sends a test |
| [A mailbox](#a-mailbox) | A bank that signs its alert emails, and customers who order by email | Makes a mailbox used only for this, and says once what the parts of an alert mean |
| Files | Anything that exports Excel or CSV | Matches the columns once |
| Connect anything | Any tool that can call a web address, including Zapier and n8n | Copies a private address, sends a sample, clicks which field is which |

A tool that can do none of these can't be connected.

## Connect anything

1. The owner names the tool and gets a private address, shown once. Making a new one stops the old one at once.
2. They send one message for a finished payment, then choose what each field means. We suggest the obvious ones.
3. We read the message back in words: "₦5,000.50, 22 December 2026, 10:00". This is where kobo mistaken for naira would show.
4. They say whether the messages so far were real or only tests, then save.

The tool must send a payment number, an amount and a date. If it also tells about unfinished payments, the owner marks its status field, and only that status counts. JSON and web forms are read, one payment or a list. Times without a zone are read as Nigerian.

**Limits:** naira only, and no way to report money sent back. Correcting the fields reads again what gave nothing, but a payment already read with a wrong amount keeps it. A person must take it off.

### Orders from any shop or form

The same three steps, for a tool that sends orders. The owner chooses the order number, and either the products with their prices or the whole order as the customer wrote it. Code: [orders.ts](../src/connections/orders.ts).

- **Products and prices** become an order that waits for approval. The lines, delivery and discount must come to the total, if the tool sends one.
- **The customer's own words** wait as a message. The price list fills in what it can, and a person makes the order.
- **A status** can be chosen. Only that status brings an order in, and a word such as "cancelled" or "refunded" cancels it here.
- If the tool doesn't say when an order changed, the time it arrived is used.

**Limits:** naira only, with up to 200 lines in an order. There is no signature, so anyone with the address could send an order. That is why each one needs a person, and none of it counts as money.

## Statement files

1. The owner adds one bank account here, then sends its Excel or CSV file, up to 10 MB or 10,000 lines.
2. They say what each column means and which way round the dates are. We suggest the obvious ones, and remember the answer.
3. They mark the words that mean a **payout**, such as a POS company paying out a day's sales. Those sales are already counted one by one.
4. We show the dates, the totals, what is new, and whether the balance adds up. **Nothing counts until they accept it.**

| If | Then |
|---|---|
| The same file is sent twice | Nothing is added |
| Two files overlap | Only the new lines are added |
| Two real lines say exactly the same | Both count |
| New lines appear on days already imported, the balance does not add up, or a line can't be read | A warning, and a second yes |
| The bank changes its columns | Refused until the owner chooses again |

A line usually has no number of its own, so it gets one from its date, amount, words and reference, and its place among lines that say the same.

**Limits:** naira only, and no PDF files. Money going out is counted but not read, so money sent back is only pointed out. If a bank words the same line differently in two exports, it looks new; the warning about days already imported is what catches it, except on the first and last day of a file. Use one kind of export for each account.

## Orders from a shop

A shop says exactly what was ordered, so its orders need no reading. Code: [arriving.ts](../src/core/arriving.ts) and [arrivals.ts](../src/db/arrivals.ts).

1. The owner adds the shop, and pastes a private address and a secret there.
2. Each order comes in signed, becomes one order here, and waits for a person's approval.
3. Changes made in the shop are followed. An approved order that changes needs a new approval.

| If | Then |
|---|---|
| The same order is sent many times, or by the hourly look-up too | One order |
| An older message comes after a newer one | It changes nothing |
| A person changed the order here, then the shop did | Nothing is overwritten. Both are shown, and a person says which is right |
| The lines don't come to the shop's total, or it is not in naira | It waits as a message, with the reason, and a person makes the order |
| The shop cancels, refunds or deletes it | It is cancelled here. If money is matched to it, that needs attention |
| The shop says it is paid | It proves nothing. A payment number the shop gives only points to the payment, which is offered first |
| The checkout was not finished, or the order is from before the shop was connected | It is not brought in |

**The hourly look-up goes to the owner's own site.** The owner types its address, and the connection can't choose or change it. Only a public website is accepted.

## Orders from a chat

People order in several short messages, and most of what they write is not an order. Code: [chats.ts](../src/core/chats.ts) and [its storage](../src/db/chats.ts).

1. The owner connects a number that is used only for the shop, and pastes one key.
2. When a customer has been quiet for two minutes, or has written for ten, their messages are read together by our own rules. Nothing is sent to an AI.
3. What may be an order waits as one message, already filled in from the price list. A person makes the order.
4. The rest is shown on the connection's page for a day, in case it was an order after all. Then it is erased.

| If | Then |
|---|---|
| The provider sends the same message again, even a week later | Nothing is doubled |
| It names a product, counts something, or asks to buy | It may be an order. When in doubt it waits for a person |
| It only asks for a price, or says that something was paid | Taken for talk. "I have paid" is never evidence |
| It is a picture or a voice note | Named, not read. Save it from the chat, and send it under New order |

**We never answer a customer.**

## Orders that go out

Once a person has approved an order, it goes to the owner's sheet or accounting program by itself. Code: [send.ts](../src/sending/send.ts) and [out.ts](../src/db/out.ts). Why this way: [decision 20](adr/0020-approved-orders-go-out-as-drafts.md).

| If | Then |
|---|---|
| The reply is lost, or the program stops halfway | We look for our mark there before anything else. It is never written twice |
| It can't be reached | We try again, later each time. After three tries it needs attention |
| It refuses an order | A person is told why, and tries again or leaves it out. Other orders go on |
| The order was changed or cancelled before it went | It is not sent |
| It is changed or cancelled after that | The new version goes out once it is approved. The screen names the old one, to be taken out there |
| The total there is another | The order's page shows both |
| It was approved before the connection was made | It stays here, until someone presses **Send it** on its page |

**Limits:** naira only. Nothing there is ever changed or deleted by us, and what is changed there does not come back.

## A mailbox

Every minute we open a mailbox that the owner made only for this, and read what is new. Nothing in it is marked, moved or deleted. Code: [mailbox.ts](../src/receiving/mailbox.ts) and [alerts.ts](../src/connections/alerts.ts). Why this way: [decision 17](adr/0017-mail-that-is-only-read.md).

**Bank alerts.** The owner gives the address the bank writes from, sets up automatic forwarding, and says once what the parts of an alert mean.

| If | Then |
|---|---|
| The bank's signature is missing, broken, or leaves part of the email open | It is left out, and the owner is told |
| It is real, but for another account or first sent to someone else | It never counts |
| Money went out | It is left alone |
| The same alert comes twice | It counts once |
| We can't check signatures just now | It waits, for up to a day |

**Orders by email.** Read like [a chat](#orders-from-a-chat). Newsletters and automatic mail are skipped, only what is new in an answer is read, and a file is named but not opened. Send it under New order yourself. Anyone can write any name as the sender, so the screen says to check who it is.

**Limits:** Alerts written as one sentence, with no names such as "Amount", can't be read. Outlook.com accepts no password from other apps. No bank's real alert has been tried yet.

## Missed messages

If the provider can list its records, we ask it every hour, and save what it says as confirmed originals. What we have already adds nothing.

- **The key is the owner's choice.** Paystack's key for this can also move money, so messages work without it, and it can be removed alone. We only ever read with it.
- The first time goes back 30 days, or for a shop to when it was connected. After that, three days before the last time that worked, so a failed hour loses nothing.
- If asking fails, the connection's page says when, and why.
- We keep only what we need from each record: not the customer's email, phone, card or place.

## When something goes wrong

Home lists it. The Payments screen says so too, because someone may be about to give out goods. The connection's page says what to do.

| What we see | Said |
|---|---|
| A message whose signature does not match, or a saved key that won't open, and no good message since | At once |
| The newest messages can't be read, so the provider may have changed them. The originals are kept | At once |
| A look-up finds a payment or an order that no message told us about | Within the hour, if the look-up is switched on |
| **Silence.** Nothing for an hour or more, though at least five messages came in the same hours of earlier weeks | Within the hour for a busy shop |
| Nothing for seven days | On the seventh day |

**A slow shop is told later.** With one payment an hour, an hour of nothing is chance, so we wait until five are missing. Before there are three weeks to compare with, only seven days of silence count. A closed shop sends nothing, so the words say that too.

A holiday looks like silence too.

## What a signature proves

A company's message is **reported** money once we know who sent it. Not every company signs all of it:

| Its message | Then |
|---|---|
| Is signed as a whole | Nothing in it can be changed. Most work this way |
| Is signed in part | The rest is protected only by HTTPS. The connection's page says which part, such as the amount |
| Carries a password that only the owner and the company know | The same, for everything in it |

A connection declares this as `unsealed`, and the shared tests prove it. A look-up or a statement still confirms the money.

## Available

| Connection | Gives | Good to know | Status |
|---|---|---|---|
| Statement files | Any payment | One export format for each account | Available |
| Connect anything | Any payment | "Claimed" until the owner trusts for the tool | Available |
| Any shop or form | Orders | Each waits for a person | Available |
| [Flutterwave](../connectors/flutterwave/guide.md) | Payments, refunds | Catch-up needs the secret key, and is optional | Beta |
| [Google Sheets](../connectors/google-sheets/guide.md) | Takes approved orders | Needs a key file from Google Cloud, and a sheet shared with it | Beta |
| [Kuda Business](../connectors/kuda/guide.md) | Transfers | Sends a password you make up, not a signature | Beta |
| [Moniepoint POS](../connectors/moniepoint/guide.md) | Cards and transfers | Past payments can't be listed | Beta |
| [Monnify](../connectors/monnify/guide.md) | Payments, refunds, settlements | Its test messages can't be used | Beta |
| [Nomba](../connectors/nomba/guide.md) | Transfers, cards and online payments, reversals | The amount is not signed | Beta |
| [OPay Checkout](../connectors/opay/guide.md) | Payments on a website | Not for an ordinary OPay account or POS | Beta |
| [Paystack](../connectors/paystack/guide.md) | Payments, refunds, settlements | Catch-up needs the secret key, and is optional | Beta |
| [Squad](../connectors/squad/guide.md) | Payments, and transfers to customers' accounts | Never tells of refunds | Beta |
| [WhatsApp](../connectors/whatsapp-business/guide.md) | Orders in the customer's own words | Needs a number of its own and an account at Meta | Beta |
| [WooCommerce](../connectors/woocommerce/guide.md) | Orders, with changes and cancellations | Catch-up needs a read-only key, and is optional | Beta |
| [Zoho Books](../connectors/zoho-books/guide.md) | Takes approved orders, as draft quotes | Needs the Standard plan or a higher one | Beta |

The [roadmap](../ROADMAP.md) lists what comes next.

| Status | Means |
|---|---|
| **Available** | Ready to use |
| **Beta** | Passes the shared tests. Not verified with a live account |
| **Verified** | Used with a live business account, with the date |

## The contract

```text
connectors/<name>/
  connector.ts     what it needs, what it may call, how to translate one record, and its own logo
  guide.md         its status, and where each fact comes from
  samples.ts       made-up messages, and what each one means in naira, or a made-up account that takes orders
```

**The logo** is the company's own, taken from its own site or code and otherwise unchanged. Write it as plain shapes in `logo`, with a comment that says where and when you got it. Then nothing has to be fetched, and no script can hide in it. If a company says how its logo may be used, follow that, or leave it out: a connection without one gets a plain sign.

| Part | Purpose |
|---|---|
| Describe | Name, logo, what the owner gets, whether it brings payments, orders or chats, the keys to paste, the steps to follow, what it may call, and what it can't see. The screen shows these |
| Check | Does this key or address work? |
| Receive | Verify a message's signature |
| Fetch | Records since last time, where the provider allows |
| Translate | One provider record → standard evidence, or an order |
| Send | Optional: an approved order, as a draft. It must first be able to find one that is there |

A connection offers only what its provider offers. If there is no way to catch up on missed messages, the screen says so.

## Rules for every connection

- It never moves money.
- It asks for the least access that works. Messages that need no account key come first.
- It treats a message as a report, and looks up the real record where it can.
- It lists **operations**, not only addresses. Kuda reads history and sends transfers [through one address](https://business-support.kuda.com/en/articles/9766600-how-the-kuda-business-api-works), so the action inside the request is checked too.
- Code reads amounts. AI never does.
- It ships with a release. The app never downloads code while running.

## Shared tests

One command, `pnpm vitest run tests/connectors.test.ts`, finds your folder and checks it. You write samples, not tests.

| It checks | By |
|---|---|
| Naira and kobo, fees, times, references | Comparing each sample with its meaning, written as "5,000.50" |
| Unfinished payments and money sent back | Asking for a sample of each, or a plain statement that this source never tells |
| A shop's orders | Comparing each with its meaning, and asking for a sample that is open, cancelled and unfinished. The lines must come to the total, and none of it may count as money |
| What people write in a chat | Comparing each message with its meaning, and asking for one that is not kept |
| Repeated and out of order messages | Reading everything twice, backwards the second time |
| Strange messages | Sending broken ones. They must be explained, and never repeated in the explanation |
| Signatures | Editing the message, leaving the signature out, and using another key or none |
| What a signature leaves open | Changing every letter of a message. What can change unseen must be exactly what the connection says |
| Wrong key, provider down, nonsense answers | It must say so, and never "nothing was missed" |
| Keys, steps and limits | The owner must be asked for every key it uses, told how to get it, and told what it can't see |
| An order that goes out | Writing one into the made-up account, and finding exactly that one again. With each kind of failure it must never say "not there" |
| Calls outside its list, or that move money | Refused |
| What it can reach | Only what it was given: no network, settings, files or database of its own |

The tests are tested too: [connectors.test.ts](../tests/connectors.test.ts) holds one bad connection for each fault.

Messages that arrive twice, late or while the program is stopped are the receiver's job, and are tested there.

## Add one

1. Open an issue with the provider's public documents and say what you can test with.
2. Copy [`connectors/example`](../connectors/example) and write made-up samples first.
3. Pass the shared tests without changing them, or the core. `tests/brands.test.ts` fails if another file has to know the brand's name.
4. Add it to `src/receiving/connectors.ts`, and state its status.
