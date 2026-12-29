# 17. Mail is read from the owner's own mailbox, and a bank's only with its signature

Status: Accepted. 24 December 2026. It adds a way in beside [decision 9](0009-guarded-operations.md).

## Context

Every bank emails alerts, and some customers email orders. But anyone can write "from your bank" on an email, and anyone with an account at that bank has real alerts of their own to pass on.

## Options

- **A mail address of ours for each copy:** a service of ours in the middle of every shop.
- **An app that signs in to the owner's Google or Microsoft account:** a yearly paid review, and access to private mail.
- **A mailbox used only for this, opened with its address and password.**

## Decision

The third. It is opened over an encrypted line, to a public address that was checked, and for reading only: nothing is marked, moved, sent or deleted.

An alert counts as **reported** money only if all of this holds:

1. The bank's own signature ([DKIM](https://www.rfc-editor.org/rfc/rfc6376)) covers the whole message, its sender, its recipient and its subject.
2. The sender is the address the owner gave.
3. It is for the account, and was first sent to the address, of the alert that the owner showed us.
4. It says clearly that money came in, in naira.

An email with an order proves nothing. It takes the same path as a message in a chat: a person reads it and makes the order.

If the signature can't be checked just now, the alert waits for up to a day. What is refused is told to the owner, because it may be a cheat or a wrong setting.

## Consequences

Alerts must be forwarded automatically, because forwarding by hand breaks the signature. Alerts written as one sentence can't be read. Outlook.com accepts no password from other apps, so it doesn't work.

## How we will know

[mailbox.test.ts](../../tests/mailbox.test.ts): edited, unsigned, half-signed and wrongly signed alerts, a cheat's own real alert, two senders on one email, and a mail server that breaks off, starts its numbers again or can't prove who it is. No bank's real alert has been tried yet.
