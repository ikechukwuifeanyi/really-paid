# Architecture

**One program, one database, one business per copy, and each connection in its own folder.**

## What drives it

1. **The same money is reported many times,** late, twice, out of order, or not at all.
2. **Being wrong costs money.** "We couldn't find out" is its own state, never treated as "no".
3. **An owner runs it, not an engineer.** One thing to deploy, one thing to back up.
4. **Connections break.** One must be repairable without touching the rest.

## Tests the design must pass

| ID | When this happens | The system must | Proved by |
|---|---|---|---|
| Q1 | The same message arrives twice | Keep it once and count it once | `ledger.test.ts`, `receiving.test.ts` |
| Q2 | A POS, an alert and a statement report one payment | Show one payment with three pieces of evidence | `joining.test.ts` |
| Q3 | Two equal payments arrive close together | Ask a person, never merge silently | `joining.test.ts` |
| Q4 | The program is killed at any step | Lose nothing, double nothing, half-save nothing | [crash.test.ts](../tests/crash.test.ts) |
| Q5 | Another system accepts an order and its reply is lost | Look first, then leave exactly one order | `sent.test.ts`, `sending.test.ts` |
| Q6 | The AI provider is down, slow or over budget | Offer the blank form beside the original | `reader.test.ts` |
| Q7 | A provider goes quiet or changes its format | Say so within the hour and keep the original | `health.test.ts` |
| Q8 | A payment is reversed | Reopen the order as unpaid and keep the history | `matching.test.ts` |
| Q9 | The app's database login is stolen | Leave no way to rewrite or delete what arrived | Permission tests |
| Q10 | The database is lost | Restore it within an hour from the last backup | Planned |
| Q11 | Someone adds a connection | Change only that connection's folder, and the list of connections | `brands.test.ts` |

## Shape

```mermaid
flowchart LR
    B[Browser or phone] --> H[HTTPS<br/>Caddy]
    H --> W[Screens<br/>and co-pilot]
    H --> R
    P[POS, bank, gateway, tool] --> H
    S[Online shop] --> H
    O[WhatsApp] --> H
    K --> E[Mailbox of alerts<br/>and orders]
    subgraph one[One program]
        W
        R[Receiver]
        K[Worker]
        C[Connections] --- G[Guarded client]
        M[Core rules<br/>and order reading]
        A[Reader]
    end
    R -->|save first| D[(PostgreSQL)]
    W --> D
    W --> M
    W -.if turned on.-> A
    D --> K
    K --> C
    K --> M
    A -.-> G
    G --> P
    G -.-> X[Owner's AI provider]
```

On one computer there is no HTTPS in front: the browser opens the screens directly.

**How an order gets in.** Pasted, shared from a phone, or typed. A message is kept as it came, filled in by our own rules, or by AI if a person asks for it, and then waits for a person. Messages from WhatsApp and email take the same path. See [decision 14](adr/0014-orders-that-come-in-by-themselves.md).

**How a screen stays true.** The database says that something changed, and never what. Each open page then asks for itself again, through the same gate. See [decision 18](adr/0018-screens-that-stay-true.md).

**How a copy is set up.** The installer asks, and changes nothing until its checks pass. After that a copy runs without it.

```mermaid
flowchart LR
    I[bash install<br/>checks, then asks] --> S[deploy/start<br/>makes the settings]
    I -.to look around.-> E[deploy/demo<br/>a made-up shop]
    S --> D[(PostgreSQL)] --> P[Prepare<br/>the only one with<br/>the owner's login] --> A[The program]
    A --> H[HTTPS<br/>only with a web name]
    I --> O[Browser:<br/>become the owner] --> W[What works,<br/>what to keep safe] --> G[Getting started]
```

See [decision 15](adr/0015-an-installer-that-asks.md).

**Left out on purpose:** microservices, a separate queue or cache, Kubernetes, an integration platform, an AI agent framework. Each needs a measured reason and a decision record.

## Rules that hold it together

1. **Save first, then process.** A message is stored before anything reads it, so a bug never loses one.
2. **The core knows nothing about the outside.** Order, unit, money and matching rules contain no database, web or AI code.
3. **A connection only translates.** It turns one provider's record into standard evidence, or one shop's record into an order. It can't touch orders, payments or the database.
4. **Every outside call goes through one guarded client,** which allows only the operations a connection lists.
5. **What a machine reads is a suggestion,** by AI or by our own rules. It becomes an order only through the checks and a person.
6. **Approval and the instruction to write are saved together.** Both exist, or neither.
7. **Every write carries our order number,** so it can be looked up before trying again.

## Parts

| Part | Job | May use |
|---|---|---|
| `config` | Settings | Nothing |
| `db` | Migrations and queries | `config`, `core`, `worker/queues` |
| `receiving` | Saves a message or an email, answers, then reads it | `connections`, `connectors`, `core`, `db` |
| `telling` | Alerts to a phone, Slack or email | `config`, `connections`, `core`, `db` |
| `sending` | Approved orders to another program, once | `connections`, `core`, `db` |
| `worker` | Background jobs | `db`, `receiving`, `sending`, `telling` |
| `app` | Screens, the receiving address, health checks | `auth`, `config`, `connections`, `core`, `db`, `importer`, `reader`, `receiving`, `telling`, `worker` |
| `proxy` | The strict content policy on every page | Nothing |
| `auth` | Sign-in, roles, invitations | `config`, `db` |
| `instrumentation` | Checks the settings, then starts the worker with the server | `config`, `worker` |
| `core` | Money, evidence joining, orders, matching, and reading an order without AI | Nothing |
| `connections` | The contract, the guarded client and the shared tests | `core` |
| `connectors` | One folder for each brand, beside `src` | `connections`, `core` |
| `demo` | A made-up shop, for trying a copy | `auth`, `config`, `connections`, `connectors`, `core`, `db`, `importer`, `receiving` |
| `importer` | Opening Excel files, PDFs and photos apart, and the owner's lists: reading, preview, undo | `core`, `db` |
| `reader` | Asking a model to read a message, or what a question is about | `connections`, `core`, `db` |

Only `db` may use the PostgreSQL driver, and only `auth` the sign-in library. Only `reader` may call an AI provider, and only `receiving` may open a mailbox. `tests/boundaries.test.ts` enforces this table.

Outside `src`: `install` asks the questions, and `deploy/` starts, updates, backs up and restores a copy. Neither is part of the program.

Brands live outside `src`, in `connectors/<name>/`. See [connections](connections.md).

## Technology

| Part | Choice | Why | Rejected |
|---|---|---|---|
| Language | TypeScript on Node.js 26 | One language for screens, rules and connections | Python and a separate front end: two of everything |
| Web | Next.js 16 | Screens and server together | A separate API: more parts, no benefit yet |
| Database | PostgreSQL 18 | Records, files, jobs and history in one backup | SQLite: weak with a worker and limited logins |
| Jobs | [pg-boss](https://github.com/timgit/pg-boss) | A queue inside PostgreSQL | Redis or Kafka: another service |
| Sign-in | [Better Auth](https://github.com/better-auth/better-auth) | Never write our own | A hosted service: staff data leaves the business |
| AI | One request through our guarded client | Every outside call has the same limits, and there is nothing more to install | A provider's library or the AI SDK: a second way out. An agent framework: the model takes one step |
| PDF | unpdf, in a process with no rights | PDF.js in one small file, without parts of its own to install | pdfjs-dist: 15 times larger. Our own reader: the format is too wide |
| Excel | Our own small reader and writer | We need one sheet of words and numbers, and the reader can run with no rights | A library: far more code, all of it meeting strangers' files |
| HTTPS | [Caddy](adr/0011-https-inside-the-template.md), for a copy on the internet | Gets and renews certificates by itself | nginx with Certbot: two programs, and a timer that can fail quietly |
| Mail | [Nodemailer](https://github.com/nodemailer/nodemailer) | Knows how mail servers differ, and nothing else comes with it | Writing our own; a mail service: one more company |
| Reading mail | [ImapFlow](https://github.com/postalsys/imapflow), [mailauth](https://github.com/postalsys/mailauth), [postal-mime](https://github.com/postalsys/postal-mime) | A mailbox, a signature and a letter each have old, strange cases that these know | Writing our own: a mistake in a signature check would be a forged payment |
| Icons | `lucide-react`, only the ones used | One hand for all of them, and nothing fetched from elsewhere | Drawing sixty ourselves; a font of icons, all of it sent to everyone |
| Checks | Biome, TypeScript, Vitest, Playwright | Fast, few tools | |

Exact versions are in `package.json`. New ones wait a week before they can be installed.

## What it needs to run

One container, PostgreSQL 18, a web address with HTTPS, and a program that stays awake, because providers send messages at any hour. Who hosts it, and where, is the business's choice. See [operations](operations.md).
