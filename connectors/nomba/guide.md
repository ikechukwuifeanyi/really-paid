# Nomba

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live account.

## Where the facts come from

Read on 24 December 2026, in the [file Nomba writes for AI tools](https://developer.nomba.com/llms-full.txt): [webhooks](https://developer.nomba.com/docs/api-basics/webhook.md), checkout and recurring payments.

| Choice | Why |
|---|---|
| The signature is checked over nine parts | Its page lists them, with an example. Ours agrees. The amount is not among them |
| The time of the signature is not judged | Nomba signs again at each try, and says nothing of how far its clock may be off |
| Amounts are naira | Its page says that amounts are in the larger unit unless it says otherwise |
| Transfers in, card purchases and online checkout count | These are the kinds its page shows as money from a customer |
| A reversal keeps the number of its payment | It carries `transactionId`, and no other number |

**Not proven:** that the number on a reversal is the payment's own. If it is not, the reversal waits by itself, and the payment stays counted.

## Verify it with a live account

1. Pay ₦101.50 by transfer, at the POS and online. The screen must say ₦101.50 each time.
2. Ask Nomba to reverse one of them. It must be taken off the right payment.
3. Take out cash at the POS. Nothing may be counted.
