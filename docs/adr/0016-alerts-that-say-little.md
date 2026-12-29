# 16. Alerts say that something waits, and not what

Status: Accepted. 24 December 2026. It adds a second way out to [decision 9](0009-guarded-operations.md).

## Context

An owner should hear of a problem while Really Paid is closed. An alert is read on a locked phone, in a channel others can open, or in a mailbox, and it passes through other companies.

## Options

- **A service that sends alerts for us:** easy, and one more company between a shop and its owner.
- **An app of our own in the stores:** an account, a review and an update for each phone.
- **The browser's own alerts, a channel in Slack, and the owner's own mail account.**

## Decision

The third. An alert counts what waits, by kind, and leads to the screen. It never holds a name, a number, an amount or a reference.

- **To a phone,** closed so that only that browser can open it ([RFC 8291](https://www.rfc-editor.org/rfc/rfc8291)). Only the browser makers' own services are written to.
- **To Slack,** through a webhook that can write to one channel and read nothing.
- **By email,** from the owner's own account. Mail is not a web request, so it can't go through the guarded client. It follows the same rules: a public address, checked once and used as it was checked, a certificate that must be right, and a time limit. It can send one kind of message to the one address the owner saved.

Each address is sealed like a key, because whoever has it can write there. One thing is told once, and again only when it was settled and came back. An alert that can't go out is tried again for a day. A place that is gone ends by itself, and Settings says so.

## Consequences

People must open the app to see what it is about. Alerts to a phone need HTTPS, and on an iPhone the app must first be on the Home Screen. A copy that is switched off can't say so: use an outside check on `/readyz`.

## How we will know

[alerts.test.ts](../../tests/alerts.test.ts): the standard's own example, byte for byte; strange addresses; two rounds at once; and a mail server that refuses, lies or offers no encryption.
