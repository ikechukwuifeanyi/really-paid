import { onChange } from "../../db/changes.ts";
import { mayView } from "../guard.ts";

/** Then the browser asks again, and has to be signed in still. */
const LONGEST = 10 * 60_000;
/** Something in between may close a line that says nothing. */
const BEAT = 25_000;
/** Many changes at once are one piece of news. */
const TOGETHER = 400;

const ends = new Set<() => void>();
// A page that is open must not hold up a restart.
process.once("SIGTERM", () => {
  for (const end of ends) end();
});

/** Says to an open page that something changed, and never what. The page then asks for itself again. */
export async function GET(request: Request) {
  await mayView("settings.view");
  // Something may change after a page was drawn and before its line is open.
  const drawn = Number(new URL(request.url).searchParams.get("drawn") || Number.NaN);
  const say = new TextEncoder();
  let end = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(out) {
      let soon: NodeJS.Timeout | undefined;
      const send = (words: string) => out.enqueue(say.encode(words));
      const stop = onChange(
        () => {
          soon ??= setTimeout(() => {
            soon = undefined;
            send("data: changed\n\n");
          }, TOGETHER);
        },
        { drawn: Number.isFinite(drawn) ? drawn : 0 },
      );
      const beat = setInterval(() => send(":\n\n"), BEAT);
      const over = setTimeout(() => end(), LONGEST);
      end = () => {
        if (!ends.delete(end)) return;
        stop();
        clearInterval(beat);
        clearTimeout(over);
        clearTimeout(soon);
        try {
          out.close();
        } catch {} // the browser went first
      };
      ends.add(end);
      send("retry: 2000\n\n");
    },
    cancel: () => end(),
  });
  request.signal.addEventListener("abort", () => end());
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
