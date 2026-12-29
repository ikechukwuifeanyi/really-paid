# Paystack

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live account.

## Where the facts come from

Read on 23 and 25 December 2026: [webhooks](https://paystack.com/docs/payments/webhooks/), [refunds](https://paystack.com/docs/payments/refunds/) and the [API description](https://github.com/PaystackOSS/openapi) (17 December 2026).

| Choice | Why |
|---|---|
| Only the newer signature is accepted | The older one is made with the secret key, which can move money |
| A message signed more than 300 seconds away is refused | Paystack's own rule. It signs each new try again, so nothing is lost |
| Test mode never counts | Test and live messages look alike. Only `domain` differs |
| Only `refund.processed` takes money off | Until then nothing has been sent back, and it can still fail |
| A refund that has begun, or a dispute, warns on its payment | Goods should wait. A finished refund ends the warning, and so does a person |
| Each refund is kept apart | One payment can be refunded in parts. `refund_reference` tells them apart |
| A refund without that number still counts, with a warning | Hiding it would show money the business no longer has |

## Looking records up

The shapes come from Paystack's own [example answers](https://github.com/PaystackOSS/doc-code-snippets) (17 December 2026) and its API description. Where they differ, we accept both.

| Choice | Why |
|---|---|
| The secret key is optional | It can move money. We found no key limited to reading |
| Payments marked `reversed` are asked for 180 days back | The list goes by the day of the payment, and a bank can take one back much later |
| `reversed` with a finished refund is not warned about again | Paystack writes it after any finished refund, and does not say if a part is different |
| The same refund has two numbers | A message gives `refund_reference`; the list gives `id`. The larger total counts, never the sum of both |
| Only a lump sum with the status `success` is read | Until then its contents can change |
| A refund belongs to a lump sum by its `settlement` | The example is empty, so this is unproven. A wrong guess shows as "not explained" |

## Verify it with an account

1. In test mode: a payment shows "it came from test mode: it was read correctly".
2. In live mode: pay ₦101.50, and compare the amount and the fee with Paystack's own page.
3. Refund ₦50, then ₦20. The payment must show ₦70.00 sent back. Do both messages have a `refund_reference`?
4. While a refund waits, its payment must say that the money may be going back.
5. Add the secret key, and compare one lump sum with the bank statement.
