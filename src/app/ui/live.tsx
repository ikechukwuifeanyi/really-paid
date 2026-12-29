"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/** What depends only on the time, such as how long nothing has arrived, is asked for this often. */
const OLD = 5 * 60_000;

/** Forms that someone has typed in and not sent yet. */
const edited = new Set<Element>();
const formOf = ({ target }: Event) =>
  (target as Element | null)?.closest("main form:not([method=get])");

/** Someone who answers a question or fills in a form must not see it change under their hands. */
const busy = () => {
  for (const form of edited) if (!form.isConnected) edited.delete(form);
  return edited.size > 0 || document.querySelector("dialog[open]") !== null;
};

/** Keeps the open screen true: when something changed, it is asked for again, and nothing typed is lost. */
export function Live({ drawn }: { drawn: number }) {
  const at = useRef(drawn);
  at.current = drawn;
  const { refresh } = useRouter();
  useEffect(() => {
    let [news, missed]: [EventSource | undefined, boolean] = [undefined, false];
    const catchUp = () => {
      if (!missed || document.hidden || busy()) return;
      missed = false;
      refresh();
    };
    const heard = () => {
      missed = true;
      catchUp();
    };
    const listen = () => {
      if (document.hidden) {
        // A browser allows few open lines to one address, so a hidden page gives its own back.
        news?.close();
        news = undefined;
        missed = true;
        return;
      }
      catchUp();
      if (news) return;
      // It is told at once of what changed since then, also when the line broke and comes back.
      news = new EventSource(`/live?drawn=${at.current}`);
      news.onmessage = heard;
      news.onerror = () => {
        // Refused for good: the sign-in has ended, and asking again leads to the door.
        if (news?.readyState === EventSource.CLOSED) {
          news = undefined;
          setTimeout(heard, 2000);
        }
      };
    };
    const typed = (event: Event) => {
      const form = formOf(event);
      if (form) edited.add(form);
    };
    // After the event, when the form is empty again or the pop-up is closed.
    const free = () => setTimeout(catchUp, 0);
    // The framework empties a form once it was sent. After a mistake it keeps what was typed.
    const sent = (event: Event) => {
      if (event.defaultPrevented) return;
      edited.delete(event.target as Element);
      free();
    };
    listen();
    const old = setInterval(() => {
      listen();
      heard();
    }, OLD);
    // A pop-up or a form that goes away with its screen says nothing, so what was missed is looked at again.
    const late = setInterval(catchUp, 1000);
    document.addEventListener("visibilitychange", listen);
    document.addEventListener("input", typed);
    document.addEventListener("reset", sent);
    document.addEventListener("close", free, true);
    return () => {
      news?.close();
      clearInterval(old);
      clearInterval(late);
      document.removeEventListener("visibilitychange", listen);
      document.removeEventListener("input", typed);
      document.removeEventListener("reset", sent);
      document.removeEventListener("close", free, true);
    };
  }, [refresh]);
  return null;
}
