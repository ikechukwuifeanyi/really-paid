# 13. The owner chooses whose AI reads

Status: Accepted. 24 December 2026. It adds to [decision 4](0004-ai-suggests-people-approve.md), and changes none of its limits.

## Context

Reading worked with one AI company. A shop may already pay another, may not be able to pay that one from Nigeria, or may not want its customers' words in some country. Prices for the same work differ by more than ten times.

## Options

- **One company, chosen by us:** the least to build and test, and the wrong choice for many shops.
- **A service that passes requests on to all of them:** one format, but one more company sees every message and holds a key.
- **A box for any address in a common format:** anyone could be reached, also an address inside the owner's network. Prices, privacy and errors would be unknown, so the limit and the consent would mean little.
- **A short list, each with its own small file.**

## Decision

Four to choose from: OpenAI, Google, DeepSeek and Anthropic. OpenAI's and Google's assistants are the two most used in Nigeria by [public counts](https://leadership.ng/ai-assistants-chatgpt-holds-79-global-share-gemini-trails/), and [Microsoft's report](https://blogs.microsoft.com/on-the-issues/2026/01/08/global-ai-adoption-in-2025/) finds DeepSeek's use surging across Africa.

One file for each says how to ask and how to read the reply, and nothing else. What is asked, what is hidden first, the monthly limit and the check of each answer are the same code for all. None is chosen for the owner. Before agreeing, the owner sees the company, its country, its prices and what it says it does with the words.

One company is in use at a time. Its key is erased on a change, and is never sent to another. We tell each of them not to keep requests for later where it offers that.

## Consequences

Prices, models and terms change, and now in four places. Each file has the date they were read. DeepSeek promises JSON but not our exact form, so its answers may be turned away more often. A model being in the list does not mean that it reads well: only the [test](../ai.md#the-test) says that.

## How we will know

[reader.test.ts](../../tests/reader.test.ts) puts all four through the same cases, with replies in their published form.
