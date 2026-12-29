# Monnify

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live account.

## Where the facts come from

Read on 24 December 2026, in the pages listed in [Monnify's index for AI tools](https://developers.monnify.com/llms.txt): [webhooks](https://developers.monnify.com/docs/webhooks.md), [event types](https://developers.monnify.com/docs/webhooks/event-types.md), [refunds](https://developers.monnify.com/docs/collections/manage-payments/refunds.md) and [common AI mistakes](https://developers.monnify.com/docs/ai/common-mistakes.md).

| Choice | Why |
|---|---|
| The signature is checked with the secret key | Its page gives an example message, key and hash. Ours agrees |
| Amounts are naira, as a number or as text | Its page says so, and its examples show both |
| Dates are read day first, or year first | Its examples show both. A time without a zone is Nigerian |
| The fee is what was paid, less what will be settled | The message names both, but no fee |
| Paid, overpaid and partly paid all count | In each the money named has arrived |
| Test messages are refused | Monnify does not sign them |

**Not proven:** that the hash is made over the message exactly as it is sent. Monnify's own page still lists this as a question. If it is not, every message is refused, and the connection's page says so.

## Verify it with a live account

1. Pay ₦101.50 by transfer and by card. The screen must say ₦101.50 both times.
2. Refund ₦100 of one. It must be taken off the right payment.
3. Wait for the next settlement. It must list its payments, and add no money.
