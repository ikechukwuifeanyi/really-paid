# 21. A second step at sign-in, that each person turns on

Status: Accepted. 24 December 2026.

## Context

A password can be guessed, reused or read over a shoulder. Behind it are payments, customers and the keys of payment accounts.

## Options

- **A code by text message or email:** needs a paid service or a mail account, and phone numbers can be taken over.
- **A passkey:** the safest, but it belongs to one web address. A copy that is tried on one computer and later gets a name would lock everybody out.
- **A code from an app on the phone:** works without a network, in every authenticator app, and costs nothing.

## Decision

The third, through our sign-in library.

1. Owners and staff each turn it on for themselves, with their password. It counts only after a first right code.
2. A code works once. The library alone would take the same code again for about a minute.
3. After five wrong codes the person types their password again. After ten in a row, codes are refused for 15 minutes.
4. Ten spare codes are shown once, for a lost phone.
5. An owner can turn off another person's second step, never see it. For the last owner there is a [command on the server](../operations.md#people).
6. A new password doesn't turn it off, and no device is remembered.

## Consequences

Someone who loses both phone and codes needs an owner, or access to the server. The secret is sealed with `AUTH_SECRET`, so a copy that changes that setting must turn second steps off and on again.

## How we will know

[second-step.test.ts](../../tests/second-step.test.ts): codes from an independent calculator, checked with the standard's own examples, used twice, at the same moment, by another person and too often.
