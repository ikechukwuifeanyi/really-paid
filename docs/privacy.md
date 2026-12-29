# Privacy

Really Paid sends us nothing. There is no tracking. Each business holds its own copy and is responsible for the personal data in it.

## Where data goes

| Place | What | Control |
|---|---|---|
| The business's database | Everything | Theirs |
| The AI provider, only if switched on | Order text. Phone and account numbers are hidden first, but names and addresses are sent. A photo or a scanned PDF is sent whole, because nothing in it can be hidden | Off by default. The screen names the company and country, and a person chooses each message |
| The AI provider, only if that is ticked too | A question typed to the co-pilot that our rules can't place, with numbers hidden. Nothing from the records | Off by default, apart from reading orders. The question is not kept in the copy, only in that browser tab until it is closed or the person signs out |
| Nowhere: messages pasted, or shared from a phone | What the customer wrote | Kept in the copy, and filled in there by our own rules. |
| Nowhere: orders from an online shop | The customer's name, phone, addresses and email, as the shop sends them | Kept in the copy as the untouched original. The order itself shows only name, phone and note. A look-up keeps no address or email |
| Nowhere: messages to a shop's chat number | What the customer wrote, their name and number | News of delivery is dropped at the door. What is not an order is erased after a day, and nothing answers the customer |
| Nowhere: a mailbox the owner connects | Bank alerts as they came. Of orders, the words, name and address | Only mail from the bank's address is kept for alerts. What is not an order is erased after a day. The mailbox itself is never changed |
| Google Sheets or Zoho Books, only if the owner connects one | Each approved order: the customer's name, products and prices. A sheet also gets the note and who approved it | Off until connected. It can be turned off at any time, and what is there is deleted there |
| Other tools the owner connects | What the owner chooses to send | Theirs |

## Nigerian rules that shape the design

Read in the [Nigeria Data Protection Act 2023](https://ncc.gov.ng/media/801/view) and the regulator's [2025 directive](https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf). This page is not legal advice.

| Rule | Where | In the product |
|---|---|---|
| Assess the impact before sending data abroad | Directive 28 | The owner chooses where the copy runs |
| Record the basis for sending data abroad | Act 41 to 43 | The AI screen names the company and country |
| A written agreement with anyone who handles the data for you | Act 29(2) | Between the business and its host or AI provider |
| Report a breach within 72 hours | Act 40(2) | [Runbook](runbooks/leaked-key.md) |
| See, correct, erase, export | Act 34, 38 | [Customer data](#when-a-customer-asks) |
| No decision by machine alone | Act 37 | A person approves every order |
| Delete within six months of the purpose ending, unless a law says otherwise | Directive 49(3) | [Limits on how long data is kept](data.md#how-long-data-is-kept) |
| Keep books at least six years | [Tax Administration Act 2025](https://gazettengr.com/wp-content/uploads/NIGERIA-TAX-ADMINISTRATION-ACT-2025.pdf) 31(5) | Orders and evidence |

## When a customer asks

Under **Settings**, **Customer data**, an owner looks for a name or a phone number, and ticks what is about that person. Two customers can share a name, so nothing is taken for granted.

- **See or export:** one Excel file with their orders, payments, messages and lines of lists, and the files that they sent. An original that also names other people is left out of it.
- **Correct:** change the order, or send a corrected list.
- **Remove:** their name, phone, notes and messages go for good. Amounts, dates and products stay, so totals don't change. An original that names them is emptied whole.

Some places the app can't reach, and it names them afterwards:

- **Nightly backups** hold the name until newer ones take their place. Those you made yourself, and the [database that a restore set aside](operations.md#back-up-update-and-go-back), hold it until you delete them. After [restoring an older one](runbooks/restore.md), remove the person again.
- **The shop, sheet, accounts or mailbox** it came from or went to, your own lists, and Excel files downloaded before.

**Limits:** a photo can't be searched. Neither can a nickname or another spelling, so look for those too. [How it works](adr/0022-removing-a-customer.md).
