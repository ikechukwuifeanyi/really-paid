"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { BAR, readTheme, THEMES, type Theme } from "../theme.ts";

const LOOKS = {
  device: { name: "Same as this device", short: "Device", Icon: Monitor },
  light: { name: "Light", short: "Light", Icon: Sun },
  dark: { name: "Dark", short: "Dark", Icon: Moon },
};
const page = () => document.documentElement;
const now = () => readTheme(page().dataset.theme);
/** The page itself holds the choice, so both switches always agree. */
const watch = (changed: () => void) => {
  const watcher = new MutationObserver(changed);
  watcher.observe(page(), { attributeFilter: ["data-theme"] });
  return () => watcher.disconnect();
};
function choose(theme: Theme) {
  page().dataset.theme = theme;
  // biome-ignore lint/suspicious/noDocumentCookie: the server reads it, so that a page is never drawn in the wrong one first
  document.cookie = `theme=${theme}; path=/; max-age=31536000; samesite=lax`;
  for (const bar of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))
    bar.content = BAR[theme === "device" ? (bar.media.includes("dark") ? "dark" : "light") : theme];
}

export function ThemeSwitch({ value, words }: { value: Theme; words?: boolean }) {
  const theme = useSyncExternalStore(watch, now, () => value);
  const group = useId();
  return (
    <fieldset className={words ? "theme words" : "theme"}>
      <legend className="unseen">Light or dark</legend>
      {THEMES.map((one) => {
        const { name, short, Icon } = LOOKS[one];
        return (
          <label key={one} title={name}>
            <input
              type="radio"
              name={group}
              checked={theme === one}
              onChange={() => choose(one)}
              aria-label={name}
            />
            <Icon size={18} aria-hidden="true" />
            {words && <span aria-hidden="true">{short}</span>}
          </label>
        );
      })}
    </fieldset>
  );
}
