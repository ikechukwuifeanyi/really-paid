"use client";

import { useEffect } from "react";

let last = 0;

/** How much waits. While the new number is on its way the last one stays, so that it never blinks. */
export function Count({ total }: { total?: number }) {
  const shown = total ?? last;
  useEffect(() => {
    if (total !== undefined) last = total;
  }, [total]);
  return shown > 0 && <span className="count">{shown > 99 ? "99+" : shown}</span>;
}
