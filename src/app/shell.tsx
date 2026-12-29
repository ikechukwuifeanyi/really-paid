import {
  Banknote,
  BookOpen,
  CircleCheck,
  ClipboardPaste,
  Ellipsis,
  FileImage,
  House,
  LogOut,
  PencilLine,
  Plug,
  Plus,
  ReceiptText,
  Settings as SettingsIcon,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";
import type { Person } from "../auth/auth.ts";
import { may } from "../auth/permissions.ts";
import { showClock } from "../core/when.ts";
import { signOutForm } from "./actions.ts";
import { watched } from "./connections/health.tsx";
import { Ask } from "./copilot/copilot.tsx";
import { Form } from "./forms.tsx";
import { SOURCE } from "./help/topics.ts";
import { needs } from "./needs.ts";
import { careNeeds } from "./settings/care.tsx";
import { Logo } from "./ui/brand.tsx";
import { Count } from "./ui/count.tsx";
import { drawnAt } from "./ui/drawn.ts";
import { Going } from "./ui/going.tsx";
import { Live } from "./ui/live.tsx";
import { Middle } from "./ui/middle.tsx";
import { Modal } from "./ui/modal.tsx";

const Waiting = async ({ manage }: { manage: boolean }) => (
  <Count total={(await needs(manage)).total} />
);

/** A dot, when the backups or a new version ask for the owner. */
async function News({ care }: { care: boolean }) {
  const { trouble, newer } = await careNeeds(care);
  return (
    (trouble || newer) && (
      <span className={trouble ? "dot wrong" : "dot"} role="img" aria-label="has news" />
    )
  );
}

/** Whether the tools that report money still do, and when that was seen: an open page grows old. */
async function Working({ manage }: { manage: boolean }) {
  const { now, all } = await watched();
  if (!all.length) return null;
  const sick = all.filter(({ found }) => found.length).length;
  const words = sick
    ? `${sick === 1 ? "1 connection has" : `${sick} connections have`} a problem`
    : `${all.length === 1 ? "Your connection is" : `${all.length === 2 ? "Both" : `All ${all.length}`} connections are`} working`;
  return (
    <p className={`working ${sick ? "claimed" : "confirmed"}`}>
      {sick ? (
        <TriangleAlert size={18} aria-hidden="true" />
      ) : (
        <CircleCheck size={18} aria-hidden="true" />
      )}
      {manage ? <Link href="/connections">{words}</Link> : <span>{words}</span>}
      <small>checked {showClock(now)}</small>
    </p>
  );
}

const NewOrder = () => (
  <Modal
    look="main"
    title="New order"
    open={
      <>
        <Plus size={20} aria-hidden="true" />
        New order
      </>
    }
  >
    <div className="ways">
      <Link href="/orders/paste">
        <ClipboardPaste size={24} aria-hidden="true" />
        <span>
          <strong>Paste a message</strong>
          <small>From WhatsApp, SMS or email.</small>
        </span>
      </Link>
      <Link href="/orders/file">
        <FileImage size={24} aria-hidden="true" />
        <span>
          <strong>Send a PDF or a photo</strong>
          <small>A handwritten list, a screenshot or a purchase order.</small>
        </span>
      </Link>
      <Link href="/orders/new">
        <PencilLine size={24} aria-hidden="true" />
        <span>
          <strong>Type an order</strong>
          <small>From a call, or a customer in your shop.</small>
        </span>
      </Link>
    </div>
  </Modal>
);

const SignOut = ({ small }: { small?: boolean }) => (
  <Form
    act={signOutForm}
    look={small ? "bare square" : "quiet"}
    busy="Signing out…"
    button={
      <>
        <LogOut size={18} aria-hidden="true" />
        {!small && "Sign out"}
      </>
    }
    {...(small && { press: { "aria-label": "Sign out", title: "Sign out" } })}
    ask={{
      title: "Sign out?",
      about: "This signs you out on this device only. It also clears the questions you asked.",
      sure: "Sign out",
    }}
  />
);

const Me = ({ person }: { person: Person }) => (
  <div className="me">
    <div className="face" aria-hidden="true">
      {[...person.name][0]?.toUpperCase()}
    </div>
    <div>
      <strong>{person.name}</strong>
      <small>{person.role === "owner" ? "Owner" : "Staff"}</small>
    </div>
  </div>
);

/** Around every screen for someone who has signed in. Links they may not use are not shown. */
export function Shell({
  person,
  at,
  children,
}: {
  person: Person;
  at: string;
  children: ReactNode;
}) {
  const can = (action: Parameters<typeof may>[1]) => may(person.role, action);
  const manage = can("connection.manage");
  const daily = [
    { href: "/", name: "Home", Icon: House, shown: true },
    { href: "/payments", name: "Payments", Icon: Banknote, shown: true },
    { href: "/orders", name: "Orders", Icon: ReceiptText, shown: can("order.view") },
    { href: "/lists", name: "Lists", Icon: BookOpen, shown: can("list.view") },
  ].filter(({ shown }) => shown);
  const seldom = [
    { href: "/connections", name: "Connections", Icon: Plug, shown: manage },
    { href: "/settings", name: "Settings", Icon: SettingsIcon, shown: true },
  ].filter(({ shown }) => shown);
  const link = ({ href, name, Icon }: (typeof daily)[number]) => (
    <Link key={href} href={href} aria-current={at === href ? "page" : undefined}>
      <Icon size={20} aria-hidden="true" />
      <span>{name}</span>
      {href === "/" && (
        <Suspense fallback={<Count />}>
          <Waiting manage={manage} />
        </Suspense>
      )}
      {href === "/settings" && (
        <Suspense>
          <News care={can("care.manage")} />
        </Suspense>
      )}
      <Going />
    </Link>
  );
  return (
    <div className="app" data-who={person.id}>
      <Live drawn={drawnAt()} />
      <a className="skip" href="#main">
        Skip to the content
      </a>
      <header className="bar">
        <Logo />
        <Suspense fallback={<span className="working" />}>
          <Working manage={manage} />
        </Suspense>
        <div>
          <Ask />
          {can("order.change") && <NewOrder />}
        </div>
      </header>
      <div className="menu">
        <Logo />
        <nav aria-label="Main">
          {daily.map((one) => link(one))}
          {seldom.length > 0 && <hr />}
          {seldom.map((one) => link(one))}
        </nav>
        <div className="out">
          <Me person={person} />
          <SignOut small />
        </div>
      </div>
      <Middle>
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer className="foot">
          <p>Really Paid only shows your money. It can never move it.</p>
          <nav aria-label="About">
            <Link href="/help">Help</Link>
            <Link href="/help#data">Your data</Link>
            <a href={SOURCE} target="_blank" rel="noreferrer">
              Open source
            </a>
          </nav>
        </footer>
      </Middle>
      <nav className="tabs" aria-label="Main">
        {daily.map((one) => link(one))}
        <Modal
          look={seldom.some(({ href }) => href === at) ? "here" : ""}
          title="More"
          open={
            <>
              <Ellipsis size={20} aria-hidden="true" />
              More
            </>
          }
        >
          {seldom.length > 0 && (
            <div className="ways">
              {seldom.map(({ href, name, Icon }) => (
                <Link key={href} href={href} aria-current={at === href ? "page" : undefined}>
                  <Icon size={22} aria-hidden="true" />
                  <strong>{name}</strong>
                </Link>
              ))}
            </div>
          )}
          <Me person={person} />
          <SignOut />
        </Modal>
      </nav>
    </div>
  );
}
