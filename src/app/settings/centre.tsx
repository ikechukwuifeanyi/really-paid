"use client";

import { useEffect, useRef } from "react";

/** Slides the row of screens, where it is wider than the phone, so that the open one is in sight. */
export function Centre() {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const row = here.current?.parentElement;
    const open = row?.querySelector<HTMLElement>("[aria-current]");
    if (row && open)
      row.scrollLeft = open.offsetLeft - row.offsetLeft - (row.clientWidth - open.clientWidth) / 2;
  });
  return <span ref={here} hidden />;
}
