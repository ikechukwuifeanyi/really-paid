"use client";

import { Check, Copy as Two } from "lucide-react";
import { useState } from "react";

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="quiet"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setDone(true),
          () => setDone(false), // the browser may refuse; the words can still be selected
        )
      }
    >
      {done ? <Check size={18} aria-hidden="true" /> : <Two size={18} aria-hidden="true" />}
      {done ? "Copied" : "Copy"}
    </button>
  );
}
