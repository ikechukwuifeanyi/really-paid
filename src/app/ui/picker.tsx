"use client";

import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { nameKey } from "../../core/words.ts";

export type Choice = { name: string; about?: string };
const MOST = 8;

/**
 * A box to type in that offers names we know. Anything else can still be typed. Until its script has
 * loaded, it is the browser's own list of suggestions.
 */
export function Picker<T extends Choice>({
  label,
  name,
  choices,
  value,
  onChange,
  onPick,
  box,
  required,
}: {
  label: string;
  name: string;
  choices: T[];
  value: string;
  onChange: (value: string) => void;
  onPick?: (choice: T) => void;
  box?: RefObject<HTMLInputElement | null> | undefined;
  required?: boolean;
}) {
  const id = useId();
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setReady(true), []);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const key = nameKey(value);
  const fits = choices
    .filter((one) => !value.trim() || nameKey(one.name).includes(key))
    // What starts with it is most likely meant.
    .sort((a, b) => +nameKey(b.name).startsWith(key) - +nameKey(a.name).startsWith(key))
    .slice(0, MOST);
  const shown = open && fits.length > 0;
  const pick = (choice: T) => {
    if (onPick) onPick(choice);
    else onChange(choice.name);
    setOpen(false);
    setAt(-1);
  };
  const press = (event: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const chosen = fits[at];
    if (step && fits.length) {
      event.preventDefault();
      setOpen(true);
      setAt(shown ? (at + step + fits.length) % fits.length : step > 0 ? 0 : fits.length - 1);
    } else if (event.key === "Enter" && shown && chosen) {
      event.preventDefault();
      pick(chosen);
    } else if (event.key === "Escape" && shown) {
      event.preventDefault();
      setOpen(false);
      setAt(-1);
    }
  };
  return (
    <div className="picker">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={box}
        name={name}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(event.target.value.trim() !== "");
          setAt(-1);
        }}
        onKeyDown={press}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        maxLength={200}
        autoComplete="off"
        required={required}
        {...(ready && choices.length > 0
          ? {
              role: "combobox",
              "aria-expanded": shown,
              "aria-controls": `${id}list`,
              "aria-autocomplete": "list" as const,
              "aria-activedescendant": shown && at >= 0 ? `${id}${at}` : undefined,
            }
          : { list: `${id}list` })}
      />
      {ready ? (
        <div id={`${id}list`} ref={list} role="listbox" aria-label={label} hidden={!shown}>
          {shown &&
            fits.map((one, i) => (
              // biome-ignore lint/a11y/useFocusableInteractive: the box keeps the focus, and says which is chosen
              // biome-ignore lint/a11y/useKeyWithClickEvents: the box answers the keys
              <div
                key={`${one.name} ${one.about}`}
                id={`${id}${i}`}
                role="option"
                aria-selected={i === at}
                // Pressing must not take the focus from the box before the click arrives.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => pick(one)}
              >
                <span>{one.name}</span>
                {one.about && <small>{one.about}</small>}
              </div>
            ))}
        </div>
      ) : (
        <datalist id={`${id}list`}>
          {choices.map(({ name, about }) => (
            <option key={`${name} ${about}`} value={name} />
          ))}
        </datalist>
      )}
    </div>
  );
}
