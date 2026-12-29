# WhatsApp

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live number.

## Where the facts come from

Read on 24 December 2026 at Meta: [webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview) and [the shape of a message](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages).

| Choice | Why |
|---|---|
| Any Verify token is right | The private address already proves that it is ours |
| Messages up to 3 MB are taken | Meta can put many updates in one |
| News that a message was sent or read is dropped at the door | It says nothing about an order |
| A message's number is kept only as a fingerprint | It can hold the customer's phone number |
| A cart is an order, but its prices are not used | Meta does not say clearly in which unit they are |
| `from_user_id` is used when `from` is missing | A customer can show a name instead of a number |

## Not known yet

- How a message in a group looks.
- The unit of `item_price` in a cart.

## Verify it with a number

1. Save the address at Meta. It must be accepted at once.
2. Write "2 bags of rice", then "to Yaba", from another phone. After two quiet minutes, one message must wait here.
3. Write "good morning". It must be shown on the connection's page, and be gone the next day.
