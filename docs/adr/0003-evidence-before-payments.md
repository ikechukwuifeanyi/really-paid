# 3. Evidence first, then payments

Status: Accepted. 23 December 2026.

## Context

One transfer can appear as a POS message, a bank alert and a statement line. Counting it three times is the worst mistake this product could make.

## Options

- **Save each arrival as a payment and remove repeats later:** simple, but every total is wrong until then, and removal loses history.
- **Choose one source as the truth:** none of them sees everything.
- **Keep evidence apart, and join it.**

## Decision

Every arrival is evidence. Evidence about the same money is joined to one payment. A payment's trust, claimed, reported or confirmed, comes from its best current evidence and is never typed in. Joins can be undone and stay in the history.

## Consequences

Any figure can be traced to its source, and a wrong join is repairable. There are more tables, and joining rules need care. The database itself refuses evidence that supports two payments, and settlements posing as payments.

## How we will know

The "same money, many sources" test. One real double count reopens this.
