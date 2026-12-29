# 19. A PDF gives its own words, and only a picture needs AI

Status: Accepted. 24 December 2026. It adds to [decision 4](0004-ai-suggests-people-approve.md).

## Context

Customers send purchase orders as PDFs, and lists as photos of a page. A file can be harmful, and a photo can hold a face, a phone number or the place it was taken. In a pasted message we hide numbers before an AI sees it, and check its answer against the words. In a picture we can do neither.

## Options

- **Send every file to the AI:** simple, but it costs money, sends more than is needed, and does nothing with AI off.
- **Read letters in pictures ourselves:** a large program in the image, and poor with handwriting.
- **Take out the words that a PDF already holds, and leave only pictures to the AI.**

## Decision

The third.

1. A file is what its first bytes say: PDF, JPEG, PNG or WebP. Anything else is refused.
2. A PDF is opened by [unpdf](https://github.com/unjs/unpdf), which holds Mozilla's PDF.js, in a separate process without keys or the right to read other files. Its words then take the same path as a pasted message.
3. A photo is made smaller in the browser. The place, the time and the phone are taken out of a JPEG.
4. A photo, or a PDF with a page that is a picture, goes to the AI only when a person presses the button. The question says that the whole file goes, as it is.
5. The model first copies all the words that it sees, and then gives the lines. Each line must stand in those words. The screen shows them beside the picture, and says that only a person can compare the two.

## Consequences

With AI off, a photo is kept beside the order and typed by hand. A model that misreads a number in a picture can't be caught by our code. DeepSeek reads photos with one model, and no scanned PDFs.

## How we will know

[order-files.test.ts](../../tests/order-files.test.ts): harmful, damaged and lying files. [reader.test.ts](../../tests/reader.test.ts): what each company is sent, in the form that its documents give. No real model has read a picture yet.
