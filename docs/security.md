# Security

## What we protect

The truth about which money arrived · customers' names, phones and debts · keys to payment accounts, the alert mailbox and AI · staff sign-ins.

## Where trust changes

1. The internet → the receiver: messages from anyone who finds the address.
2. A person → the screens.
3. The program → the database.
4. The program → providers, with the owner's keys.
5. Order text → the AI provider and back.
6. Contributors and packages → the repository → a release.

## Threats

| ID | Threat | Defence | Proof, and where it stands |
|---|---|---|---|
| T1 | A forged payment message | Check the signature on the raw bytes. No signature means "claimed" | Forged, edited, missing and repeated signatures; a forgery that arrives before the real message |
| T2 | A fake bank alert email | The bank's own signature must cover the whole email. The account and first recipient must be the owner's, so a cheat's own real alert doesn't count either | [mailbox.test.ts](../tests/mailbox.test.ts). No bank's real alert has been tried |
| T3 | A stolen provider key moves money | Prefer messages that need no key; a key that could move money is optional, says so, and can be removed alone; least access; the guarded client refuses any operation not listed | A test connection that tries to send money ten ways is blocked |
| T4 | The app login rewrites what arrived | Add-only rights; the app never holds the owner's address | Permission tests |
| T5 | Stolen database copy reveals keys | Keys encrypted with a master key kept outside the database, each tied to its own connection | A search of the stored tables finds no key; moved, changed and cut keys do not open; replaced keys are wiped |
| T6 | A key or customer detail reaches a log | Logs carry codes and record numbers only | A planted key, name and phone number searched for in the log after each kind of failure, and in the real container after a whole first day |
| T7 | A stranger claims a new copy | One-time setup code; no open sign-up; people join by a link that works once. The installer's link carries the code after a "#", which a browser never sends, and the page takes it out of the address | Wrong code, two claims at once, used and old links, and the installer's link opened a second time |
| T8 | Staff act beyond their role | Checked on the server for every action | Every action tried by each role, by nobody and from another site. A message from the phone's share menu can only wait in the list, and another website can't send one. A page or action without the gate fails a test |
| T9 | A stolen sign-in | Maintained library, ten tries a minute, sessions end after three days, sign out others; a [code from the phone](adr/0021-a-second-step-at-sign-in.md) for whoever turns it on, which works once | Wrong, used, shared and guessed codes, and a password link that doesn't get past it |
| T10 | Instructions hidden in an order | The model has no tools; prices come from the list; a person approves | 19 attacks, each with a model that obeyed: [reading.test.ts](../tests/reading.test.ts) |
| T11 | A custom AI address points inside the network | Owner only; the guarded client refuses private addresses, connects only to the address it checked, and follows no redirect | Guarded client tests. A custom address can't be set |
| T12 | A harmful file | Real type checked; 10 MB (7 MB for an order), page and time limits; opened in a separate process without keys or rights ([guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)) | Harmful files and random damage: [excel.test.ts](../tests/excel.test.ts), [order-files.test.ts](../tests/order-files.test.ts) |
| T13 | A formula hidden in a spreadsheet we produce | Written as text ([guidance](https://owasp.org/www-community/attacks/CSV_Injection)) | [excel.test.ts](../tests/excel.test.ts) |
| T14 | A script inside a message runs in the browser | Shown as plain text; only scripts we put on the page may run | Three ways to slip one in are blocked in a real browser, and run without the policy |
| T15 | A flood of messages fills the database | Size and rate limits for each connection | 1 MB a message, 300 a minute and 100 MB a day for each connection, ten seconds to send it. Refused messages leave one line an hour |
| T16 | A poisoned package | Few packages, exact versions, a week's wait, no install scripts, fixed workflow versions | In force |
| T17 | An automated tool follows text in an issue or page | Tools only propose, hold no live keys, and a person merges | In force |
| T18 | The wrong thing is approved after a last-moment change | Approval names the exact version, and is refused if the order or its doubts changed since the page was opened | `approval.test.ts` |
| T19 | Instructions in a question, or in a name that the co-pilot shows | It has only look-ups that read, under the person's own rights; the model sees no records and only chooses; answers are worded by our code | Models that obeyed, and every look-up by each role with nothing changed: [asking.test.ts](../tests/asking.test.ts) |
| T20 | An alert shows customers' business to others, or its address leads elsewhere | It counts what waits and names nothing; sealed addresses; only the browser makers, Slack and a public mail server | [alerts.test.ts](../tests/alerts.test.ts) |
| T21 | An order sent on reaches a customer, or a key for it does more than that | Only drafts, and no call that mails, changes or deletes. The keys see one shared sheet, or five named rights in Zoho Books. Words are never read as a formula | The list of calls, and every failure at every call: [sending.test.ts](../tests/sending.test.ts) |

**What this can't stop.** Whoever controls the server or the owner login can change anything, including the history. A person can approve a wrong order. There may be [no complete defence](https://genai.owasp.org/llmrisk/llm01-prompt-injection/) against hidden instructions, so the design limits what one could do.

## Rules for code

- Every page and action starts at the gate in `src/app/guard.ts`. `tests/gate.test.ts` lists the few that are open, with the reason.
- A change must come from our own address. The browser says where a form was sent from, and silence is refused.
- Say no by default: a new table, route or operation has no access until it is given.
- Compare signatures in constant time.
- Every address, size and wait has a limit.
- Print only messages we wrote. A driver's message can hold a login.
- Never disable a check to make something work.

## Lines that need the closest review

`migrations/`, `src/db/`, money rules, sign-in, keys, the guarded client, `.github/`, `scripts/`, `Dockerfile`.

To report a problem, see [SECURITY.md](../SECURITY.md).
