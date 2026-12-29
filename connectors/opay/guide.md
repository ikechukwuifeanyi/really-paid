# OPay Checkout

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live account.

## Where the facts come from

Read on 24 December 2026, in the documents for Nigeria: [callbacks](https://documentation.opaycheckout.com/payment-notifications-callbacks.html), [their signature](https://documentation.opaycheckout.com/callback-signature.html) and [starting a payment](https://documentation.opaycheckout.com/cashier-create.html). OPay has no file for AI tools.

| Choice | Why |
|---|---|
| The signature is checked with the private key, over eight parts | Its page gives the code. The calculator on the same page gives the same answer as ours |
| Only those eight parts are read | So nothing on the screen can have been changed on the way |
| Amounts are read as kobo | Every other page says "cent unit". This one says only "in NGN". **Not proven.** If it is wrong, amounts show a hundred times too small, never too large |
| A payment sent back is only pointed out | The page does not say if the amount is then the payment or the refund |

## Verify it with a live account

1. Pay ₦101.50. The screen must say ₦101.50.
2. Refund a part of it. Something must need attention.
