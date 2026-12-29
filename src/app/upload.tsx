"use client";

import { FileCheck, FileUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { LARGEST_ORDER_FILE } from "../core/files.ts";
import { shrink } from "./shrink.ts";

const sizeOf = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const MB = 1024 * 1024;
const OF = {
  table: {
    ...{ accept: ".xlsx,.csv,.txt,.tsv,text/csv", kinds: "Excel or CSV", most: 10 * MB },
    less: "Choose fewer days.",
  },
  // A phone then offers its camera and its photos, and an iPhone turns its own format into JPEG.
  order: {
    accept: "image/jpeg,image/png,image/webp,application/pdf",
    ...{ kinds: "PDF, JPEG, PNG or WebP", most: LARGEST_ORDER_FILE, less: "Send only the order." },
  },
};

/** Sends the file to `to`, and only a photo is made smaller first. Its own page, under that address, then shows what it says. */
export function Upload({
  to,
  label,
  hint,
  of = "table",
}: {
  to: string;
  label: string;
  hint: string;
  of?: keyof typeof OF;
}) {
  const { accept, kinds, most, less } = OF[of];
  const router = useRouter();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<File>();

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("file");
    if (!(file instanceof File) || !file.size) return setProblem("Choose a file first.");
    setBusy(true);
    setProblem("");
    const body = of === "order" ? await shrink(file) : file;
    if (body.size > most) {
      setBusy(false);
      return setProblem(`The file is larger than ${most / MB} MB. ${less}`);
    }
    try {
      const answer = await fetch(to, { method: "POST", body });
      const said = (await answer.json()) as { saved?: string; problem?: string };
      if (said.saved) return router.push(`${to}/${said.saved}`);
      setProblem(said.problem ?? "It could not be saved. Try again.");
    } catch {
      setProblem("It was not sent. Check your internet, or sign in again.");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={send} className="stack upload">
      <label>
        {label}
        <small>{hint}</small>
        <span className={`drop ${chosen ? "chosen" : ""}`}>
          {chosen ? (
            <FileCheck size={28} aria-hidden="true" />
          ) : (
            <FileUp size={28} aria-hidden="true" />
          )}
          <span aria-live="polite">
            <strong>{chosen?.name ?? "Choose a file, or drop it here"}</strong>
            <small>{chosen ? `${sizeOf(chosen.size)}. Press to choose another.` : kinds}</small>
          </span>
          <input
            type="file"
            name="file"
            accept={accept}
            onChange={(event) => setChosen(event.target.files?.[0])}
            required
          />
        </span>
      </label>
      <button type="submit" className="main" disabled={busy}>
        {busy ? "Sending…" : "Open this file"}
      </button>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
    </form>
  );
}
