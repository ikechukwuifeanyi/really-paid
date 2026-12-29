import { base64, bearer, type Company, isPdf } from "./company.ts";

/** Prices, keys and format: https://platform.claude.com/docs, read on 23 December 2026. */
export const anthropic: Company = {
  id: "anthropic",
  title: "Claude",
  name: "Anthropic",
  logo: {
    size: [35, 24],
    shapes: [
      {
        fill: "ink",
        path: "M0 24L9.567 0H15.055L24.623 24H19.263L17.311 18.96H7.295L5.343 24H0ZM9.023 14.496H15.583L12.303 6.064L9.023 14.496ZM29.039 24L19.471 0H24.719L34.287 24H29.039Z",
      },
    ],
  },
  place: "Anthropic, a company in the United States",
  // https://www.anthropic.com/legal/commercial-terms
  terms: "Anthropic’s terms say that it may not train its models on what is sent with a key.",
  prices: { read: "23 December 2026" },
  models: [
    { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", input: 100n, output: 500n },
    { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", input: 2000n, output: 10_000n },
    { id: "claude-opus-5-6", name: "Claude Opus 5.6", input: 4000n, output: 20_000n },
  ],
  key: {
    hint: "Make one in the Claude Console, and set a spending limit there too.",
    shape: /^sk-ant-(?!admin)\S{10,300}$/,
    wrong: "It starts with sk-ant-, and is not an admin key.",
  },
  operations: [
    {
      ...{ name: "ask", method: "POST", effect: "read", seconds: 45 },
      ...{ url: "https://api.anthropic.com/v1/messages", headers: ["anthropic-version"] },
    },
    {
      ...{ name: "check-key", method: "GET", effect: "read" },
      ...{ url: "https://api.anthropic.com/v1/models", headers: ["anthropic-version"] },
    },
  ],
  headers: (key) => ({ ...bearer(key), "anthropic-version": "2026-10-21" }),
  // https://platform.claude.com/docs/en/build-with-claude/vision and /pdf-support
  picture: { tokens: 4784, pdf: true },
  body: (model, { rules, words, shape, most, picture }) => ({
    model,
    max_tokens: most,
    system: rules,
    // Copying needs little thought. The published test decides if this is enough.
    output_config: { effort: "low", format: { type: "json_schema", schema: shape } },
    messages: [
      {
        role: "user",
        content: picture
          ? [
              {
                type: isPdf(picture) ? "document" : "image",
                source: { type: "base64", media_type: picture.kind, data: base64(picture) },
              },
              { type: "text", text: words },
            ]
          : words,
      },
    ],
  }),
  reply: ({ stop_reason: why, content, usage }) => ({
    ...{ input: usage?.input_tokens, output: usage?.output_tokens },
    ...(why === "refusal" && { problem: "declined" }),
    ...(why === "max_tokens" && { problem: "cut_short" }),
    ...(why === "end_turn" &&
      Array.isArray(content) && { said: content.filter((p) => p?.type === "text").at(-1)?.text }),
  }),
};
