"use client";

import { useRouter } from "next/navigation";
import { startTransition, useCallback, useEffect } from "react";
import { Lost } from "./ui/drawings.tsx";

/** After a restart the database is back within seconds, and nobody should have to press for that. */
const AGAIN = 5000;

/** Only a reference is shown: what went wrong is in the log of this copy. */
export default function Broken({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { refresh } = useRouter();
  // Showing it again is not enough: the server has to be asked again.
  const again = useCallback(
    () =>
      startTransition(() => {
        refresh();
        reset();
      }),
    [refresh, reset],
  );
  useEffect(() => {
    const timer = setInterval(() => !document.hidden && again(), AGAIN);
    return () => clearInterval(timer);
  }, [again]);
  return (
    <main className="alone">
      <Lost />
      <h1>This screen could not be opened</h1>
      <p>
        If you were saving something, check if it is there before you save it again. Your records
        are safe. We try again every few seconds.
      </p>
      <button type="button" className="main" onClick={again}>
        Try again
      </button>
      {error.digest && <small>For the person who set this up: {error.digest}</small>}
    </main>
  );
}
