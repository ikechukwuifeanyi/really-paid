# 9. Allow operations, not addresses

Status: Accepted. 23 December 2026.

## Context

Several providers offer no read-only key. Kuda reads history and sends transfers [through one address](https://business-support.kuda.com/en/articles/9766600-how-the-kuda-business-api-works), so a list of allowed addresses would protect nobody.

## Options

- **Trust each connector:** one bug could send money.
- **Allow addresses:** not enough, as above.
- **Allow named operations.**

## Decision

All outside calls go through one client. A connector lists each operation it uses: address, method and, where needed, the action inside the request. Anything else is refused before it leaves. No list may contain an operation that moves money.

## Consequences

A bug in a connector can't send money. Connectors take a little longer to write. A stolen key used **outside** our program is still dangerous, so setup prefers messages that need no key.

## How we will know

A test connector that tries to send money is blocked. This is part of the shared tests.
