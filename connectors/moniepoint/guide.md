# Moniepoint POS

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live account.

## Where the facts come from

Read on 23 December 2026: [webhooks](https://teamapt.atlassian.net/wiki/spaces/EI/pages/1492648078/Webhooks) (updated 26 August 2026), [subscriptions](https://teamapt.atlassian.net/wiki/spaces/EI/pages/1651605514) (28 April 2026), [response codes](https://teamapt.atlassian.net/wiki/spaces/EI/pages/4028628993) (22 December 2026) and the [API description](https://api.pos.moniepoint.com/v3/api-docs).

| Choice | Why |
|---|---|
| Amounts are read as kobo | The page says "smallest currency units", but explains 25300 as "twenty-five thousand, three hundred naira". **Not proven** |
| A time with no zone is Nigerian | In the page's two examples, the header's clock and the message's own time are one hour apart |
| Status and code must agree | The example says `COMPLETED` and `20000`; the field list says `APPROVED` and `00` |
| Only card purchases and POS transfers count | The page doesn't say which way the money goes for card transfers, general transfers, collections, pay codes and Boom |
| The number we keep is `transactionReference` | It is "always unique per transaction". The webhook's own number is unique per message, which is not the same |

## Verify it with a live account

1. Pay ₦101.50 by card and again by transfer. The screen must say ₦101.50 both times.
2. Send a transfer to the account number, not through the POS. Does a message come?
3. Ask Moniepoint to reverse a payment. Does a message come?
4. Withdraw cash. Nothing may be counted.
