# 22. Removing a customer takes away words, never amounts

Status: Accepted. 24 December 2026. It is the one exception to [decision 7](0007-add-only-history.md).

## Context

A customer may ask what is kept about them, and ask to be removed. The same name is in orders, payments, messages, lists and the untouched originals. History is add-only, so the app has no right to change any of them. Two customers can also share a name.

## Options

- **Delete the orders and payments:** the totals and the books would change.
- **Seal each customer's words with a key of their own, and lose the key:** we can't know whose words are in a message when it arrives.
- **Take the words away, and leave the rest.**

## Decision

The third.

1. The owner looks for a name, a phone number or both, and ticks what is about this person. What only might be theirs is not ticked.
2. A copy can be downloaded first.
3. Names, phones, notes and messages are replaced. Amounts, dates, products, matches and approvals stay.
4. An original file or message is emptied whole, because it can't be changed in part. Its fingerprint stays, so the same one can't be counted again.
5. One function in the database does this, and it can only take words away. The app's login still can't change or delete history.
6. If a shop sends that order again, or a payment company that payment, it stays without a name. Their numbers are remembered for this.
7. A payment matched to their order is offered and not ticked, because someone else may have paid.

## Consequences

It can't be undone. An original that is emptied can't be read again. Nightly backups made before still hold the name until newer ones replace them, others until the owner deletes them, and other places, such as the shop itself, are named for the owner to clear.

## How we will know

[removing.test.ts](../../tests/removing.test.ts) removes a customer from a filled shop, then looks for them in every column of every table, and compares the totals.
