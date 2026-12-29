# Operations

For whoever runs a copy. Where it runs is their choice.

## What it needs

| Need | Why |
|---|---|
| One container that stays awake | Providers send messages at any hour. A copy that sleeps can miss one |
| PostgreSQL 18, and an owner login that can create another login | Records, files and jobs; the app gets a limited login |
| A web address with HTTPS | Providers refuse anything else |
| 512 MB of memory for the program | `scripts/smoke` runs a whole first day within that; it uses less than 150 MB |
| A daily backup kept somewhere else | See below |

The worker asks the database for work every few seconds, so a database that is billed or limited by active time never rests.

**Give each copy its own PostgreSQL server.** A login belongs to the whole server, so two copies on one server would share `rp_app`, and each could open the other's data.

## Settings

| Name | Used by |
|---|---|
| `DATABASE_OWNER_URL` | The migration step only |
| `DATABASE_URL` | The app. It must sign in as `rp_app`; the migration step creates that login with the password given here |
| `APP_URL` | The app. Where people open it. It must start with `https://`, except on your own computer |
| `AUTH_SECRET` | The app. Signs sessions; at least 32 characters. Changing it signs everyone out |
| `SETUP_CODE` | The app. The first person to open a new copy must type it; at least 20 characters. It does nothing once an owner exists |
| `MASTER_KEY` | The app. Opens the providers' keys; a long random text of at least 32 characters. Needed once a connection has a key |
| `CLIENT_ADDRESS_HEADER` | Optional; the template sets it when it does HTTPS. The header in which your host's own proxy puts the caller's address. It gives each caller their own limit on sign-in tries. Without it, everyone shares one limit, because callers can fake any other header |

A missing or unsafe setting stops the program and names it. A database that isn't there yet does not: the program waits for it, and `/readyz` says no until it comes. The example secrets are refused on a real address.

## Start a copy

You need a computer or server that stays on, with [Docker](https://docs.docker.com/get-started/get-docker/) and a few GB of free disk. Then, in the project's folder:

```bash
bash install                              # asks where it should live, and does the rest
```

It checks Docker, the disk, the memory, the ports and your web name before it changes anything, says how to put right what is wrong, and opens the copy in your browser. It is `deploy/start` with questions, so a copy made by one can be looked after with the other. [Why it is a file in the folder, and not a line that downloads itself](adr/0015-an-installer-that-asks.md).

Without questions, for a script or for someone who knows what they want:

```bash
deploy/start                              # to try it on this computer
deploy/start https://paid.example.com     # on the internet: see below
```

It makes the settings, prepares the database, starts the copy and prints a setup code. Open the address, type the code, and you are the owner. The first screen then says what to do next. After a power cut it comes back by itself. Running `deploy/start` again is safe.

- **Keep a second `deploy/.env` somewhere safe,** away from your backups. It holds every setting in the table above. Without it, the saved keys can't be opened, and `deploy/start` refuses to touch the data.
- **Only that computer can open it at first.** For anyone else, or for messages from a POS company, [put it on the internet](#put-a-copy-on-the-internet).
- **To stop it:** `docker compose --project-directory deploy stop`. The data stays, and `deploy/start` starts it again.
- **Never add `--volumes` to `down`.** That deletes everything.

[The template](../deploy/compose.yaml) gives the owner's database login to the step that prepares the database, and to nothing else.

## Look around with made-up data

```sh
deploy/demo
```

It starts a second copy at <http://localhost:3001>, filled with a made-up shop: customers, prices, orders and two weeks of payments. It prints a sign-in. Every page says that it is a demo.

It has its own settings, database and name, so it never touches a real copy. It can't be loaded into a copy that somebody has set up. `deploy/demo remove` deletes it, with everything in it.

## Put a copy on the internet

Payment companies send only to `https://` addresses, and passwords must never travel openly. You need a name you own, such as `paid.example.com`, and a computer or server that the internet can reach.

1. Where you manage the name, point it at that computer's public address.
2. Let ports 80 and 443 through to it.
3. Run `bash install` and choose the internet, or run `deploy/start https://paid.example.com`. A copy that ran on this computer only moves there, with everything in it.

[Caddy](https://caddyserver.com/docs/automatic-https), a free program inside the template, gets the certificate and renews it by itself. It asks [Let's Encrypt or ZeroSSL](https://caddyserver.com/docs/automatic-https#acme-challenges), so **the name becomes public** in the lists of certificates that browsers check. If the certificate doesn't come within a minute, `deploy/start` says what to look at.

- **Everybody seems to have one address under Docker Desktop,** on a Mac or Windows. Then one person who guesses passwords makes everyone wait. Use a Linux server for a real shop.
- **A name that ends in `.internal`** gets a certificate that only computers you prepare will trust. Good for trying it, not for payment companies.

### If something else already does HTTPS

A port "in use" usually means that another web server runs here. Add `--own-front` after the address, and make that server:

1. Answer at the same address, and send `http://` visitors there.
2. Pass everything to `127.0.0.1:3000` on this computer, with the `Host` header unchanged.
3. Let through files of 10 MB, and wait up to a minute for an answer.
4. Put the caller's address in a header of its own, **replacing** whatever the caller sent. Then add a line to `deploy/.env` with that header's name, such as `CLIENT_ADDRESS_HEADER=X-Real-IP`, and run `deploy/start` again. Without this, one person who guesses passwords makes everyone wait.

## Back up, update and go back

| Command | What it does |
|---|---|
| `deploy/backup` | Does at once what also happens each night: saves everything to one file in `deploy/backups`, while the copy runs. It reads the file back before calling it good |
| `deploy/update` | Moves to the version in this folder. Get that first, for example with `git pull`. It makes a backup, builds, then switches. If the new version doesn't work, the old one is put back |
| `deploy/go-back` | Returns to the version before the last update. The data stays, with all that came since |
| `deploy/restore` | Lists the backups, or puts one in the place of today's data, after asking |

- **Copy each backup to another computer or disk,** and never beside `deploy/.env`. A backup on the same disk is lost with it.
- **A backup holds customers' names and orders.** The newest 14 nightly ones are kept, and older ones are deleted. The ones you ask for yourself never are.
- **During the switch the copy is away for some seconds.** Providers send again what they could not deliver.
- **What a restore replaced** stays in a database called `really_paid_until_` and the time. It takes up space until you remove it.

[Going back](runbooks/roll-back.md) and [restoring](runbooks/restore.md) have a page each.

## Run it somewhere else

1. Take a backup.
2. Run the new image once with `node src/db/cli.ts` and both settings.
3. Start the new image with every setting except `DATABASE_OWNER_URL`.
4. Open `/readyz`. "Ready" means the database answered and a job went through the worker.
5. If something is wrong, start the image before it. Its first step accepts a database that a newer version changed, and refuses one that was changed in any other way.

Run one copy of the program at a time.

## People

- **The first owner** follows the link from the installer, or opens the address and types the setup code. After that, people join only by a link an owner makes. A link works once, for three days.
- **Owners** do everything. **Staff** see payments and answer questions about them.
- **A forgotten password:** an owner makes a new link. If the only owner is locked out, run `node src/auth/cli.ts new-password ada@example.com` in the container, with the app's settings.
- **A code from the phone:** each person can turn it on under **Settings**, **Sign-in**. Owners should.
- **A lost phone:** use a spare code, or an owner turns off that person's second step under **People**. If the only owner has neither, run `node src/auth/cli.ts no-second-step ada@example.com` in the container.
- **Someone leaves:** turn them off. They are signed out at once, links they made stop working, and the history keeps their name.

## Health

**Settings**, **System** shows an owner how the copy is doing, its version, and whether a newer one is out. It asks GitHub only when the owner presses "Look now", or turns on a daily look, and sends nothing about the copy. It never updates by itself, because the app has no power over its own computer.

| Address | Answers | Use it for |
|---|---|---|
| `/healthz` | Is the program running? | Restarting it |
| `/readyz` | Can it do its job? | Sending it visitors. The reason for "no" is in the log only |

Use an outside check on `/readyz`, because a stopped program can't report itself.

## Backups

One is made each night after two o'clock Nigerian time, or as soon as the computer is on again. An owner sees them under **Settings**, **Backups**, can ask for one there, and chooses how many to keep. If one fails, or none was made for two nights, it stands under **Home**.

A program of its own makes them, beside the database. The app can only ask: it never holds a login that could read or change everything, and has no way to the files. On a host without this template, use the host's own backups of PostgreSQL.

Everything is in PostgreSQL. Keep the **master key** apart from the backup: together they give away every key. If the master key is lost or changed, enter each connection's key again. No business data is lost, and until then payment companies are told to try again.

A backup counts only after it has been [restored](runbooks/restore.md).

## Logs

One line of JSON per event: what happened, a code, a record number. Never an order, name, phone number, key or address.
