# Experience and brand

## Name

**Really Paid** in text, `really-paid` in code and addresses. The name is the question the product answers. Say "Really Paid shows", never "guarantees": it reports evidence.

**Line:** See which orders are really paid.

## Voice

Short, calm and exact, in the words a shop owner uses.

| Say | Not |
|---|---|
| Customer says paid. Nothing has arrived yet. | Payment verification pending |
| ₦2,000 short | Discrepancy detected |
| We couldn't reach the bank mailbox. Last checked 9:40. | Sync error |

Never blame a customer. "Nothing has arrived" is a fact; "fake alert" is an accusation.

## Look

The [mark](../brand/mark.svg) is an R in two parts: what stands is the order, and what rises to meet it is the money. The [folder](../brand) also has it with the name, for dark grounds, and as an app's icon. Leave space around it as wide as its rising part, and never recolour or tilt it.

| Role | Light | Dark | Means |
|---|---|---|---|
| Ink | `#1b2b20` | `#eff5ea` | Text |
| Paper | `#f5f8f0` | `#10190f` | Background |
| Panel | `#ffffff` | `#182318` | What lies on it |
| Action | `#a5d48c` | `#a5d48c` | The one main action, always with dark text |
| Link | `#2f6a35` | `#b2dd9c` | What can be pressed, and what has the focus |
| Confirmed | `#1f5c33` | `#a5d48c` | The money is there |
| Reported | `#4a7329` | `#c9d98f` | A provider says so |
| Claimed | `#586751` | `#afbfa8` | Only someone's word. Screens say "Not proven" |
| Problem | `#b0261b` | `#ff9d92` | Needs a person |

The green is that of money, and all but one of these are shades of it. Red is only for what went wrong.

- **Light or dark** follows the device until someone chooses in the settings. The choice stays in that browser.
- **Colour never works alone.** Every state also has a word, and a [sign](../src/app/ui/coin.tsx) of its own. The signs are the two parts of the mark: with a tick when both are there, with a note when someone says so, filled to the middle when part is paid, and only an outline when nothing is proven.
- **All text has a contrast of at least 4.5 to 1** on every ground it is used on, and the edge of a box to fill in has at least 3 to 1. A test reads both from the colours themselves.
- **One typeface,** [Bricolage Grotesque](../src/app/fonts/LICENSE), served from the copy itself. It is cut down to the letters we need, 45 KB in all, and its naira sign was given more room after it, so that it does not touch the amount. If it is late, the first visit uses the phone's own letters, so that nothing moves.
- **What lies on the page has a fine edge and no shadow.** Only what floats over it has one, and it is soft.
- **Movement is short,** says where something came from, and stops for anyone who asked their device for less of it. The one moment that takes longer, half a second, is when an order is paid.
- **It looks like a ledger.** Lines rule things off, names stand at the left and what they are at the right or beside them, and a total has a heavy line. How far something has come is one line in parts. No numbered circles, and no tinted boxes around words.
- **A drawing stands where a screen would be empty,** and faintly in the corner of what can be connected: one object, one idea, no words. Beside the sign-in stands the slip that this product would print.
- **A company's logo keeps its own colours and shape.** It helps an owner recognise a connection, and never stands for approval.

## The frame

The bar, the menu and the footer stand still, and only the middle scrolls. Nothing slides under anything, and every screen has them in the same place. On a wide screen the menu is at the side. On a phone it is at the foot, under the thumb, and what is seldom needed is behind "More".

A list shows 25 at a time, with numbered pages. Names on the owner's lists are offered while they type, and anything else can still be typed. 

## Asking first

What touches money, orders, keys or people asks first. A pop-up says what will happen, and whether it can be undone. Its first button goes back, so pressing Enter twice does nothing. The last one says what it does, never just "OK", and is red when something is taken away.

| Asks first | One press |
|---|---|
| Count, join, set aside or take off money | Look, search, preview |
| Match a payment, or undo it | Look now, for messages or a new version |
| Approve, change, cancel, reopen or send on an order | Type or paste an order. It still waits for approval |
| Use a list, or undo one. Make an Excel file | Back up now |
| Replace a key or address, turn off or trust a connection | The first key or address |
| Invite, remove or let back a person. Sign out | Light or dark |
| Turn on, change or turn off AI, and send it a message | |

The [whole list](../tests/asking-first.test.ts) is a test, so a new button can't skip the choice.

## Staying true

**Nobody is asked to load a page again.** When something arrives, the open screen shows it within a second or two. What we wait for says so, with a small light that breathes. While someone types or answers a pop-up, the screen holds still.

## The co-pilot

"Ask" in the bar, or Ctrl K, opens it. On a wide screen it stands beside the screen, which makes room for it. It can dock at the other side, or float and be moved by mouse or arrow keys. On a phone it covers the screen until it is closed or a link is followed. It stays where it was left, and offers the questions that fit the screen. [What it may do](adr/0012-a-co-pilot-that-only-looks.md) is only look things up.

## Screens

| Screen | Its one job |
|---|---|
| Set up | Become the owner. What works, and what to keep safe |
| Home | What needs me now? One line for each kind of problem, and each opens its own page |
| Payments | What arrived, and how sure we are of each |
| Payment | Every piece of evidence, and what it is for |
| Orders | What customers want, and whether it is paid |
| Order | The original beside the order; approve; match its payment |
| Lists | Customers, products, prices, imports |
| Connections | What is linked, and when it last worked |
| Settings: General | The look, and what the app may do by itself |
| Settings: Alerts | Where to hear that something waits |
| Settings: AI | Whether it is on, with which key and limit |
| Settings: People | Who may do what |
| Settings: Backups | When the last good one was made, and what to keep |
| Settings: System | How the copy is doing, its version, and what is new |
| Help | Short answers, each with the screen where it is done |

## Rules for every screen

- It works on a 360 px phone, by keyboard and at 200% text.
- Loading, empty, failed and "not allowed" are designed, not left over.
- Money is right-aligned, with its currency, to the kobo.
- Old information shows its age: "last updated 9:40".
- One main action. Anything that can't be undone asks first and says so.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA.

## Limits, checked from the first real screen

| Measure | Limit |
|---|---|
| JavaScript for the first screen, compressed | 180 KB |
| Main content visible, mid-range phone on slow 4G | 2.5 seconds |
| Response to a tap | 200 ms |
