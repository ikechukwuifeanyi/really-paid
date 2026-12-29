# Squad

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live account.

## Where the facts come from

Read on 24 December 2026: [webhooks](https://docs.squadco.com/webhook-direct-url/webhook-and-direct-url), [signatures](https://docs.squadco.com/webhook-direct-url/signature-validation), [virtual accounts](https://docs.squadco.com/Virtual-accounts/api-specifications), [starting a payment](https://docs.squadco.com/Payments/Initiate-payment) and [refunds](https://docs.squadco.com/Others/refund-api). Squad has no file for AI tools, and its older documents say that they are out of date.

| Choice | Why |
|---|---|
| Two kinds of message are read | An ordinary payment, and one into an account made for a customer. Their shapes and signatures differ |
| An ordinary amount is kobo, and the other is naira | The first is sent back in the unit it was asked for in, "10000 = 100NGN". The second is written "222.00" |
| The signature is checked with the secret key | Its page gives an example message and hash. We worked it out by hand, and it agrees |
| In versions 2 and 3, six parts are signed | The page lists them. The date and the names are not among them |
| An ordinary time covers two hours | It names no zone, and in the page's examples it is one or two hours ahead of the clock inside the payment number |

**Not proven:** which zone those times are in, and whether money that Squad holds back is announced again when it is let go.

## Verify it with a live account

1. Pay ₦101.50 by card and by transfer. The screen must say ₦101.50, with a time no more than two hours early.
2. If Squad made accounts for your customers, pay into one of them.
3. Refund one payment. Does any message come?
