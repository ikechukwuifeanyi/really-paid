# 6. Write once, and look before trying again

Status: Accepted. 23 December 2026.

## Context

When another system accepts an order and its reply is lost, trying again creates a second order.

## Options

- **Try once and give up:** orders go missing.
- **Try until it works:** orders are doubled.
- **Record, write, look, then try again.**

## Decision

Approval and the instruction to write are saved in one transaction. The worker sends the order with our number on it. If the reply is lost, the state is "not sure", and the worker looks for our number before it tries again.

## Consequences

No doubled or lost orders where the other system can be searched. Where it can't, a person is asked.

## How we will know

Crash and lost-reply tests.
