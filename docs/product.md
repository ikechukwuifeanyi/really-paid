# Product

**The promise:** connect what you already use, and see which orders are really paid.

A customer orders on WhatsApp and pays by transfer. The POS reports ₦50,000, the bank sends an alert, and the statement shows it on Friday. Really Paid counts it once, matches it to the order, and flags anything that doesn't add up.

**AI reads. Ordinary code checks and calculates. A person approves.** It never moves money.

## Who it is for

A wholesaler or distributor with 2 to 20 staff that sells on credit and already keeps a product and price list. It is also useful to any small business that takes orders and bank transfers.

| Person | Needs |
|---|---|
| Order clerk | Less typing, and clear doubts instead of silent mistakes |
| Owner | A straight answer to "did this money arrive, and for which order?" |
| Their customer | Nothing to change |

## Requirements

What each part must do, and how it is proven. Items still to come are on the [roadmap](../ROADMAP.md).

| ID | The product must | How we will know |
|---|---|---|
| R1 | Let an owner connect a tool alone: guide, key or address, test, "connected" | Someone who hasn't seen it connects one unaided |
| R2 | Accept any tool that can export a file or call a web address | A made-up shop app is connected without code |
| R3 | Count the same money once, however many sources report it | Random mixes always add up to the real money |
| R4 | Show every payment as claimed, reported or confirmed, with its evidence | Each level is shown and explained |
| R5 | Match payments to orders, suggest when unsure, and undo any match | Part payments, split payments and undo all pass |
| R6 | Keep the original order and turn it into a draft with doubts marked | No order is lost when reading fails |
| R7 | Check products, units and prices against the business's own lists | An unknown product stays unknown |
| R8 | Need a person's approval of the exact version shown | An edit after approval needs a new approval |
| R9 | Write an approved order to another system once | One order exists after a lost reply |
| R10 | Import customers, products, prices and unpaid balances, with a preview and undo | A bad import is fully reversed |
| R11 | List what needs attention, each with its evidence and one next action | The owner clears the list without help |
| R12 | Work without AI, and use the owner's own key and spending limit when it is on | Everything passes with AI off |
| R13 | Separate owner and staff powers | One test for each action and role |
| R14 | Read orders from PDF and photos | A PDF fills in an order without AI. A photo is read by AI, and a person compares |
| R15 | Send alerts to phone, email and Slack | Each arrives from a planted problem |
| R16 | Export, erase and expire personal data | A removed customer can't be found, and totals don't change |
| R17 | Be deployed and set up by an owner without a developer | One person does it from the guide alone |
| R18 | Update safely, and go back if an update is bad | Upgrade and return tested on each release |

## The main screen: Home

One line for each kind of problem, with how many there are. Each opens its own page.

- Customer says paid, but nothing has arrived
- Money arrived, but no order fits it
- Paid less, or more, than owed
- A connection has gone quiet

[Everything it shows](data.md#needs-attention), and when each leaves the list.

## What makes it different

1. One answer to "is it really paid?" across POS, bank and gateway, without counting money twice.
2. Owners connect their own tools, including ones we have never heard of.
3. The business holds its own data and keys.
4. It is safe to be wrong: preview, undo, and tests that crash it on purpose.

## Left out on purpose

| Not doing | Why |
|---|---|
| Moving money | Never |
| Replying to customers | A wrong message can't be taken back |
| Approving by itself | A person stays responsible |
| Stock control, full accounting, tax invoices | Existing tools do these |
| Several businesses in one copy | [Decision 1](adr/0001-one-business-per-copy.md) |
| Unofficial WhatsApp libraries | They can get a number banned |
