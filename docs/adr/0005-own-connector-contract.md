# 5. Our own connector contract

Status: Accepted. 23 December 2026.

## Context

Nigerian POS companies and banks are the ones that matter, and few integration platforms cover them.

## Options

- **Embed an integration platform:** many brands at once, with restricted licences and a second system to run.
- **One bank-data company for everything:** a monthly bill for each business, and doubtful cover of company accounts.
- **Small connectors behind one contract.**

## Decision

Each brand is a folder that describes itself, verifies, fetches and translates. The core never changes for a new brand. Zapier and n8n are supported as neighbours, through "connect anything". Connectors ship with a release and are never downloaded while running.

## Consequences

Anyone can add or repair one without knowing the rest. We carry the upkeep of each brand.

## How we will know

A new brand changes only its own folder and the list of connections, which `tests/brands.test.ts` checks.
