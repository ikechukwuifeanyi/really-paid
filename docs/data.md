# Data

The database refuses impossible facts, so a bug in the code can't store one. Read [0001_money.sql](../migrations/0001_money.sql) beside this page.

## From message to payment

```mermaid
erDiagram
    connection ||--o{ notice : receives
    notice ||--o{ evidence : "is read as"
    evidence ||--o{ payment_evidence : supports
    payment ||--o{ payment_evidence : "is supported by"
```

| Table | Holds | The app login may |
|---|---|---|
| `connection` | One linked tool, and whether the owner trusts it | Add, rename, trust, turn off |
| `notice` | The untouched original: a message, alert or file | Add |
| `format` | What the fields of an unknown tool's message, or a statement's columns, mean, as the owner chose. The newest counts | Add |
| `address` | The fingerprint of a connection's private web address | Add, mark replaced |
| `connection_key` | A provider's key, sealed with a master key that is kept outside the database | Add, wipe |
| `notice_read` | That a notice was read, and what could not be | Add |
| `notice_approved` | That the owner checked a statement file and accepted it, and the columns it was accepted with. Until then it is not read | Add |
| `evidence` | One fact read from it: payment, reversal or settlement | Add |
| `evidence_reference` | The numbers a source gave for it | Add |
| `payment` | The money itself | Add |
| `payment_evidence` | Which evidence supports which payment, who joined it and why | Add, undo |
| `evidence_aside` | That the owner set a report aside, or brought it back. The newest line counts | Add |
| `settlement_part` | What a provider says is inside a payout: payments, their fees, and refunds | Add |
| `lookup` | Each time we asked a provider for its own records, and whether that worked | Add |
| `mailbox` | How far a connected mailbox was read, and what went wrong last. No mail | Add, change |
| `customer_order` | An order's number, and when it was first saved | Add |
| `order_version` | Everything an order said at one moment: customer, note, total, whether it is cancelled, and who saved it. The highest version counts | Add |
| `order_line` | What was ordered in that version: how many, and the price for one | Add |
| `order_message` | What a customer wrote, as it was pasted; a PDF or a photo they sent, with the words found in it; or an order from a shop that could not be made by itself | Add |
| `chat_line` | One message from a chat, until it is moved to `order_message` or erased. Then only its fingerprint, for nine days | Add, erase, delete |
| `order_source` | Which message an order was made from. One message makes one order | Add |
| `order_from` | Which order of which shop this is. One order there is one order here | Add |
| `order_arrival` | What a shop said about an order each time, and what came of it | Add |
| `order_approval` | Who approved which version of an order, and what they were told did not agree with the lists | Add |
| `order_out` | Where each approved version was sent, and what it is called there. Once it is there, that stays | Add, change until it is there |
| `order_match` | How much of a payment is for an order, and who said so | Add, undo |
| `import_file` | A list the owner sent, untouched. Nothing in it is used until they accept it | Add |
| `list_import` | One accepted file, and what its columns mean. The newest that is not undone is the list in use | Add, undo |
| `list_line` | One customer, product or unpaid balance in it | Add |
| `event` | Who did what, and when. Record numbers only. Also what a person said about a payment, such as that it is not for an order, or about a message, that it is not an order, and that a message was refused, at most once an hour for each connection | Add |
| `backup` | Each backup that was asked for, and what came of it | Add a request |
| `backup_plan` | Whether one is made each night, and how many are kept. The newest line counts | Add |
| `backup_keeper` | When the program that makes backups was last alive, and the space it has left | Read |
| `release_check` | Each time the newest version was looked up, and the answer | Add |
| `alert_way` | Where alerts go: a phone, Slack or a mail account. Its address is sealed, and wiped when it ends | Add, end |
| `alert_told` | What people were told of and still waits | Add, delete |
| `alert` | Each alert, and whether it went out. It holds no name and no amount | Add, mark sent |
| `order_nameless` | An order whose customer was removed, when and by whom | Read |
| `record_nameless` | The number that a removed customer's order or payment has at its sender, so that the name can't come back | Read |
| `person`, `sign_in` | Who may sign in, and how | Add, change. Never delete, because the history names them |
| `session`, `verification`, `rate_limit` | Kept by the sign-in library | Everything |
| `second_step`, `second_step_used` | The sealed secret behind a person's codes, the spare codes, and codes used in the last minutes | Add, change, delete |
| `invite` | A link that works once. Only its fingerprint is kept | Add, mark used |
| `payment_now` | A view: each payment with its amount, trust and money sent back, worked out from its evidence | Read |
| `evidence_waiting` | A view: each report that is on no payment and needs a person's answer | Read |

## Rules the database enforces

- Money is a whole number of kobo or cents, above zero, always with its currency.
- The same message is kept once for each connection, and the same record counts once at each level of trust.
- One piece of evidence supports at most one payment at a time.
- A payout can't be counted as a payment.
- Only a payout can hold other money.
- Evidence and payment must be in the same currency.
- Evidence can't point at another connection's message.
- An undone join stays in the history and can't be undone twice.
- A payment with no evidence left isn't shown.
- A customer's words can be taken away, by one function that can do nothing else. See [removing a customer](adr/0022-removing-a-customer.md).
- A stored key can be wiped, but never changed, swapped or brought back.

## How sure are we?

| Trust | Comes from | Can do |
|---|---|---|
| **Claimed** | A screenshot, a customer's message, an unsigned alert or tool | Show "customer says paid" |
| **Reported** | A signed message from a provider, a signed bank alert, or a tool the owner trusts | Suggest a match; "paid, awaiting confirmation" |
| **Confirmed** | Looked up at the provider, or on the bank statement | Mark paid |

A payment is as good as its best current evidence. Undo that evidence, and its trust falls again.

## Joining rules

Code: [joining.ts](../src/core/joining.ts). Joining two payments hides money, and failing to join one counts it twice. So when the facts don't settle it, a person is asked, and **money that waits is not counted**.

| What the reports show | Then |
|---|---|
| The same reference, and nothing against it | Join |
| The same reference, but another amount, a distant date, or two payments with it | Ask |
| No shared reference. Amount, account and payer agree within ten minutes, and nothing else is close | Join, marked as worked out rather than stated |
| Different references of the same kind | Other money |
| Two records from one source | Other money: a source reports each payment once |
| Anything else within a day, or three days when one side has only a date | Ask |

- **A bank may report the amount after the fee.** If a source names the fee, both amounts agree. If nobody names it, a small difference close in time is a question.
- **Names never prove two payments are different.** One source may name the person and another their shop.
- **A claim can't raise or explain a payment.** A screenshot must state the exact amount, and never changes what a provider reported. Beside a provider's report it has no say in what is other money, and it can't settle a question that surer reports leave open.
- **A waiting report holds back others that fit it,** or its money could be counted under both. After each answer, what is left is looked at again.
- **A surer report takes the place of a weaker one about the same record.** So a forged message that arrives first can't block the real one. A weaker repeat is ignored.
- **A record that returns with another amount** keeps its first amount, and the difference is noted.
- **Money sent back** shows on its payment, whichever message arrives first. Part refunds add up. The same refund told by a message and by a lookup counts once. An unsigned message can't cancel what a provider reported.
- **When a person takes a report off a payment, no rule puts it back.** A weaker report of the same record comes off with it, or one record could count on two payments.
- **The owner can set a waiting report aside,** because it is false or not a customer's money. It never counts, and is kept. If it is brought back, or a surer report of the same record comes, only a person can count it.
- **Joining happens one report at a time,** under one lock, so two sources arriving together can't each miss the other.
- **A settlement is never a payment.** Where the provider lists what is inside, the screen shows payments − fees − refunds = the bank deposit, and what is left unexplained.
- **A payout is matched to the bank by amount and date only:** from one day before to six days after. If two could fit, we say so and choose neither.
- **If the bank line was counted as a customer's payment instead,** the payout says so and links to it. A person decides.

**What no rule can see:** one customer pays the same amount twice within ten minutes, neither source gives a reference, and each source loses a different one. That looks exactly like one payment. A full statement later shows the second.

## Orders

Code: [order.ts](../src/core/order.ts) and [orders.ts](../src/db/orders.ts).

- **A change is a new version.** Nothing an order said is lost, and the screen says who changed what. Cancelling is a version too, and can be taken back.
- **The total is what the lines add up to,** checked by the database when they are saved. A discount is a line below zero, and delivery is a line.
- **A quantity is in thousandths,** so half a carton is exact. "1.2345" or "2 cartons" is asked about, never guessed.
- **Two people changing the same version:** the second is refused and told, not merged.
- **A form sent twice makes one order.** A form used again for a different order is refused with a message, so no order vanishes.

### Checked against the lists

Code: [checks.ts](../src/core/checks.ts). An order is compared with the lists in use each time it is opened. The check only asks: it never fills in or changes anything.

| Pointed out | When |
|---|---|
| Not on your list | No product has this name, name with unit, or code. Capitals, spaces and commas don't matter. **Nearly the same is still unknown:** "Rice 5 kg" is not "Rice 50 kg" |
| It could be any of these | Two products fit, such as two sizes of one name |
| Another price | It is above or below the price on the list, or the list has none |
| Money taken off | Every discount, because it would hide a changed price |
| Owes already | Someone of this name is on the list of unpaid balances |

A customer who is not on the list is only noted, because new customers are normal. Without a list of products, the screen says that none was checked.

**Limits:** the unit is part of the product's name, because an order line has no unit of its own. Names are offered while typing only from a list of up to 500.

### Approval

Code: [approvals.ts](../src/db/approvals.ts).

- **A person approves one exact version.** Any later change needs a new approval, even one that puts everything back. So do cancelling and opening again. Earlier approvals stay in the history.
- **What was on the page is what is approved.** If the order, or a price it was checked against, changed after the page was opened, nothing is approved and the person is told.
- **Points that don't agree with the lists** must be ticked as read, and are kept with the approval.
- **Approving and changing wait for each other,** so a change can't slip in under an approval.
- **It says nothing about money.** An order can be approved and unpaid, or paid and not approved.

Owners and staff may both approve. The history says who did.

### Orders from a message

Code: [messages.ts](../src/db/messages.ts).

- **What the customer wrote is saved first, exactly,** and is shown beside the order for as long as both are kept.
- **It waits on the first screen** until it is an order, or a person says that it is not one. That can be taken back.
- **One message makes one order.** If two people start on the same message, the second is told.
- **The same words pasted twice** are pointed out, because the goods could go out twice. A person decides, since a customer may well repeat an order.

### Readings

Code: [readings.ts](../src/db/readings.ts). See [AI](ai.md).

- **What a model said is kept apart,** beside the message, with the model, the version of our instructions and the cost. It never becomes an order by itself.
- **The draft is worked out each time** the message is opened, so a new price list counts at once.
- **A message is read once.** It can be asked again only if the reading failed.
- **A question to the co-pilot is not kept here.** The browser tab holds it with its answer, for one person and at most a day. `ai_question` holds only who asked, when, and what it cost, because it counts towards the same limit.
- **Turning AI off erases the key.** Who turned it on, and what was spent, stay.

## Matching payments to orders

Code: [matching.ts](../src/core/matching.ts) and [matches.ts](../src/db/matches.ts).

- **A person makes every match,** unless the owner turned on the one rule below. The app suggests up to five, because the amount is exactly what is owed or the name fits. Anything else is matched by typing the order's number.
- **By itself, off until the owner turns it on:** only when the transfer names the order, such as "order 12", the money is confirmed and exactly what is owed, a person approved the order as it stands, and no other order fits. A wrong match could release goods, so a name or an amount alone is never enough. The match says that no person made it. What a person ever matched, undid or set aside is left to people.
- **Part and split payments:** an order can take several payments, and a payment can go to several orders.
- **Matched amounts never exceed the payment,** enforced by the database under the joining lock. A match can't take more than the order still owes either.
- **Paid** means confirmed money covers the total. **Paid, awaiting confirmation** means a provider says so. A claim can be matched and is shown, but settles nothing, and never keeps real money out.
- **What a match is worth is worked out each time,** from the payment as it is now. So when money is sent back, or a report is taken off, the order reopens by itself, and the match stays in the history.
- **A part refund of a split payment** comes first from what was for no order. After that we can't know which order lost it, so each is counted as if it did. A person who knows undoes a match and makes it again.
- **More than the total** can happen when an order is made smaller later, or a match gets its money back. The order then says how much too much was paid.
- **An undone match** is kept, and its money is free again.
- **A form sent twice,** or by two people, matches once: it names what was left of the payment when the page was shown.

**Limits:** suggestions look at the newest 2,000 payments and orders. A payment is not matched to a cancelled order, but money matched before it was cancelled stays there, and the screen says so.

## Needs attention

Code: [attention.ts](../src/db/attention.ts). **Home** shows one line for each kind of problem and how many there are. Each line opens a page with every case of that kind. The list is worked out each time it is opened, from what is there, however old. Nothing is ticked off by hand, so a problem leaves only when it is settled.

| Shown | Leaves when |
|---|---|
| A connection is refused, unreadable, quiet, or can't be asked | It works again |
| Money for an order was sent back, or stopped counting | It is paid again, or the match is undone |
| A payment company says that money is going back, before any refund is finished | The refund arrives, the payment stops counting, or a person says that the money stayed. Until then it is never matched by itself, and its order says so too |
| A cancelled order was paid | The match is undone, or the money is sent back |
| The shop changed an order after a person changed it here | A person says which is right |
| A payout may also be counted as a customer's payment | That payment stops counting, or a person says that a customer paid it |
| We can't tell if a report is new money | A person answers |
| Someone says they paid, and an hour later nothing proves it | It is proven, or taken off |
| An order was paid too much, or only in part | It adds up |
| Real money is for no order | It is matched, or a person says it is not for one |
| An order came in by itself | It is approved or cancelled |
| A message is not an order yet | An order is made of it, or a person says it is not one |

- **What a person says is kept in `event`,** with who and when. It can be taken back, and undoing a match brings the payment back to the list by itself.
- **A payment from before the first order** is never listed as being for no order.

**Limits:** a shop that types only some of its orders must say so for each other payment, one at a time. An order nobody has paid for is not listed, because the app can't yet tell that it was delivered. What a payout's parts don't explain is on the connection's page only. With 30,000 orders the list takes about a second.

### Getting started

Code: [starting.ts](../src/core/starting.ts). Above that list, an owner of a new copy sees what to do next: say where money arrives, see a payment, write down an order, and match the two.

- **Each step is ticked by what is in the database.** Nobody presses "done", so the guide can't claim something that did not happen.
- **It goes once one order has met its payment, and never comes back,** also when that match is undone or the connection is turned off. A price list and staff are suggested, but don't keep it there.
- **On a copy that only one computer can open,** it says that a payment company can't reach it yet, and that a statement works.

## Orders in Excel

Code: [sent.ts](../src/db/sent.ts) and [workbook.ts](../src/core/workbook.ts), following [write once](adr/0006-write-once.md).

- **The approval is the instruction to send.** There is no second record that could be missing: an approved version waits until it is in a file.
- **Each approved version goes into one file, once,** enforced by the database. Pressing twice, or again after a lost answer, finds the same file.
- **A file can be downloaded again** and is always the same, because versions never change.
- **A change goes out again only after a new approval,** in a later file, marked with the file that it replaces.
- **An order that was cancelled or changed after it went out** is listed, because the old one is still where the file was put.
- **Text is written as text,** so a name that begins like a formula can't become one.

**Limits:** a person puts the file into their books, so we can't see if they do it twice. If the file is saved as CSV and opened again, Excel may read text as a formula. Up to 1,000 orders go into one file.

## Orders sent on by themselves

Code: [out.ts](../src/db/out.ts) and [send.ts](../src/sending/send.ts). What happens when something goes wrong: [orders that go out](connections.md#orders-that-go-out).

- **Approving writes the instruction too,** in the same step: one line for each version and place, which the database allows once.
- **A line is held by one program at a time,** for five minutes. A try can't take that long.
- **"It may be there" is saved before each write.** If the program stops then, the next try only looks.
- **They still go into the Excel file too.** Use one of the two for the same books.

## Excel files coming in

Code: [excel.ts](../src/importer/excel.ts) and [xlsx.ts](../src/importer/xlsx.ts), for lists and bank statements.

- **It is opened in a program of its own** that has no settings or keys, can't read other files or start programs, and is stopped after 15 seconds.
- **It becomes CSV as it arrives, and that is what is kept,** with the same line numbers. Everything after that is the same for both kinds of file.
- **Dates are written year first,** so the day and the month can't be mixed up.
- **Refused with a reason:** more than one sheet with something in it, a formula without a saved answer, a password, and the old .xls kind. Hidden rows are read like any others.

## The owner's lists

Code: [read.ts](../src/importer/read.ts) and [lists.ts](../src/db/lists.ts), for Excel and CSV files.

- **A file takes the place of the whole list.** The preview says what is new, what would go and which prices change, before anything is saved.
- **Undoing an import brings back the list from before it,** line for line, because that one was never touched. An import is saved whole or not at all.
- **A line that can't be used is left out,** with its number and the reason. "5.000" could be five or five thousand, so it is not guessed. A price of 0 means that no price is set.
- **A phone number that a spreadsheet spoiled** is repaired only when it can be read in one way: a first 0 that was dropped. Otherwise the customer is kept without it.
- **Two people at once:** an import or an undo that is about an older list than the one in use is refused.

**Limits:** 10,000 lines in a list, and naira only. A customer who has paid you too much is left out of the balances, and the preview says so.

## Changing the database

- Add a numbered file to `migrations/`. An applied file can never change; the migrator checks its fingerprint.
- A change must also work with the previous version of the app, so an update can be reversed.
- New tables need explicit rights for `rp_app`. The default is none.
- The owner login runs migrations and creates the limited login. The app never holds the owner's address.

## How long data is kept

| Data | Kept |
|---|---|
| Original messages, photos and raw AI answers | 180 days after the order closes |
| Chat messages that are not an order | One day. This already works |
| Orders, approvals and payment evidence | Six years after the tax year |
| Uploaded import files | 30 days |
| Technical logs and backups | 30 days |

These are the intended limits. Automatic expiry is on the [roadmap](../ROADMAP.md). See [privacy](privacy.md).
