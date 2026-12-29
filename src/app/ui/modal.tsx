"use client";

import { X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

/** What a form inside a pop-up calls when its work is done. */
const Done = createContext<() => void>(() => {});
export const useDone = () => useContext(Done);

/**
 * A pop-up made of the browser's own dialog, so the keyboard stays inside it, Escape closes it and
 * the focus goes back to its button. `command` lets it open before our script has loaded.
 */
export function Modal({
  open,
  look = "quiet",
  title,
  about,
  children,
  before,
  press,
}: {
  open: ReactNode;
  look?: string;
  title: string;
  about?: ReactNode;
  children: ReactNode;
  /** Says no when it should stay closed, such as while a form around it is not filled in. */
  before?: (button: HTMLButtonElement) => boolean;
  /** What else the button that opens it says of itself. */
  press?: React.ButtonHTMLAttributes<HTMLButtonElement>;
}) {
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);
  const [round, setRound] = useState(0);
  const close = () => box.current?.close();
  const command = (what: string) => ({ command: what, commandfor: id }) as object;
  // Shown again by the "back" button, a page must not come back with a pop-up over it.
  useEffect(() => () => box.current?.close(), []);
  return (
    <>
      <button
        type="button"
        className={look}
        aria-haspopup="dialog"
        {...command("show-modal")}
        onClick={(event) => {
          // Without this the browser would open it by itself, as `command` tells it to.
          if (before && !before(event.currentTarget)) return event.preventDefault();
          if (!box.current?.open) box.current?.showModal();
        }}
        {...press}
      >
        {open}
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape already does the same */}
      <dialog
        id={id}
        ref={box}
        aria-labelledby={`${id}title`}
        onClose={() => setRound(round + 1)}
        onClick={(event) => {
          // A click beside it closes it, unless it shows something that is shown only once.
          if (event.target === box.current && !box.current.querySelector("output")) close();
          // Another screen takes it away. The one that is already open behind it would not.
          const link = (event.target as Element).closest("a");
          if (link && !link.target && link.pathname === location.pathname) close();
        }}
      >
        <div>
          <header>
            <h2 id={`${id}title`}>{title}</h2>
            <button
              type="button"
              className="bare square"
              aria-label="Close"
              {...command("close")}
              onClick={close}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>
          {about && <div className="about">{about}</div>}
          <Done key={round} value={close}>
            {children}
          </Done>
        </div>
      </dialog>
    </>
  );
}
