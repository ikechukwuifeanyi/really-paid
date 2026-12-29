"use client";

import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";

const NAME = "really-paid:said";
/** Says that something was done, over whichever screen comes next. */
export const say = (words: string) =>
  window.dispatchEvent(new CustomEvent(NAME, { detail: words }));

/** One at a time. It goes by itself, because the screen behind it already shows what changed. */
export function Said() {
  const [now, setNow] = useState<{ words: string; id: number }>();
  useEffect(() => {
    const hear = (event: Event) =>
      setNow({ words: (event as CustomEvent<string>).detail, id: Date.now() });
    window.addEventListener(NAME, hear);
    return () => window.removeEventListener(NAME, hear);
  }, []);
  useEffect(() => {
    if (!now) return;
    const timer = setTimeout(() => setNow(undefined), 6000);
    return () => clearTimeout(timer);
  }, [now]);
  return (
    <div className="said" role="status">
      {now && (
        <p key={now.id}>
          <Check size={18} aria-hidden="true" />
          {now.words}
          <button type="button" aria-label="Hide this" onClick={() => setNow(undefined)}>
            <X size={16} aria-hidden="true" />
          </button>
        </p>
      )}
    </div>
  );
}
