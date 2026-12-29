# Contributing

Thank you for helping. The most useful contributions are a connection to a bank, POS or shop you use, made-up samples of a format we read badly, and trying to make us count money twice.

## Set up

You need Node.js 24 or newer, [pnpm](https://pnpm.io/installation), Docker, and Google Chrome for `scripts/smoke`.

```bash
scripts/check       # what every change must pass
scripts/security    # secrets, vulnerabilities, licences, workflows
scripts/smoke       # builds the real image, and uses it in a browser
```

GitHub runs the same three on every pull request. If port 5440 or 5441 is taken, set `REALLY_PAID_PG_PORT` or `REALLY_PAID_TEST_PG_PORT`.

## Make a change

1. For anything larger than a small fix, open an issue first. The [roadmap](ROADMAP.md) shows what is planned.
2. Create a branch, and keep the change small enough to review in one sitting.
3. Add a test that fails without your change.
4. Sign off each commit with `git commit -s`, under the [Developer Certificate of Origin](https://developercertificate.org/). Anyone named as a co-author signs off too. A check looks for both.
5. Open a pull request and fill in the template.

Before you add a package, say who publishes it, its licence, and why it is needed.

## Project rules

| Rule | Why |
|---|---|
| Never add a power that moves money | A bug must not be able to pay anyone |
| Money is whole kobo or cents, with its currency | Decimals lose money |
| Never edit or delete what arrived; add a new fact | The history is the proof |
| Save the original before processing it | A bug must not lose a message |
| AI never reads a payment, sets a price or approves | It can be wrong without showing it |
| A connection touches only its own folder | One broken connection must not break the rest |

## Add a connection

Follow [connections](docs/connections.md#add-one). You write made-up samples, and the shared tests do the rest. If you don't write code, an issue with links to the provider's public documents is a real help.

## Never send

- A real order, statement, alert, account number, name or phone number, even in a screenshot.
- A key, even one you have cancelled.
- Code you may not share.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Use of AI tools
You can use them. You are responsible for all of it, so understand, test and be able to explain every line you send.

- Write your commit messages, your pull request description and your comments yourself, in your own words. Don't let an AI agent write or post them for you.
- Never name an AI tool as an author, a co-author or the one who signed off.
