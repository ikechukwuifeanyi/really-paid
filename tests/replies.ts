import type { Call } from "../src/connections/contract.ts";

/**
 * Replies in the form each AI company publishes, filled in by hand. They prove that we read that
 * form, and say nothing about how well a model reads an order.
 */
type Kind = "good" | "declined" | "cut";
type Counts = { input: number; output: number };
export const COUNTS: Counts = { input: 1000, output: 200 };

export const REPLIES: Record<string, (said: string, kind?: Kind, counts?: Counts) => object> = {
  // https://platform.claude.com/docs/en/api/messages/create
  anthropic: (said, kind = "good", { input, output } = COUNTS) => ({
    type: "message",
    stop_reason: { good: "end_turn", declined: "refusal", cut: "max_tokens" }[kind],
    content: [
      { type: "thinking", thinking: "", signature: "x" },
      { type: "text", text: said },
    ],
    usage: { input_tokens: input, output_tokens: output },
  }),
  // https://developers.openai.com/api/reference/resources/responses/methods/create
  openai: (said, kind = "good", { input, output } = COUNTS) => ({
    object: "response",
    status: kind === "cut" ? "incomplete" : "completed",
    incomplete_details: kind === "cut" ? { reason: "max_output_tokens" } : null,
    output: [
      { type: "reasoning", summary: [] },
      {
        ...{ type: "message", role: "assistant", status: "completed" },
        content: [
          kind === "declined"
            ? { type: "refusal", refusal: "I can't help with that." }
            : { type: "output_text", text: said, annotations: [] },
        ],
      },
    ],
    usage: {
      ...{ input_tokens: input, output_tokens: output, total_tokens: input + output },
      ...{ input_tokens_details: { cached_tokens: 0 }, output_tokens_details: {} },
    },
  }),
  // https://ai.google.dev/api/interactions-api. A refusal comes as an error: see reader.test.ts
  google: (said, kind = "good", { input, output } = COUNTS) => ({
    object: "interaction",
    status: kind === "cut" ? "incomplete" : "completed",
    steps: [
      { type: "thought", signature: "x" },
      { type: "model_output", content: [{ type: "text", text: said }] },
    ],
    usage: {
      ...{ total_input_tokens: input, total_output_tokens: output - 150 },
      ...{ total_thought_tokens: 150, total_tokens: input + output },
    },
  }),
  // https://api-docs.deepseek.com/api/create-chat-completion
  deepseek: (said, kind = "good", { input, output } = COUNTS) => ({
    object: "chat.completion",
    choices: [
      {
        index: 0,
        finish_reason: { good: "stop", declined: "content_filter", cut: "length" }[kind],
        message: { role: "assistant", reasoning_content: "…", content: said },
      },
    ],
    usage: {
      ...{ prompt_tokens: input, completion_tokens: output, total_tokens: input + output },
      completion_tokens_details: { reasoning_tokens: 150 },
    },
  }),
};

/** What each really answered to a made-up key on 24 December 2026. */
const WRONG_KEY: Record<string, [status: number, body: unknown]> = {
  anthropic: [401, { type: "error", error: { type: "authentication_error" } }],
  openai: [401, { error: { type: "invalid_request_error", code: "invalid_api_key" } }],
  google: [
    400,
    [
      {
        error: {
          ...{ code: 400, status: "INVALID_ARGUMENT" },
          details: [
            { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" },
          ],
        },
      },
    ],
  ],
  deepseek: [401, { error: { type: "authentication_error", code: "authentication_error" } }],
};
export const wrongKey = (company: string) => WRONG_KEY[company] ?? [401, {}];

/** Made-up keys in the right form. */
export const KEYS: Record<string, string> = {
  anthropic: "sk-ant-made-up-key-for-tests",
  openai: "sk-proj-made-up-key-for-tests-that-is-as-long-as-a-real-one",
  google: "AQ.made-up-key-for-tests-only",
  deepseek: "sk-madeUpKeyForTestsOnly",
};

/** Something to call that always answers the same, and keeps what it was sent. */
export const answering = (sent: Parameters<Call>[], body: unknown, status = 200): Call =>
  (async (...given) => {
    sent.push(given);
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return { status, body: Buffer.from(text) };
  }) as Call;
