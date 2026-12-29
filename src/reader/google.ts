import { base64, type Company, isPdf } from "./company.ts";

/** Prices, keys and format: https://ai.google.dev/gemini-api/docs, read on 24 December 2026. */
export const google: Company = {
  id: "google",
  title: "Gemini",
  name: "Google",
  logo: {
    size: [66, 66],
    shapes: [
      {
        fill: "ink",
        path: "M58.6819 29.4195C53.6116 27.2369 49.1753 24.2426 45.3711 20.4403C41.5688 16.638 38.5745 12.1998 36.3919 7.12951C35.554 5.18629 34.8807 3.18883 34.3645 1.14087C34.1962 0.471311 33.5958 0 32.9057 0C32.2156 0 31.6152 0.471311 31.4469 1.14087C30.9307 3.18883 30.2574 5.18442 29.4195 7.12951C27.2369 12.1998 24.2426 16.638 20.4403 20.4403C16.638 24.2426 12.1998 27.2369 7.12951 29.4195C5.18629 30.2574 3.18883 30.9307 1.14087 31.4469C0.471311 31.6152 0 32.2156 0 32.9057C0 33.5958 0.471311 34.1962 1.14087 34.3645C3.18883 34.8807 5.18442 35.554 7.12951 36.3919C12.1998 38.5745 16.6361 41.5688 20.4403 45.3711C24.2444 49.1734 27.2369 53.6116 29.4195 58.6819C30.2574 60.6251 30.9307 62.6226 31.4469 64.6705C31.6152 65.3401 32.2156 65.8114 32.9057 65.8114C33.5958 65.8114 34.1962 65.3401 34.3645 64.6705C34.8807 62.6226 35.554 60.627 36.3919 58.6819C38.5745 53.6116 41.5688 49.1753 45.3711 45.3711C49.1734 41.5688 53.6116 38.5745 58.6819 36.3919C60.6251 35.554 62.6226 34.8807 64.6705 34.3645C65.3401 34.1962 65.8114 33.5958 65.8114 32.9057C65.8114 32.2156 65.3401 31.6152 64.6705 31.4469C62.6226 30.9307 60.627 30.2574 58.6819 29.4195Z",
      },
    ],
  },
  place: "Google, a company in the United States",
  // https://ai.google.dev/gemini-api/terms
  terms:
    "Use a key from a project with billing turned on. With a free one, Google says that it uses the words to improve its products and that people may read them. With a paid one it says it does neither, and may keep them for a limited time, in any country where it works, to look for misuse.",
  prices: { read: "24 December 2026", note: "They are for a project with billing turned on." },
  models: [
    { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", input: 300n, output: 2500n },
    { id: "gemini-helium", name: "Gemini Helium", input: 1500n, output: 7500n },
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon", input: 4000n, output: 20_000n },
  ],
  key: {
    hint: "Make one in Google AI Studio, in a project with billing, and set a spend cap there too.",
    shape: /^(AIza|AQ\.)\S{20,300}$/,
    wrong: "It starts with AQ. or AIza.",
  },
  operations: [
    {
      ...{ name: "ask", method: "POST", effect: "read", seconds: 45 },
      url: "https://generativelanguage.googleapis.com/v1beta/interactions",
      headers: ["x-goog-api-key", "api-revision"],
    },
    {
      ...{ name: "check-key", method: "GET", effect: "read" },
      url: "https://generativelanguage.googleapis.com/v1beta/models",
      headers: ["x-goog-api-key", "api-revision"],
    },
  ],
  headers: (key) => ({ "x-goog-api-key": key, "api-revision": "2026-05-20" }),
  // https://ai.google.dev/gemini-api/docs/media-resolution. It says "about" 1,120, so twice that is set aside.
  picture: { tokens: 2240, pdf: true },
  body: (model, { rules, words, shape, most, picture }) => ({
    model,
    // It would keep the words for up to 55 days for us to fetch again. We never do.
    store: false,
    generation_config: { max_output_tokens: most, thinking_level: "low" },
    response_format: { type: "text", mime_type: "application/json", schema: shape },
    system_instruction: rules,
    input: picture
      ? [
          {
            type: isPdf(picture) ? "document" : "image",
            ...{ data: base64(picture), mime_type: picture.kind, resolution: "high" },
          },
          { type: "text", text: words },
        ]
      : words,
  }),
  reply: ({ status, steps, usage }) => {
    const last = Array.isArray(steps)
      ? steps.filter((step) => step?.type === "model_output").at(-1)?.content
      : undefined;
    const [all, input] = [usage?.total_tokens, usage?.total_input_tokens];
    return {
      // It counts thinking apart from words, and bills both as output.
      ...{ input, output: typeof all === "number" ? all - input : undefined },
      ...(status === "incomplete" && { problem: "cut_short" }),
      ...(status === "completed" &&
        Array.isArray(last) && {
          said: last
            .filter((part) => part?.type === "text")
            .map((part) => part.text)
            .join(""),
        }),
    };
  },
  // A wrong key is only "a bad request" here, and an error may come inside a list.
  refusal: (status, json) => {
    const error = (Array.isArray(json) ? json[0] : json)?.error;
    if (status !== 400 || !error) return undefined;
    const reasons = Array.isArray(error.details) ? error.details : [];
    if (reasons.some((one: { reason?: unknown }) => one?.reason === "API_KEY_INVALID"))
      return "key";
    return ["safety", "jailbreak", "prohibited_content", "blocklist"].includes(error.code)
      ? "declined"
      : undefined;
  },
};
