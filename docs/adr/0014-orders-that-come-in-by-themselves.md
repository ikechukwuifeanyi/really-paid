# 14. Orders come in by themselves, and wait for a person

Status: Accepted. 24 December 2026. The [roadmap](../../ROADMAP.md) shows which channels are ready.

## Context

Payments arrive by themselves. Orders are still pasted or typed, and an order nobody typed can't be matched. Owners take orders on WhatsApp, Instagram, by email and in online shops. They want one place that picks them up, and still want to type one when they like.

## What each channel allows

Read on 24 December 2026, at the companies' own pages.

| Channel | What an owner can do alone | What stands in the way |
|---|---|---|
| [WooCommerce](https://developer.woocommerce.com/docs/apis/rest-api/v3/webhooks/) | Everything. Each order is sent signed, with its lines and prices | It stops sending after more than five failures in a row, so missed orders must also be looked up, with a [key that only reads](https://developer.woocommerce.com/docs/apis/rest-api/authentication/) |
| Any tool that calls a web address | Everything, as with payments today | The owner says what each field means, once |
| Email | A mailbox used only for orders | Reading a whole Gmail box is a [restricted right](https://developers.google.com/workspace/gmail/api/auth/scopes), with a yearly security review for whoever stores it |
| WhatsApp, on a number of its own | Its official service, with the owner's own account at Meta | Customers must write to that number |
| WhatsApp, on the number already on the owner's phone | Not alone | [Only an approved partner of Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users) can link it. Broadcast lists and disappearing messages then stop working, and group chats are never passed on |
| Instagram | Its official service, for the owner's own account | Meta describes [a review](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/app-review/apps-for-your-own-business) of the app first. Whether one owner's own copy can skip it is not proven |

## Options

- **Copy the owner's WhatsApp through an unofficial library:** works today with any number, and can get that number banned. The shop would lose its customers.
- **An assistant that reads every chat, and approves and answers alone:** the least work for the owner. It would hold people's private talk, and nobody could say how often it is wrong.
- **One waiting list.** Each channel puts what came in there, as it came.

## Decision

1. **One waiting list for all.** A channel does for orders what a connection does for payments: it checks the signature, saves the original first, and translates. It can't approve, match or reply.
2. **An order from a shop is already in fields,** so nothing reads it. **A chat message is read by our own rules at once,** free and inside the copy. AI only if the owner allows that for the channel, within the same limit.
3. **A person still approves,** until a channel has a record that shows how often it was right.
4. **"I have paid" in a chat is never evidence.** It can only point to an order.
5. **Matching by itself only when it can't be anything else:** the transfer carries the order's number, the amount is exact, the money is confirmed and not said to be going back, and only one order fits. Off until the owner turns it on, always undoable, and listed as done by the program.
6. **Only what may be an order is kept.** Everything else that a chat channel sends is dropped after a short time.

In this order: WooCommerce and any tool, email, WhatsApp on a number of its own, Instagram, then WhatsApp on the phone's number through a partner.

**As built, for shops:** an order that comes in fields becomes an order at once, not a message, so approving it is one step. The shop's later changes are followed until a person changes it here. After that nothing is overwritten, and a person settles the difference.

**As built, for chats:** their words never enter the history that can't be erased. That holds only a fingerprint of each message. What may be an order moves to the waiting messages, and the rest is erased after a day. Until then the owner can see it, because an order taken for talk is worse than talk taken for an order.

## Consequences

The database, the checks and the screens stay as they are: a new channel is a folder, as a new bank is. A copy must be on the internet to receive anything. Holding strangers' messages raises the bar for [privacy](../privacy.md), so chat channels come after shops.

## How we will know

For each channel, the shared tests: sent twice, late, cut off, forged and out of order, and one order comes out. In a shop: the share of orders that nobody had to type, and how many of them a person had to correct.
