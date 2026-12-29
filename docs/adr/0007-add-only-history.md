# 7. What arrived is never rewritten

Status: Accepted. 23 December 2026.

## Context

People will argue about whether money came. The record is only useful if it can't be quietly changed.

## Options

- **Trust the code:** one bug or stolen login rewrites the past.
- **A chain of fingerprints:** shows tampering, but is more than one small business needs.
- **Limited rights.**

## Decision

The app signs in with a login that can add but not edit or delete messages, evidence, payments or history. Migrations use a separate owner login, which the app never holds. The migration step creates the limited login, so this works on hosts that hand out one all-powerful login.

## Consequences

Bugs and stolen app logins can't rewrite the past. Expiry and erasure need one separate, tested routine. Whoever controls the server can still change anything, and we say so.

## How we will know

Permission tests run on every change. Each new table adds its own.
