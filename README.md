<div align="center">

<img src="brand/mark.svg" alt="" width="72">

# Really Paid

**Know which customer orders are really paid.**

Your customer says "I have paid". Really Paid checks your bank, your POS and your payment companies, and shows you if the money truly came.

[![checks](https://github.com/ikechukwuifeanyi/really-paid/actions/workflows/checks.yml/badge.svg)](https://github.com/ikechukwuifeanyi/really-paid/actions/workflows/checks.yml)
[![Licence: Apache 2.0](https://img.shields.io/badge/licence-Apache%202.0-1f5c33)](LICENSE)

[Try it](#try-it) · [What it connects to](#what-it-connects-to) · [Common questions](#common-questions) · [Guide](docs/guide.md) · [For developers](#for-developers)

<img src="docs/video/really-paid-demo.webp" width="830" alt="The demo, 78 seconds: a customer writes that they have paid. Really Paid connects the money, counts it once, shows what is real, and matches it to the order.">

<sub>The whole demo, with captions. <a href="docs/video/really-paid-demo.mp4?raw=true">Download it with sound</a> (3 MB).</sub>

<img src="docs/pictures/logos/moniepoint.svg" width="40" alt="Moniepoint POS">
<img src="docs/pictures/logos/paystack.svg" width="40" alt="Paystack">
<img src="docs/pictures/logos/flutterwave.svg" width="40" alt="Flutterwave">
<img src="docs/pictures/logos/opay.svg" width="40" alt="OPay Checkout">
<img src="docs/pictures/logos/kuda.svg" width="40" alt="Kuda Business">
<img src="docs/pictures/logos/monnify.svg" width="40" alt="Monnify">
<img src="docs/pictures/logos/nomba.svg" width="40" alt="Nomba">
<img src="docs/pictures/logos/squad.svg" width="40" alt="Squad by GTCO">
<img src="docs/pictures/logos/whatsapp-business.svg" width="40" alt="WhatsApp">
<img src="docs/pictures/logos/woocommerce.svg" width="40" alt="WooCommerce">

</div>

## The problem

A customer orders on WhatsApp and pays by bank transfer. They send a screenshot. Is it real?

So you open your bank app. You check the POS. You scroll through alerts. You do it again for the next customer, while people wait. A fake alert, a missed payment or the same money counted twice can cost you.

## What Really Paid does

1. **It collects.** Payments come in from your bank statement, POS and payment companies. Orders come in from WhatsApp, your website, email, a photo, or your own typing.
2. **It checks.** The same money seen in three places is counted once. Each payment says how sure we are.
3. **It matches.** Each payment meets its order. You see who paid, who paid part, and who still owes you.
4. **It asks you.** When something is not clear, it asks one simple question. You decide.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/home-dark.png">
  <img src="docs/pictures/home-light.png" alt="The home screen of Really Paid: money that is really paid in the last seven days, and a short list of what needs an answer">
</picture>

Every payment has one of three labels:

| Label | What it means | Give out the goods? |
|---|---|---|
| **Confirmed** | Your bank statement or payment company shows the money | Yes |
| **Reported** | A signed message says it was paid | Check your bank app, or wait |
| **Not proven** | Only someone's word | Not yet |

**Really Paid can never move your money.** It only looks. It is free, open source, and runs on your own computer or server.

## What you can do with it

| | |
|---|---|
| **See what needs you** | Home shows a short list: money with no order, a customer who paid too little, a payment that may be going back |
| **Turn a chat into an order** | Paste a customer's message. The products and prices are filled in from your own list |
| **Read a PDF or a photo** | Send a purchase order or a handwritten list, and keep it beside the order |
| **Match payments to orders** | Full payments, part payments, one payment for many orders, and refunds. Every match can be undone |
| **Ask AI** | "Who has not paid?" "Did Ada pay?" The answer comes from your records |
| **Get an alert** | On your phone, in Slack or by email, when something needs you |
| **Send orders on** | To Excel, Google Sheets or Zoho Books, each order once |
| **Add your staff** | Each person has their own sign-in, so you see who did what |
| **Use AI, or don't** | It is off until you turn it on. It reads messages. It never sees your payments or approves an order |
| **Keep your data safe** | A backup every night, a second step at sign-in, and one place to export or remove a customer |

| One payment, seen in two places | Ask, and get the answer |
|---|---|
| ![A confirmed payment, with the bank statement and the bank alert that show it](docs/pictures/payment.png) | ![Ask AI answering who has not paid](docs/pictures/co-pilot.png) |

## What it connects to

**Payment companies and POS**

<table>
  <tr>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/moniepoint.svg" width="56" alt=""><br><b>Moniepoint POS</b><br><sub>Card payments and transfers</sub></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/paystack.svg" width="56" alt=""><br><b>Paystack</b><br><sub>Payments, refunds and payouts</sub></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/flutterwave.svg" width="56" alt=""><br><b>Flutterwave</b><br><sub>Payments and refunds</sub></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/opay.svg" width="56" alt=""><br><b>OPay Checkout</b><br><sub>Payments on your website</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/kuda.svg" width="56" alt=""><br><b>Kuda Business</b><br><sub>Transfers into your account</sub></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/monnify.svg" width="56" alt=""><br><b>Monnify</b><br><sub>Transfers, cards, refunds and payouts</sub></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/nomba.svg" width="56" alt=""><br><b>Nomba</b><br><sub>Transfers, POS and online payments</sub></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/squad.svg" width="56" alt=""><br><b>Squad by GTCO</b><br><sub>Card, transfer and USSD payments</sub></td>
  </tr>
</table>

**Any other bank or app**

<table>
  <tr>
    <td align="center" valign="top" width="276"><img src="docs/pictures/logos/statement.svg" width="56" alt=""><br><b>Any bank</b><br><sub>Your statement, as an Excel or CSV file</sub></td>
    <td align="center" valign="top" width="276"><img src="docs/pictures/logos/bank-alerts.svg" width="56" alt=""><br><b>Bank alerts by email</b><br><sub>Money-in alerts that your bank signed</sub></td>
    <td align="center" valign="top" width="276"><img src="docs/pictures/logos/anything.svg" width="56" alt=""><br><b>Any app that can call a web address</b><br><sub>Payments, also through Zapier or n8n</sub></td>
  </tr>
</table>

**Where your orders come in**

<table>
  <tr>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/whatsapp-business.svg" width="56" alt=""><br><b>WhatsApp</b><br><sub>A number used only for orders</sub></td>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/woocommerce.svg" width="56" alt=""><br><b>WooCommerce</b><br><sub>Your WordPress shop</sub></td>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/mail-orders.svg" width="56" alt=""><br><b>Email</b><br><sub>Messages to your order mailbox</sub></td>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/orders.svg" width="56" alt=""><br><b>Any shop or form</b><br><sub>Your own site or form</sub></td>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/typed.svg" width="56" alt=""><br><b>Typed or sent</b><br><sub>Typing, pasting, PDF or photo</sub></td>
  </tr>
</table>

**Where your orders and alerts go**

<table>
  <tr>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/excel.svg" width="56" alt=""><br><b>Excel</b><br><sub>Approved orders, as a file</sub></td>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/google-sheets.svg" width="56" alt=""><br><b>Google Sheets</b><br><sub>A row for each product</sub></td>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/zoho-books.svg" width="56" alt=""><br><b>Zoho Books</b><br><sub>A draft for each order</sub></td>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/slack.svg" width="56" alt=""><br><b>Slack</b><br><sub>Alerts for your team</sub></td>
    <td align="center" valign="top" width="166"><img src="docs/pictures/logos/phone.svg" width="56" alt=""><br><b>Phone and email</b><br><sub>Alerts for you</sub></td>
  </tr>
</table>

**AI, if you want it**, with your own key and a monthly limit

<table>
  <tr>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/openai.svg" width="56" alt=""><br><b>OpenAI</b></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/google.svg" width="56" alt=""><br><b>Google Gemini</b></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/deepseek.svg" width="56" alt=""><br><b>DeepSeek</b></td>
    <td align="center" valign="top" width="207"><img src="docs/pictures/logos/anthropic.svg" width="56" alt=""><br><b>Claude by Anthropic</b></td>
  </tr>
</table>

Bank statements, typed orders, Excel, and the connections for any app, shop or form are ready. The rest are in *beta*: they pass our tests, but have not been tried with a live account yet. More are on the [roadmap](ROADMAP.md).

## Try it

You need [Docker](https://docs.docker.com/get-started/get-docker/) and [Git](https://git-scm.com/downloads). Then type these three lines:

```bash
git clone https://github.com/ikechukwuifeanyi/really-paid.git
cd really-paid
bash install
```

The installer checks your computer, asks what you want, and opens Really Paid in your browser. Press **1** for a demo shop that is already filled in, or **2** for your own.

| If you know what you want | Type |
|---|---|
| A demo shop | `deploy/demo` |
| Your own, on this computer | `deploy/start` |
| Your own, on the internet | `deploy/start https://paid.example.com` |

New to this? [Your first day](docs/guide.md) shows each step with pictures.

## Common questions

<details>
<summary><b>How do I know if a bank transfer alert is fake?</b></summary>

An alert or a screenshot is only a claim. The money is real when your own bank shows it. Really Paid marks a payment **Confirmed** only when your bank statement or payment company shows it, and **Not proven** when all you have is someone's word.
</details>

<details>
<summary><b>My POS and my bank both show the same payment. Is it counted twice?</b></summary>

No. They are joined and counted once. When we can't tell, we ask you before we count it.
</details>

<details>
<summary><b>Can it send or withdraw my money?</b></summary>

No. No part of it can move money. It only reads.
</details>

<details>
<summary><b>Who can see my data?</b></summary>

You, and the people you invite. Your records stay on your own computer or server. Only what you turn on goes out, such as Google Sheets or AI. See [privacy](docs/privacy.md).
</details>

<details>
<summary><b>Do I need AI?</b></summary>

No. Everything works without it. AI only helps to read messy messages and photos, and a person checks every order.
</details>

<details>
<summary><b>Does it only work in Nigeria?</b></summary>

It is made for businesses in Nigeria first: naira, Nigerian banks and payment companies. Statements from any bank can be read, if you can get them as Excel or CSV.
</details>

<details>
<summary><b>What does it cost?</b></summary>

Nothing. It is open source under Apache 2.0. You pay only for what you choose to add, such as a server or an AI key.
</details>

## For developers

Really Paid is a self-hosted payment reconciliation app: it takes webhooks, bank statements and orders, removes duplicates, and matches payments to orders. It is built with TypeScript, Next.js, React and PostgreSQL.

```mermaid
flowchart LR
    P[POS, banks,<br/>gateways, files] --> E[Evidence<br/>original kept]
    E --> J{Same money?}
    J -- yes --> Y[One payment]
    J -- unsure --> A[Ask a person]
    O[Orders from a shop,<br/>pasted or typed] --> D[Draft] --> C[Checks] --> V[Person approves]
    Y --> M[Matched]
    V --> M
    V --> S[Excel, Google Sheets<br/>or Zoho Books]
    M --> N[Home:<br/>what needs you]
```

Three decisions worth reading:

- [Everything that arrives is evidence](docs/adr/0003-evidence-before-payments.md), and the database refuses to count it twice.
- [Named operations, not addresses](docs/adr/0009-guarded-operations.md), so a payment company's key is never used to send money.
- [Look before trying again](docs/adr/0006-write-once.md), so a lost reply never makes a second order.

### Run it from source

You need Node.js 24 or newer, [pnpm](https://pnpm.io/installation) and Docker.

```bash
pnpm install
docker compose up --detach --wait
cp .env.example .env
node --env-file=.env src/db/cli.ts     # prepare the database
pnpm dev                               # http://localhost:3000
scripts/check                          # format, types, documents and tests
```

### Where things are

| Folder | What is in it |
|---|---|
| [`connectors/`](connectors) | One small folder for each bank, POS or shop. Copy [`example`](connectors/example) to add one |
| [`src/core/`](src/core) | The money, matching and order rules, with no database or web code |
| [`src/db/`](src/db) and [`migrations/`](migrations) | The database |
| [`src/app/`](src/app) | The screens |
| [`deploy/`](deploy) | Install, back up, update and go back |
| [`docs/`](docs/README.md) | Everything written down |

AI coding tools can start from [`llms.txt`](llms.txt).

## Documents

| Use it | Understand it | Build on it |
|---|---|---|
| [Your first day](docs/guide.md) | [What it is for](docs/product.md) | [Contributing](CONTRIBUTING.md) |
| [Install, back up, update](docs/operations.md) | [Architecture](docs/architecture.md) | [Add a connection](docs/connections.md) |
| [When a payment looks wrong](docs/runbooks/wrong-payment.md) | [Security](docs/security.md) and [privacy](docs/privacy.md) | [Testing](docs/testing.md) |
| [What changed](CHANGELOG.md) | [How AI is used](docs/ai.md) | [Roadmap](ROADMAP.md) |

## Help us

The best help is a connection to a bank, POS or shop that you use. Start with [contributing](CONTRIBUTING.md). Found a security problem? Tell us [privately](SECURITY.md).

## Licence

[Apache 2.0](LICENSE). Made by [Ifeanyi Ikechukwu](https://github.com/ikechukwuifeanyi). Product names and logos belong to their owners. They did not make or approve Really Paid.
