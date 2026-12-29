"use client";

import { useState } from "react";
import { LONGEST_MESSAGE } from "./message.tsx";

/** Keeps the words when something is wrong: a form is emptied after it is sent. */
export function PasteBox() {
  const [words, setWords] = useState("");
  return (
    <label>
      What the customer wrote
      <textarea
        name="words"
        rows={8}
        value={words}
        onChange={(e) => setWords(e.target.value)}
        maxLength={LONGEST_MESSAGE}
        required
      />
    </label>
  );
}
