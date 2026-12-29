# Kuda Business

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live account.

## Where the facts come from

Read on 24 December 2026: [handling webhooks](https://business-support.kuda.com/en/articles/17245267-handling-kuda-business-api-webhooks) (30 September 2026) and Kuda's [API documents](https://docs.kuda.com). Kuda has no file for AI tools.

| Choice | Why |
|---|---|
| The owner makes up a username and a password | They are only for these messages. Kuda sends both with each one, so that we know it is from Kuda |
| They are read from two headers, `username` as it is and `password` in Base64 | The page says so, with an example. Ours agrees. It also says that the usual kind of password header is never sent |
| Amounts are kobo | The page says so |
| `sessionId` is read first, then `sessionID` | The page says that real messages use the first, though older documents show the second |
| A time without a zone is Nigerian, and midnight means only the day | The page's example is exactly midnight |
| Card settlements and reversals are not counted | The page does not say what they are made of |

**Not proven:** that money into an account made for one customer is announced once. If Kuda also tells of its move to the main account, it could be counted twice.

## Verify it with a live account

1. Send ₦101.50 from another bank, and from another Kuda account. The screen must say ₦101.50 both times.
2. If you made accounts for customers, pay into one. It must be counted once.
3. Send money out. Nothing may be counted.
