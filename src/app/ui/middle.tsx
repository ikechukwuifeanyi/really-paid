"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useRef } from "react";

/** How far each screen was scrolled, for the "back" button. The browser only remembers whole pages. */
const places = new Map<string, number>();
let back = false;
let first = true;
if (typeof window !== "undefined") window.addEventListener("popstate", () => (back = true));

/** The part between the bars. It is the only thing that scrolls, so nothing slides under anything. */
export function Middle({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const here = `${usePathname()}?${useSearchParams()}`;
  useEffect(() => {
    const main = box.current?.querySelector("main");
    // On a phone the footer scrolls too, so there it is the box itself.
    const scrollers = [box.current, main].filter((one) => !!one);
    // The next page of a list starts at its top.
    if (!first) for (const one of scrollers) one.scrollTop = (back && places.get(here)) || 0;
    // After a press in the menu the keys must scroll the new screen, not the menu that was pressed.
    if (!first && document.activeElement === document.body) main?.focus({ preventScroll: true });
    back = false;
    first = false;
    const note = (event: Event) => places.set(here, (event.target as HTMLElement).scrollTop);
    for (const one of scrollers) one.addEventListener("scroll", note, { passive: true });
    return () => {
      for (const one of scrollers) one.removeEventListener("scroll", note);
    };
  }, [here]);
  return (
    <div className="middle" ref={box}>
      {children}
    </div>
  );
}
