# 20. Approved orders go out as drafts, once

Status: Accepted. 24 December 2026. It adds to [decision 6](0006-write-once.md).

## Context

Shops keep their books in a sheet or in an accounting program, and type each order there again. Neither Google Sheets nor Zoho Books offers a way to say "write this only if it isn't there yet". A reply can be lost after the order was written.

## Options

- **Only the Excel file:** nothing can go wrong with it, but a person must put it in.
- **Write invoices or sales orders:** closer to the end result. In Zoho Books, a line of an invoice needs a product that already exists there, and sales orders need a dearer plan.
- **Write drafts, after looking for our own mark.**

## Decision

The third.

1. The approval and the instruction to send are saved together. Only the version that was approved goes out.
2. Each order carries a mark of ours. We look for it before each write, also the first. When it can't be known whether an order is there, nothing is written.
3. One program at a time holds an order, for longer than a try can take.
4. Zoho Books gets a **draft quote**, and Google Sheets gets **rows**. We never change, send or delete anything there.
5. An order that changes later goes out again as a new draft, after its new approval. The screen says to take the old one out.
6. Google Sheets is reached with a service account, which sees only the sheet that is shared with it. Zoho Books is reached with keys that the owner makes for this.

## Consequences

The first steps take the owner some minutes, because each makes keys of their own. A person still turns a quote into an invoice. If someone deletes our mark there, we can't find the order again.

## How we will know

[sending.test.ts](../../tests/sending.test.ts): every kind of failure at every call, two programs at once, and changes and cancellations in between, against made-up accounts that behave as the documents say. No live account has been tried yet.
