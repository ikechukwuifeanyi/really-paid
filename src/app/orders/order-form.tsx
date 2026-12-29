"use client";

import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { showMoney } from "../../core/money.ts";
import { lineAmount, readPrice, readQuantity, type TypedOrder } from "../../core/order.ts";
import { type Act, Form } from "../forms.tsx";
import { type Choice, Picker } from "../ui/picker.tsx";

const EMPTY = { what: "", quantity: "", price: "" };
const money = (minor: bigint) => showMoney({ minor, currency: "NGN" });

/** What the lines come to so far, or nothing while one of them can't be read. */
function totalOf(lines: TypedOrder["lines"]): bigint | undefined {
  let total = 0n;
  for (const { what, quantity, price } of lines) {
    if (!what.trim() && !quantity.trim() && !price.trim()) continue;
    const [many, each] = [readQuantity(quantity), readPrice(price, "NGN")];
    if (many === undefined || each === undefined) return undefined;
    total += lineAmount(many, each);
  }
  return total;
}

/** What one line comes to, once it says something that can be read. */
function comesTo(line: TypedOrder["lines"][number]): string {
  const amount = totalOf([line]);
  return amount === undefined ? "" : money(amount);
}

export type Offer = { customers: Choice[]; products: (Choice & { price?: string })[] };

type Given = Omit<Parameters<typeof Typed>[0], "entered">;

/**
 * The page keeps itself up to date. From when someone is in the form, it stays as they saw it: if
 * the order changes meanwhile, saving says so, instead of writing over what a colleague did.
 */
export function OrderForm(newest: Given) {
  const [held, hold] = useState<Given>();
  const given = held ?? newest;
  return <Typed key={given.seen} {...given} entered={() => held ?? hold(newest)} />;
}

/** Three empty lines at first, so it can be filled in before its script has loaded. */
function Typed({
  act,
  id,
  seen,
  message,
  start,
  offer,
  button,
  said,
  entered,
}: {
  act: Act;
  id: string;
  seen?: number;
  /** The message that this order is made from. */
  message?: string;
  start?: TypedOrder;
  /** Names on the owner's lists. Anything else can still be typed. */
  offer: Offer;
  button: string;
  said: string;
  entered: () => void;
}) {
  const [customer, setCustomer] = useState(start?.customer ?? "");
  const [note, setNote] = useState(start?.note ?? "");
  const [lines, setLines] = useState(start?.lines.length ? start.lines : [EMPTY, EMPTY, EMPTY]);
  const shown = useRef(lines.length);
  const last = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Straight into the line that was just added, without reaching back past the button.
    if (lines.length > shown.current) last.current?.focus();
    shown.current = lines.length;
  }, [lines.length]);
  const change = (at: number, now: Partial<typeof EMPTY>) =>
    setLines(lines.map((line, i) => (i === at ? { ...line, ...now } : line)));
  const total = totalOf(lines);
  return (
    <Form
      act={act}
      button={button}
      busy="Saving…"
      said={said}
      entered={entered}
      ask={
        // A new order waits for its own yes. A change can take an approval away.
        seen === undefined
          ? undefined
          : {
              title: "Save this change?",
              about: `The new total is ${total === undefined ? "what you typed" : money(total)}. If the order was approved, you approve it again.`,
              sure: "Save it",
            }
      }
    >
      <input type="hidden" name="id" value={id} />
      {seen !== undefined && <input type="hidden" name="seen" value={seen} />}
      {message && <input type="hidden" name="message" value={message} />}
      <Picker
        label="Customer"
        name="customer"
        choices={offer.customers}
        value={customer}
        onChange={setCustomer}
        required
      />
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines are only added at the end
        <fieldset key={i} className="order-line">
          <legend>
            <span>Line </span>
            {i + 1}
          </legend>
          <Picker
            label="What"
            name="what"
            choices={offer.products}
            box={i === lines.length - 1 ? last : undefined}
            value={line.what}
            onChange={(what) => change(i, { what })}
            // A price that was already typed was agreed with the customer, so it stays.
            onPick={({ name, price = "" }) =>
              change(i, { what: name, price: line.price.trim() ? line.price : price })
            }
          />
          <label>
            <span>How many</span>
            <input
              name="quantity"
              value={line.quantity}
              onChange={(e) => change(i, { quantity: e.target.value })}
              inputMode="decimal"
              placeholder="1"
              maxLength={20}
              autoComplete="off"
            />
          </label>
          <label>
            <span>Price for one</span>
            <input
              name="price"
              value={line.price}
              onChange={(e) => change(i, { price: e.target.value })}
              maxLength={30}
              autoComplete="off"
            />
          </label>
          <span className={`comes ${line.price.trim() ? "" : "none"}`}>
            <small>Total</small>
            {comesTo(line)}
          </span>
        </fieldset>
      ))}
      <button type="button" className="quiet" onClick={() => setLines([...lines, EMPTY])}>
        <Plus size={18} aria-hidden="true" />
        Add another line
      </button>
      <small>
        We skip empty lines. For a discount, write a price such as -500. Add delivery as its own
        line.
      </small>
      <label>
        Note (optional)
        <textarea
          name="note"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={1000}
        />
      </label>
      <p className="line total running" aria-live="polite">
        <span>Total</span>
        <strong>{total === undefined ? "Check the numbers" : money(total)}</strong>
      </p>
    </Form>
  );
}
