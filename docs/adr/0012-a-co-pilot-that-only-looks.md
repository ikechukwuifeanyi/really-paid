# 12. The co-pilot looks things up, and does nothing else

Status: Accepted. 23 December 2026. It adds to [decision 4](0004-ai-suggests-people-approve.md), and changes none of its limits.

## Context

An owner at a counter wants to ask "did Ada pay?" without looking for the right screen. An assistant that words its own answers can say "yes" when nothing arrived, and goods go out. Names and messages in our records come from strangers, so whatever a model reads may hold instructions.

## Options

- **A model with tools that writes the answer:** the most natural, but it would read payments, could be steered by a payer's name, and could be wrong while sounding sure.
- **Only a search box and a help page:** safe, but people must know the right words.
- **A closed list of look-ups.** Something chooses one from the question, and our own code looks it up and words the answer.

## Decision

The co-pilot has eleven look-ups, and each only reads. Plain rules choose one for common questions, in English and some Pidgin, so it works without AI. Only a question that the rules can't place goes to the owner's AI provider, and only if the owner ticked that apart from reading orders. The model gets the question and the list of our answers. It gives back a choice, and a name, number or amount that must stand in the question itself.

Every sentence in an answer is ours, every number comes from the records at that moment, and every line links to its screen. It never says that something is paid unless the money is confirmed.

It is a panel beside every screen. It docks at either side, floats, or closes, and covers the screen on a phone. What was asked stays in the open tab, also when the page is loaded again, until the tab is closed, someone signs out, or a day has passed. Older answers say when they were given. We keep who asked the AI, when, and what it cost, but not the question.

## Consequences

It can't be talked into anything, because there is nothing it can do. It also can't hold a conversation, compare two months or do a task for someone. Each new kind of question is code, with a test.

## How we will know

[asking.test.ts](../../tests/asking.test.ts): what people type and what they mean, a model that obeyed an attack, and every look-up tried by each role with nothing changed. In use: which questions get "I can't answer that". Letting it change anything needs a new decision.
