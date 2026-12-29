# 18. An open screen updates itself, and what matters asks first

Status: Accepted. 24 December 2026.

## Context

Money and orders arrive while someone looks at a screen. A screen that shows how things were an hour ago leads to goods released by mistake. So does a button that acts at a touch.

## Options

- **Ask the server every few seconds:** simple, and nearly always for nothing, on phones that pay for data.
- **Send each change to the screen:** a second way for private data to leave, with its own rules about who may see what.
- **Say only that something changed, and let the screen ask for itself again.**

## Decision

The third. The database says "changed" when a table that a screen shows is written to. One connection listens for the whole program, and each open page has a quiet line to it. The page then asks for itself as it always does, so the same gate decides what is shown.

- **It never changes under someone's hands.** While a pop-up is open or a form is half filled in, it waits.
- **A form that changes something carries what the person saw.** If that is no longer how things stand, nothing is saved and it says so.
- **Nothing is missed in between.** A page says when it was drawn, and is told at once if something changed since.
- **A hidden page gives its line back,** and catches up when it is looked at.

Every action is on [one list](../../tests/asking-first.test.ts) that says whether it asks first. A new one can't be added without deciding.

## Consequences

One more database connection, and one open line for each page in view. Without a script the page still works, and is as old as when it was opened.

## How we will know

[changes.test.ts](../../tests/changes.test.ts), and the first-day walk in a real browser, which waits for messages from outside and never loads a page again.
