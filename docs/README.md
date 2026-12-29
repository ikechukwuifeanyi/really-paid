# Documentation

## Use it

- [Your first day](guide.md): from nothing to one paid order
- [Operations](operations.md): install, update, back up and restore

**Runbooks:** [A connection is quiet](runbooks/connection-quiet.md) · [A payment is wrong](runbooks/wrong-payment.md) · [Go back after an update](runbooks/roll-back.md) · [Restore](runbooks/restore.md) · [A key has leaked](runbooks/leaked-key.md)

## Understand it

- [Product](product.md): who it is for, and what it must do
- [Architecture](architecture.md): the parts, and the rules between them
- [Data](data.md): how payments are joined, matched and kept
- [AI](ai.md): what it may do, and how it is measured
- [Security](security.md) and [privacy](privacy.md)

## Build on it

- [Contributing](../CONTRIBUTING.md)
- [Connections](connections.md): add a bank, POS or shop
- [Testing](testing.md)
- [Experience and brand](experience.md)
- [Roadmap](../ROADMAP.md) and [changelog](../CHANGELOG.md)

## Decisions

Each record explains one choice that is hard to reverse. New ones start from the [template](adr/template.md).

1. [One business per copy](adr/0001-one-business-per-copy.md)
2. [One program and PostgreSQL](adr/0002-one-program-and-postgresql.md)
3. [Evidence first, then payments](adr/0003-evidence-before-payments.md)
4. [AI suggests, code checks, a person approves](adr/0004-ai-suggests-people-approve.md)
5. [Our own connector contract](adr/0005-own-connector-contract.md)
6. [Write once, and look before trying again](adr/0006-write-once.md)
7. [What arrived is never rewritten](adr/0007-add-only-history.md)
8. [What is kept, and for how long](adr/0008-what-is-kept.md)
9. [Allow operations, not addresses](adr/0009-guarded-operations.md)
10. [Apache 2.0, with a sign-off](adr/0010-licence.md)
11. [HTTPS inside the template, by Caddy](adr/0011-https-inside-the-template.md)
12. [The co-pilot looks things up, and does nothing else](adr/0012-a-co-pilot-that-only-looks.md)
13. [The owner chooses whose AI reads](adr/0013-the-owner-chooses-the-ai.md)
14. [Orders come in by themselves, and wait for a person](adr/0014-orders-that-come-in-by-themselves.md)
15. [An installer that asks, in the folder](adr/0015-an-installer-that-asks.md)
16. [Alerts say that something waits, and not what](adr/0016-alerts-that-say-little.md)
17. [Mail is only read, and a bank's must be signed](adr/0017-mail-that-is-only-read.md)
18. [Open screens update themselves, and what matters asks first](adr/0018-screens-that-stay-true.md)
19. [A PDF gives its own words, and only a picture needs AI](adr/0019-files-are-opened-here-first.md)
20. [Approved orders go out as drafts, once](adr/0020-approved-orders-go-out-as-drafts.md)
21. [A second step at sign-in, that each person turns on](adr/0021-a-second-step-at-sign-in.md)
22. [Removing a customer takes away words, never amounts](adr/0022-removing-a-customer.md)
