# Your first day

From nothing to one order that is really paid, on your own computer. It takes about half an hour, most of it waiting for the first build. You type a few commands and need no code. The words in **bold** are the words on the screen.

> **This is a preview.** Start with the demo shop, and check your bank before you give out goods.

## 1. Look around first

You need [Docker](https://docs.docker.com/get-started/get-docker/), open and running, and [Git](https://git-scm.com/downloads). On Windows, type the commands in the Linux window that [WSL](https://learn.microsoft.com/windows/wsl/install) gives you.

```sh
git clone https://github.com/ikechukwuifeanyi/really-paid.git
cd really-paid
bash install
```

It checks your computer first, and says in words what is missing and how to get it. Then it asks what you would like. Press **1** for a demo shop, and Enter. It opens in your browser, and its sign-in is in the terminal. Press anything: nothing in it is real, and it can't reach your own copy.

![Home: the money of the last seven days, and a short list of what needs you](pictures/home-light.png)

Three words matter most:

| Word | What it means | Give out the goods? |
|---|---|---|
| **Confirmed** | Your bank statement, or your payment company's own records, show the money | Yes |
| **Reported** | A signed message says it was paid | Look in your bank app, or wait |
| **Not proven** | Only someone's word | Not yet |

When you have seen enough, `deploy/demo remove` deletes the demo and everything in it.

## 2. Start your own copy

```sh
bash install
```

This time press **2**. When it is ready, your browser opens a page that asks for your name, your email and a password. You are now the owner, and nobody else can become it.

![Your copy after it is set up: that it runs, its address, who can open it, and the file to keep safe](pictures/welcome.png)

The next page says what works and who can open your copy. **Keep one file safe:** copy `deploy/.env` to a password manager or a USB stick. Without it, saved keys can't be opened after a restore.

Then Home shows **Getting started**, with the next step always open.

## 3. Say where your money arrives

Open **Connections**.

![Connections: a bank account and a POS, and what else can be added](pictures/connections.png)

- **Bank account** works at once. Get a statement from your bank as an Excel or CSV file, press **Statement file** and choose it. Say what each column means, press **Show me what it says**, compare it with the file, then **Count this file**. Next time it remembers the columns. A line is counted once, however often you send it.
- **Moniepoint POS**, **Paystack** and the other payment companies tell you of each payment by themselves. The screen lists what to do on their side. They can only reach a copy that is [on the internet](operations.md#put-a-copy-on-the-internet).
- **WooCommerce** brings in each order from your website, to wait for your approval. It also needs a copy that is on the internet.
- **WhatsApp** brings in what customers write to a number used only for this. It needs an account at Meta, and a copy that is on the internet.
- **Any shop or form** is for orders from another online shop or an order form. You send one example and say what its fields mean.
- **Any other tool** is for any app that can send a message to a web address. You send one example and say what its fields mean.

## 4. Write down one order

Choose one that a customer has already paid, so that you can see both sides meet. Press **New order**, then:

- **Type an order,** from a call or from someone at the counter,
- **Paste a message** from a chat. The products on your list are filled in with their prices, and what is unclear is pointed out. Compare it with the message, which stays beside the order. On an Android phone, add Really Paid to the first screen, and **Share** in a chat offers it too, or
- **Send a PDF or a photo,** such as a purchase order or a handwritten list. A PDF is filled in like a message. A photo stays beside the order while you type it, or AI fills it in if you turned that on.

![A pasted message, and the order filled in from it](pictures/message.png)

Send your price list under **Lists** first: messages are filled in from it, and each order is checked against it.

![An order: what was ordered, a price below the list, and the button to approve it](pictures/order.png)

Read what is marked with **?**, and press **Approve this order**. You approve exactly what you see. If anything changes afterwards, it asks again.

## 5. Match the payment

Open the order. If a payment fits, it is suggested under **Payments for this order**, with the reasons. Press **Match them**. One payment can be for several orders, and one order can be paid in parts.

Ask customers to write the order's number in the transfer, such as "order 12". Then, if the owner turns on **Match payments for me** under **Settings**, a confirmed payment of the exact amount is matched for you, once you approved the order. Everything else still waits for a person.

![A payment: confirmed, and every report behind it](pictures/payment.png)

Open the payment to see every report behind it. If your POS and your bank both reported it, it is still one payment. If they are wrongly together, say so there. Nothing is ever deleted, and who did what stays visible.

**That's it: one order, really paid.**

## 6. Every morning after that

Open **Home**. It has one line for each kind of thing that needs you, with the most urgent first. Press a line to see each one, and what to do. When the list is empty, you are done.

For anything else, press **Ask AI**, or Ctrl K. "Who has not paid?" and "Did Ada pay?" work in plain words, and in some Pidgin. It only looks things up, and common questions work before you connect an AI company. It can't approve, change or send anything.

![Ask AI beside the orders, answering who has not paid](pictures/co-pilot.png)

It works the same on a phone:

| | | |
|---|---|---|
| ![Home on a phone](pictures/phone-home.png) | ![Payments on a phone](pictures/phone-payments.png) | ![Ask AI on a phone](pictures/phone-co-pilot.png) |

## When you are ready

- **Your staff:** under **Settings**, **People**, each person gets a link and a sign-in of their own. Staff can't change connections, AI or people.
- **A safer sign-in:** under **Settings**, **Sign-in**, ask for a code from your phone too. Keep the spare codes on paper.
- **AI:** off until you turn it on. It reads messages that the simple rules can't, such as nicknames and spelling mistakes, and you check it. You choose [whose AI](ai.md#providers), bring a key and set a monthly limit.
- **Your staff's phones, and payment companies:** run `bash install` again and press **2** to give your copy a web name. It keeps everything in it. You need [a name and a computer that stays on](operations.md#put-a-copy-on-the-internet).
- **Your accounts:** approved orders go out as an Excel file under **Orders in Excel**, each of them once. They can also go to **Google Sheets** or **Zoho Books** by themselves: under **Connections**, open **Where orders go**.
- **A daily copy of everything:** [back it up](operations.md#back-up-update-and-go-back), and try the way back once.

## If something looks wrong

| You see | Do this |
|---|---|
| "Cannot connect to the Docker daemon" | Open Docker, wait until it says that it runs, and try again |
| "All predefined address pools have been fully subnetted" | Docker has too many networks from other projects. `docker network prune` lists what it means to do, and removes only those that nothing uses |
| The address doesn't open | Wait a minute, then run `bash install` again and press Enter. It goes on from what is there |
| "Your login may not use it", on Linux | Follow the page that it names, sign out of the computer, and sign in again |
| It stopped halfway, or the computer went off | Run `bash install` again. Nothing is lost |
| A payment is missing | [The connection may be quiet](runbooks/connection-quiet.md) |
| A payment looks wrong or doubled | [A payment is wrong](runbooks/wrong-payment.md) |
| Anything about a word on the screen | **Help**, at the foot of every screen |

Were you stuck somewhere? That is a fault in this page. [Tell us where](https://github.com/ikechukwuifeanyi/really-paid/issues).
