# Flutterwave

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live account.

## Where the facts come from

Read on 24 December 2026, in the [file Flutterwave writes for AI tools](https://developer.flutterwave.com/llms-full.txt): webhooks (updated 14 December 2026), webhooks for the newer version (17 December 2026), refunds, and the lists of [transactions](https://developer.flutterwave.com/api/transactions/get-all-transactions) and [refunds](https://developer.flutterwave.com/api/transactions/get-all-refunds).

| Choice | Why |
|---|---|
| Two forms are read | Most accounts are on version 3, which sends the secret hash itself in `verif-hash`. Version 4 signs the whole message in `flutterwave-signature` |
| The number we keep is `flw_ref` | A refund names its payment by it. The page warns that the refund's transaction number is another one |
| For a transfer, a `flw_ref` of 30 digits is the bank's own number | The page says that the session ID is returned there |
| When the customer also pays the fee, the smaller amount counts | It is what the order costs |
| Only a refund marked `completed…` counts | It has left the shop's balance. The page says that the customer may get it later |
| Refunds are asked for in shorter and shorter times | They come twenty at a time, and the page names no way to ask for the next twenty |

**Not proven:** that a refund's message never comes in another currency. It names none, so naira is assumed.

## Verify it with a live account

1. Pay ₦101.50 by card and again by transfer. The screen must say ₦101.50 both times.
2. Refund ₦100 of one. It must be taken off the right payment, once.
3. Turn on looking up. Nothing new may appear.
