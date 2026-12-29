# 11. HTTPS inside the template, by Caddy

Status: Accepted. 23 December 2026.

## Context

Payment companies send only to `https://` addresses. The owner is not an engineer, and must not have to find, set up and renew a certificate. A copy whose certificate runs out stops hearing about payments.

## Options

- **Leave it to the owner:** nothing to maintain, and most owners stop there.
- **nginx with Certbot:** two programs, and a timer that can fail quietly.
- **Traefik:** needs access to Docker itself, which is as good as owning the server.
- **A tunnel or proxy company:** no open ports, but every order and payment passes through a third party.
- **Our own code in Node.js:** no new program, and we would own the hardest part.
- **Caddy:** one program that gets and renews certificates by itself. Apache 2.0, like us.

## Decision

Caddy, pinned to one version, only when the address starts with `https://`. An owner who already has something says `--own-front`.

It can reach the app and not the database. It holds no secret of the app's, can write only its certificates, and its control address is off. It replaces the header that names the caller, so nobody can pretend to be someone else.

## Consequences

One more program to keep up to date, open to the internet. Its updates arrive with ours. The name appears in public lists of certificates. Ports 80 and 443 must be free.

## How we will know

`scripts/smoke-https` uses the real template with a private name. Reopen if a security problem in Caddy stays open for a week, or if owners can't open the ports.
