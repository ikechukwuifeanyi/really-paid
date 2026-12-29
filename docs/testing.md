# Testing

`scripts/check` runs all of these, unless the row names another script. The tests use a real PostgreSQL that keeps everything in memory, apart from the one you develop with. GitHub runs the same files.

| Layer | Proves | Runs in |
|---|---|---|
| Format, lint, strict types | No ordinary mistakes | `scripts/check` |
| Documents | Links, numbers and the index are sound | `scripts/check` |
| Boundaries | Each part uses only what it may | `scripts/check` |
| Database | Impossible money and rewriting are refused | `scripts/check` |
| Migrations | Safe to repeat and to run twice at once; a failure leaves nothing | `scripts/check` |
| Worker | A job goes through the database with the limited login | `scripts/check` |
| Image | The real container starts with no write access, no extra rights and 512 MB | `scripts/smoke` |
| **Same money, many sources** | Thousands of random mixes; the total always equals the real money. Random days of answers, undo and set aside; nothing counts twice. Random days of matches, undo and refunds; orders never receive more than came, and the list of problems agrees with them | `scripts/check` |
| Shared connection tests | Every connection copes with the same [bad days](connections.md#shared-tests) | `scripts/check` |
| Permissions | Each action, tried by each role | `scripts/check` |
| Logs | No key, name or number is written, whatever fails | `scripts/check` |
| Browser | A shop owner's first day, by keyboard, on a small screen and with large text | `scripts/smoke`. Needs Google Chrome |
| Template | One command starts a real copy; it survives a power cut with its database coming back last; its app never holds the owner's login | `scripts/smoke`, and `deploy.test.ts` |
| Installer | Every answer, right and wrong, and what can go wrong around it, with a stand-in for Docker; then a real copy from its first question to its first owner | `install.test.ts`, and `scripts/smoke` |
| **Crash** | Killed at every step of import, approve and write; nothing lost or doubled | `crash.test.ts` |
| Lost reply | The other system accepts, then drops the line; one order exists | `sent.test.ts`, `sending.test.ts` |
| AI reading | How well a live model reads, and the runner with its spending limit: [the test](ai.md#the-test) | `scripts/check` for the runner, `scripts/ai-test` for a live model |
| HTTPS | Behind something that does HTTPS: sign-in cookies travel only safely, a payment message arrives at the public address, and a person who guesses passwords is stopped alone | `scripts/smoke`, with the template's Caddy, and with a stand-in for an owner's own front. The names are made up |
| Upgrade | A copy updated with its data intact, and undone; two bad updates reversed; a backup put back | `scripts/smoke` |

## Rules

- **Test data is made up.** Businesses are called things like "Example Stores".
- **Database tests use the limited login,** because the owner would hide a permission mistake.
- **No test is skipped quietly.** Without PostgreSQL, they fail.
- **A check must be seen failing.** Each guard comes with a case that it catches.
- **A bug gets a test first,** then the fix.
- **No outside network in tests.** Test systems are tried by hand or on a schedule.
- **Never weaken a shared test** so that one connection passes.
