# 4. AI suggests, code checks, a person approves

Status: Accepted. 23 December 2026.

## Context

A model can misread an order and sound certain. Orders come from strangers and may contain instructions.

## Options

- **Let AI create orders:** fastest, with silent mistakes.
- **No AI:** safe, but it leaves the typing.
- **AI drafts only.**

## Decision

The model gets the message and nothing else, has no tools, and returns words and quantities. Code matches products and prices. A person approves. AI never touches payments.

## Consequences

A wrong reading is caught before it matters, and the product works with AI off. A person still spends seconds on each order.

## How we will know

The [published test](../ai.md#the-test). Silent mistakes above 1% keep the feature marked as experimental.
