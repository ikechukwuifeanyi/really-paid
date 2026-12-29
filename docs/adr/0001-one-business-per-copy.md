# 1. One business per copy

Status: Accepted. 23 December 2026.

## Context

The product holds what customers buy, owe and pay. One mistake in shared software could show one business's data to another.

## Options

- **Shared by many businesses:** one update for all, but every query must be right for ever.
- **One copy each:** nothing to leak between, at the cost of one update per business.

## Decision

Each business has its own program, database, keys and backups. There is no business number in any table, and no setting to share.

## Consequences

Safer, and simple to explain. Each owner has to host and update a copy, which some won't want. A hosted service would be a new decision with its own security design.

## How we will know

Owners can deploy without a developer from the guide alone. If they can't, or won't, reopen this.
