# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

### Payments

- Reports of the same money are joined into one payment, with the evidence kept.
- Bank statements from Excel and CSV files, checked before they count.
- Connections for Moniepoint POS, Paystack, Flutterwave, Monnify, Nomba, Squad, OPay Checkout and Kuda Business, and a way to connect any tool that can call a web address.
- Bank alerts by email, counted only with the bank's own signature and for the owner's own account.
- A warning when Paystack or OPay says that a payment is going back, on the payment and on its order.
- Refunds in parts, settlements split into their payments, and hourly catch-up with Paystack and Flutterwave.
- Many messages at once are read in seconds.
- A warning when a connection goes quiet, changes its format or uses a wrong key.

### Orders

- Orders written to a WhatsApp number of the shop. Several short messages become one, talk is erased after a day, and a person makes the order.
- Orders by email, from a mailbox used only for that.
- Orders from any other shop or form, once the owner has said what its fields mean. An order in the customer's own words waits for a person.
- Orders from WooCommerce arrive by themselves, follow changes made in the shop, and wait for approval.
- Orders typed, pasted, or shared from an Android phone.
- Orders from a PDF, without AI, and from a photo or a scan, with it. The file stays beside the order.
- Messages filled in from the price list, by built-in rules or by a choice of AI: OpenAI, Google, DeepSeek or Anthropic.
- Customer, product and balance lists from Excel or CSV, with preview and undo.
- Approval of the exact version shown, matching with suggestions and undo, and export to Excel.
- Approved orders go to Google Sheets as rows, or to Zoho Books as draft quotes, by themselves and never twice.

### App

- Open screens update by themselves when something arrives, and wait while someone types.
- Everything that touches money, orders, keys or people says what will happen and asks first.
- Alerts on a phone, in Slack and by email, which never name a customer or an amount.
- Settings in one place: look, automatic matching, AI, people, backups and system.
- A backup each night, checked by reading it back, with a warning when one is missing.
- How the copy is doing, its version, and a look for a newer one.
- Payments that name an order can be matched by themselves. Off until the owner turns it on, and always undoable.
- Connections in four tabs: payments, orders, where orders go, and other tools.
- Home: one short list of what needs a person. Each line opens a page with every case and what to do.
- Ask AI: a helper that looks things up, docked, floating or full screen on a phone.
- Light and dark themes, search, filters and a help screen.
- A second step at sign-in: a code from an app on the phone, with spare codes for a lost one.
- A copy of everything about one customer, and removing them for good without changing a total.
- Owner and staff roles, with invitations that work once.

### Running a copy

- `bash install`, a guided installer.
- `deploy/demo`, a second copy filled with a made-up shop.
- Automatic HTTPS, and backup, update, rollback and restore in one command each.
