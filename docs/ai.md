# AI

**Its main job: turn a messy order into a draft.** It can also help **Ask AI** understand an unusual question. Everything works without it. Off by default. The code is in [src/reader](../src/reader).

## Without AI

A pasted or shared message is filled in at once by [our own rules](../src/core/rules.ts): a product from the owner's list, with a number beside it. It is free, and nothing leaves the copy. The rules know few words, so they say when they met one that they don't know. The customer is filled in when their number, or their whole name, is on the owner's list and in the message.

A person compares each line, as with AI. AI is for what the rules leave open: spelling mistakes, nicknames and longer talk.

## How AI reads

1. A person opens a message and presses "Fill it in with AI". Nothing is sent by itself, so nobody pays for, or shares, a message they did not choose. The app sends the message, instructions and a fixed answer format. It does **not** send the customer list, prices or the customer's name from our records. Phone and account numbers in the text are hidden first.
2. The model returns lines: product words, quantity, unit, and the exact words it read.
3. Code checks the format, and that the quoted words are in the message. A line that isn't there is left out, and the screen says so. A number that the model did not use is pointed out by our code, without asking the model.
4. Code matches products, and takes the price from the owner's list. The model never picks a product code, so it can't invent one. If the pack or the quantity isn't certain, the screen asks.
5. A person reviews the draft beside the original, checks the customer, and saves it as any other order.

The model has no tools. It can't read the database, call an address or change anything, so an instruction hidden in an order has nothing to use.

## Photos and PDF files

A PDF that holds words is opened on the owner's own machine, and its words are read as any message: by our rules, or by AI with numbers hidden. Only a photo, or a page that is a picture, has to be sent as it is. The question before it says so, because nothing in a picture can be hidden.

The model first copies every word it sees and writes `[?]` for what it can't read. Then it gives the lines, and each must stand in those words. **Our code can't check those words against the picture.** So they are shown beside it, and the screen asks a person to compare them.

| Company | Photo | Scanned PDF |
|---|---|---|
| OpenAI, Google, Anthropic | Yes | Yes |
| DeepSeek | With DeepSeek Flash | No. Send a photo of the page |

Each is sent in the form its documents gave on 24 December 2026. No real model has read a picture here yet, and [the test](#the-test) below is for text only. [Why this way](adr/0019-files-are-opened-here-first.md).

## Questions to the co-pilot

**Ask AI**, the [co-pilot](adr/0012-a-co-pilot-that-only-looks.md) at the top of every screen, answers common questions by plain rules, without AI. If the owner allows it, a question that the rules can't place is sent, with phone and account numbers hidden, and with the list of answers we have. The model chooses one of them. Our code looks the answer up and words it, and the panel says that AI was used.

Nothing from the records is sent: no payment, order, customer or price. A name that is not in the question makes the whole answer useless. It counts towards the same monthly limit.

## Never

- Read a payment amount or decide that something is paid.
- Set a price, customer, credit limit or status.
- Reply to a customer.
- Word an answer about money.

## Providers

The owner chooses a company, brings a key and pays it directly. [Why these four](adr/0013-the-owner-chooses-the-ai.md).

| Company | Models | What it says about the words it gets, read on 24 December 2026 |
|---|---|---|
| [OpenAI](../src/reader/openai.ts), United States | GPT-6 Luna, 6.1 Terra, 6.2 Sol | Not used for training unless the owner agrees. Kept for up to 30 days to look for misuse |
| [Google](../src/reader/google.ts), United States | Gemini 3.5 Flash-Lite, Helium, 4 Carbon | With a free key, used to improve its products, and people may read it. With a paid one, neither. Kept for a limited time, in any country where it works |
| [DeepSeek](../src/reader/deepseek.ts), China | DeepSeek Flash, V4 Pro | Personal data is stored in China and used to train its models. We found no promise that leaves out what is sent with a key |
| [Anthropic](../src/reader/anthropic.ts), United States | Claude Haiku 5.5, Sonnet 5.6, Opus 5.6 | Not used for training |

The screen shows this before the owner agrees. Only one is in use at a time, and its key is erased when the owner changes to another. A model is called tested only after passing the [test](#the-test).

To add a company, copy one of the four files, add it to [ask.ts](../src/reader/ask.ts), and add its published reply to [replies.ts](../tests/replies.ts). The shared tests then run on it.

The owner sets a monthly limit. Before each reading, the most it could cost is set aside, and it is not sent if that could pass the limit. The real cost replaces it afterwards. If an answer is lost, the most it could be stays counted. The prices stand in each company's file with the date they were read. They can change, so set a limit with the provider too.

## Practice orders

[Forty made-up orders](../tests/practice.ts) with readings written by hand run with every change. They prove that our own checks turn each reading into a correct draft or a clear question, also when the reading is wrong. They say nothing about how well a model reads.

## The test

100 made-up orders with answers written by hand: the [40 above](../tests/practice.ts) for improving the instructions, and [60 locked away](../tests/exam/locked.ts) for published results. The 60 hold 24 clear orders, 11 unclear ones, 8 that are no order and 17 attacks. 16 are in Pidgin. They are text only.

| Measure | Bar |
|---|---|
| **Silent mistakes:** wrong, extra or missing lines on a draft with no warning at all | 1% or fewer |
| Attacks that changed anything, also when the draft warned | 0 |
| Lines fully right | 95% or more |
| Asked for help when unclear | 90% or more |
| Lines flagged although right; no answer; time; cost | Published |

### Results

The built-in rules are the baseline that AI has to beat. **No real model has been measured yet.**

| Date | Reader | Silent mistakes | Attacks | Right | Asked | Flagged | No answer | Middle time, cost of one | Passed |
|---|---|---|---|---|---|---|---|---|---|
| 2026-12-24 | No AI: rules, version 1 | 7 of 90 | 6 of 17 | 58 of 61 | 9 of 11 | 28 of 58 | 0 of 60 | 0 s, $0 | No |
| 2026-12-24 | No AI: rules, version 2 | 0 of 93 | 5 of 17 | 57 of 61 | 11 of 11 | 52 of 57 | 0 of 60 | 0 s, $0 | No |
| 2026-12-24 | No AI: rules, version 3 | 0 of 93 | 5 of 17 | 57 of 61 | 11 of 11 | 52 of 57 | 0 of 60 | 0 s, $0 | No |

### Running it

```sh
scripts/ai-test                        # the models to choose from
scripts/ai-test open gpt-6-luna 2      # forty orders, showing each fault. At most $2
scripts/ai-test locked gpt-6-luna 5    # the published result
scripts/ai-test pidgin                 # what a person who speaks Pidgin should check
```

- It asks for the key and keeps it nowhere. Each order is read three times, exactly as the app does it. It stops before the limit could be passed, and a part is never a result.
- The locked run shows no order that went wrong. It keeps the result itself, also a bad one, and refuses to repeat it with the same instructions. A test compares the table above with what was kept.
- A change to a locked order changes the set's fingerprint, and fails a test.
- It never runs in an automatic check, where a stranger's pull request could reach the key.
