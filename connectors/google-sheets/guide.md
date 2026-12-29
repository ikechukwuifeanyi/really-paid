# Google Sheets

The steps an owner follows, and what to know, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests against a made-up account, and has not been tried with a live one.

## Where the facts come from

Read on 24 December 2026: [service accounts](https://developers.google.com/identity/protocols/oauth2/service-account), [reading and writing values](https://developers.google.com/workspace/sheets/api/guides/values), [append](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/append) and [limits](https://developers.google.com/workspace/sheets/api/limits).

| Choice | Why |
|---|---|
| A service account, not "Sign in with Google" | Signing in needs an app that Google has checked, or a pass that ends after a week. A service account sees only the sheet that is shared with it |
| Only the private key and email address are kept | The rest of the file is not needed |
| Values are written `RAW` | A product called `=SUM(A1)` stays words |
| One order is one `append` | Its rows arrive together, or not at all |
| The first column is read before each write | Google has no way to say "only if it isn't there yet" |

## Verify it with a live account

1. Approve an order with two products. Two rows must appear, with the right total.
2. Approve one with a product called `=1+1`. The cell must show those letters.
3. Stop sharing the sheet, and approve one more. The connection must say so. Share it again, and the order must arrive once.
