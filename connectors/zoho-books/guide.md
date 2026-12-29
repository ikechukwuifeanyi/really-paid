# Zoho Books

The steps an owner follows, and what to know, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests against a made-up account, and has not been tried with a live one.

## Where the facts come from

Read on 24 December 2026: [introduction and limits](https://www.zoho.com/books/api/v3/introduction/), [sign-in](https://www.zoho.com/books/api/v3/oauth/), [quotes](https://www.zoho.com/books/api/v3/estimates/), [contacts](https://www.zoho.com/books/api/v3/contacts/), [self client](https://www.zoho.com/developer/oauth/self-client/overview.html) and the [Nigerian plans](https://www.zoho.com/en-ng/books/pricing/).

| Choice | Why |
|---|---|
| A draft quote, which Zoho calls an estimate | Every plan has quotes. Sales orders start at the Professional plan. A line of an invoice needs a product that is already in Zoho |
| Something taken off the price is an "adjustment" | A quote has a place for it, and a line below zero is no product |
| Prices include tax | They are what the customer agreed to pay. **Not proven:** with tax switched on, compare a total |
| Our note is not sent | The notes on a quote can be read by the customer |
| `send` is not in the list of calls | So a quote can never be mailed from here |
| One pass is used for up to an hour | Zoho gives at most ten in ten minutes |

## Verify it with a live account

1. Approve an order with two products and one discount. The draft must have the same total.
2. Approve another for the same customer. There must still be one customer of that name.
3. Switch on VAT in Zoho Books, and approve one more. The total must stay the same, or the order must say that it differs.
