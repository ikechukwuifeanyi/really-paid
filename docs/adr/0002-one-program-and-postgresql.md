# 2. One program and PostgreSQL

Status: Accepted. 23 December 2026.

## Context

An owner without an engineer has to run it. Screens, provider messages and background work are all needed.

## Options

- **Separate web, worker and queue services:** each scales alone, but there is more to deploy, pay for and break.
- **A hosted queue:** another company and another key.
- **One program with a queue inside PostgreSQL.**

## Decision

The web server starts the worker in the same process. PostgreSQL holds records, files, jobs and history. The worker is its own folder, so it can become its own process without a rewrite.

## Consequences

One thing to deploy and one backup. A heavy job can slow the screens, so risky file reading runs in a child process. The program must stay awake, and its database never rests.

## How we will know

`/readyz` proves both halves. Split them if a real job makes screens slower than their [limit](../experience.md#limits-checked-from-the-first-real-screen).
