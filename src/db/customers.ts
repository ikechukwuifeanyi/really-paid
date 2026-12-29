import type { Pool, PoolClient } from "pg";
import { fits, inBytes, inText, phoneTail, type Sought } from "../core/customer.ts";
import type { FileKind } from "../core/files.ts";
import type { ListKind } from "../core/lists.ts";
import { holdOrder } from "./orders.ts";
import { joining } from "./payments.ts";
import { record } from "./people.ts";
import { type Removed, removeCustomer } from "./removing.ts";

/** Looking through every original takes longer than a page may. */
const PATIENCE = 60_000;
const ask = <R extends object>(client: Pool | PoolClient, text: string, values: unknown[]) =>
  client.query<R>({ text, values, query_timeout: PATIENCE } as { text: string; values: unknown[] });

/** Without accents and in small letters, as the name that is looked for. */
const PLAIN = (text: string) =>
  `lower(regexp_replace(normalize(${text}, NFKD), '[\\u0300-\\u036f]', '', 'g'))`;
/** Whether a text holds the name ($1) or the phone number ($2). */
const SAYS = (text: string) => `(${PLAIN(text)} ~ $1
  OR regexp_replace(${text}, '\\D', '', 'g') LIKE '%' || $2 || '%')`;

const SAYS_ARRIVED = `(${PLAIN("a.content::text")} ~ $4
  OR regexp_replace(a.content::text, '\\D', '', 'g') LIKE '%' || $5 || '%')`;

export const PIECES = ["order", "payment", "message", "chat", "line", "original"] as const;
export type PieceKind = (typeof PIECES)[number];
/** One thing that is kept and may be about them. */
export type Piece = {
  kind: PieceKind;
  id: string;
  /** Surely about them: the very same name, or their phone number. */
  sure: boolean;
  at: Date;
  /** What it was found by: a name, or the words around. */
  words: string;
  number?: string;
  amount?: bigint;
  currency?: string;
  /** The list it is on, or the connection it came through. */
  from?: string;
};
export type Pick = { kind: PieceKind; id: string };

/** Of each kind. More than these are never shown as if they were all. */
export const MOST = 100;
export type Found = { pieces: Piece[]; more: boolean };

const never = String.raw`\M\m`;
/** Without a phone number: a letter that is in no figures, and in no bytes that are written out. */
const digits = (phone: string | undefined) => (phone ? phoneTail(phone) : "é");

/** The number as people write it, with spaces, dots or dashes in between. */
const spread = (tail: string) => [...tail].join("[ ().-]{0,2}");

export async function findCustomer(pool: Pool, sought: Sought): Promise<Found> {
  const [name, tail] = [sought.name ? inText(sought.name) : never, digits(sought.phone)];
  const { rows: names } = await ask<{ name: string }>(
    pool,
    `SELECT DISTINCT customer AS name FROM order_version
     UNION SELECT name FROM list_line WHERE kind <> 'products'
     UNION SELECT payer FROM evidence WHERE payer IS NOT NULL`,
    [],
  );
  const like = names.flatMap(({ name }) => (fits(sought.name, name) ? [name] : []));
  const said = [name, tail, like, MOST + 1];

  const [orders, payments, messages, chats, lines, originals] = await Promise.all([
    ask<{ id: string; number: string; words: string; at: Date; currency: string; amount: string }>(
      pool,
      `SELECT * FROM (SELECT DISTINCT ON (o.id) o.id, o.number, v.customer AS words, v.currency,
         v.total_minor AS amount, o.created_at AS at
         FROM order_version v JOIN customer_order o ON o.id = v.order_id
         WHERE v.customer = ANY($3) OR ${SAYS("v.note")} ORDER BY o.id, v.version DESC) f
       ORDER BY number::bigint DESC LIMIT $4`,
      said,
    ),
    ask<{ id: string; words: string; at: Date; currency: string; amount: string; from: string }>(
      pool,
      `SELECT * FROM (SELECT DISTINCT ON (coalesce(p.payment_id, e.id)) coalesce(p.payment_id, e.id) AS id,
         coalesce(e.payer, e.words, '') AS words, e.occurred_at AS at, e.currency, e.amount_minor AS amount,
         c.label AS from
         FROM evidence e JOIN connection c ON c.id = e.connection_id
         LEFT JOIN payment_evidence p ON p.evidence_id = e.id AND p.undone_at IS NULL
         WHERE e.payer = ANY($3) OR ${SAYS("e.words")}
           -- Someone else can have paid for them, so these are only offered.
           OR p.payment_id IN (SELECT m.payment_id FROM order_match m JOIN order_version v USING (order_id)
             WHERE m.undone_at IS NULL AND (v.customer = ANY($3) OR ${SAYS("v.note")}))
         ORDER BY coalesce(p.payment_id, e.id), e.payer = ANY($3) DESC NULLS LAST, e.id) f
       ORDER BY at DESC LIMIT $4`,
      said,
    ),
    ask<{ id: string; words: string; sender: string | null; at: Date }>(
      pool,
      `SELECT m.id, left(m.body, 300) AS words, m.sender, m.saved_at AS at FROM order_message m
       WHERE m.erased_at IS NULL
         AND (${SAYS("m.body")} OR ${SAYS("m.sender")})
       ORDER BY m.saved_at DESC LIMIT $3`,
      [name, tail, MOST + 1],
    ),
    ask<{ id: string; words: string; sender: string | null; at: Date }>(
      pool,
      `SELECT id, left(words, 300) AS words, concat_ws(', ', sender, customer) AS sender, sent_at AS at
       FROM chat_line WHERE words IS NOT NULL
         AND (${SAYS("words")} OR ${SAYS("sender")} OR ${SAYS("customer")})
       ORDER BY sent_at DESC LIMIT $3`,
      [name, tail, MOST + 1],
    ),
    // The same line comes back in every newer list, so it is shown once.
    ask<{ id: string; words: string; phone: string | null; at: Date; from: ListKind }>(
      pool,
      `SELECT * FROM (SELECT DISTINCT ON (l.kind, l.name, l.phone) l.import_id || ':' || l.place AS id,
         l.name AS words, l.phone, i.made_at AS at, l.kind AS from
         FROM list_line l JOIN list_import i ON i.id = l.import_id
         WHERE l.kind <> 'products' AND (l.name = ANY($1) OR right(l.phone, 10) = $2)
         ORDER BY l.kind, l.name, l.phone, i.number DESC) f ORDER BY at DESC, id LIMIT $3`,
      [like, tail, MOST + 1],
    ),
    // Read already, or a file that was never counted. One that still waits to be read is left alone.
    ask<{ id: string; at: Date; from: string }>(
      pool,
      `SELECT n.id, n.received_at AS at, c.label AS from FROM notice n
       JOIN connection c ON c.id = n.connection_id WHERE ${ORIGINAL("$1", "$2")}
       ORDER BY n.received_at DESC LIMIT $3`,
      [sought.name ? inBytes(sought.name) : never, spread(tail), MOST + 1],
    ),
  ]);

  // One word is not enough, or "Ada" would empty the originals of every Ada.
  const whole = sought.name.trim().includes(" ") || sought.phone !== undefined;
  const exact = (name: string) => fits(sought.name, name) === "same";
  const theirs = (text: string | null) =>
    exact(text ?? "") ||
    (text ?? "").split(", ").some(exact) ||
    (text ?? "").replace(/\D/g, "").includes(tail);
  const all: Piece[][] = [
    orders.rows.map((r) => ({
      ...{ kind: "order", id: r.id, sure: exact(r.words), at: r.at, words: r.words },
      ...{ number: r.number, amount: BigInt(r.amount), currency: r.currency },
    })),
    payments.rows.map((r) => ({
      ...{ kind: "payment", id: r.id, sure: exact(r.words), at: r.at, words: r.words },
      ...{ from: r.from, amount: BigInt(r.amount), currency: r.currency },
    })),
    messages.rows.map((r) => ({
      ...{ kind: "message", id: r.id, sure: theirs(r.sender), at: r.at },
      words: [r.sender, r.words].filter(Boolean).join(": "),
    })),
    chats.rows.map((r) => ({
      ...{ kind: "chat", id: r.id, sure: theirs(r.sender), at: r.at },
      words: [r.sender, r.words].filter(Boolean).join(": "),
    })),
    lines.rows.map((r) => ({
      ...{ kind: "line", id: r.id, at: r.at, words: r.words, from: r.from },
      sure: sought.phone
        ? r.phone === sought.phone || (!r.phone && exact(r.words))
        : exact(r.words),
    })),
    originals.rows.map((r) => ({
      ...{ kind: "original", id: r.id, sure: whole, at: r.at, words: "", from: r.from },
    })),
  ];
  return {
    pieces: all.flatMap((some) => some.slice(0, MOST)),
    more: all.some((some) => some.length > MOST),
  };
}

/** An original that says the name or the number, and that nothing waits to be read from. */
const ORIGINAL = (name: string, tail: string) => `n.erased_at IS NULL
  AND (EXISTS (SELECT 1 FROM notice_read WHERE notice_id = n.id) OR (c.needs_approval
    AND NOT EXISTS (SELECT 1 FROM notice_approved WHERE notice_id = n.id)))
  AND (lower(encode(n.body, 'escape')) ~ ${name} OR encode(n.body, 'escape') ~ ${tail})`;

/** Everything that belongs to what was chosen, down to the last copy. */
async function gather(client: Pool | PoolClient, picks: Pick[], { name, phone }: Sought) {
  const of = (kind: PieceKind) => picks.flatMap((one) => (one.kind === kind ? [one.id] : []));
  const ids = async (text: string, ...values: unknown[]) =>
    (await ask<{ id: string }>(client, text, values)).rows.map(({ id }) => id);

  const orders = await ids("SELECT id FROM customer_order WHERE id = ANY($1)", of("order"));
  // What a shop said of them, also before it became an order.
  const arrivals = await ids(
    `SELECT a.id FROM order_arrival a WHERE a.message_id = ANY($2)
       OR (a.connection_id, a.record_id) IN (SELECT connection_id, record_id FROM order_from
         WHERE order_id = ANY($1))
       OR (a.connection_id, a.record_id) IN (SELECT connection_id, record_id FROM order_arrival
         WHERE message_id = ANY($2) OR message_id IN (SELECT message_id FROM order_source WHERE order_id = ANY($1)))
       -- One that never became an order is only known by the original it came in.
       OR (a.notice_id = ANY($3) AND ${SAYS_ARRIVED})`,
    orders,
    of("message"),
    of("original"),
    name ? inText(name) : never,
    digits(phone),
  );
  const messages = await ids(
    `SELECT id FROM order_message WHERE erased_at IS NULL AND (id = ANY($2)
       OR id IN (SELECT message_id FROM order_source WHERE order_id = ANY($1))
       OR id IN (SELECT message_id FROM order_arrival WHERE id = ANY($3)))`,
    orders,
    of("message"),
    arrivals,
  );
  const reports = await ids(
    `SELECT e.id FROM evidence e WHERE e.id = ANY($1) OR e.id IN (
       SELECT evidence_id FROM payment_evidence WHERE payment_id = ANY($1))`,
    of("payment"),
  );
  const { rows: lines } = await ask<{ list: string; place: number }>(
    client,
    `SELECT DISTINCT l.import_id AS list, l.place FROM list_line l
     JOIN list_line p ON p.kind = l.kind AND p.name = l.name AND p.phone IS NOT DISTINCT FROM l.phone
     WHERE p.import_id || ':' || p.place = ANY($1) AND p.kind <> 'products'`,
    [of("line")],
  );
  // Those that a chosen order or payment was read from always go, or the name would still be there.
  const originals = await ids(
    `SELECT n.id FROM notice n JOIN connection c ON c.id = n.connection_id
     WHERE n.id IN (SELECT notice_id FROM order_arrival WHERE id = ANY($3)
         UNION SELECT notice_id FROM evidence WHERE id = ANY($4)) AND n.erased_at IS NULL
       OR (n.id = ANY($5) AND ${ORIGINAL("$1", "$2")})`,
    name ? inBytes(name) : never,
    spread(digits(phone)),
    arrivals,
    reports,
    of("original"),
  );
  const chats = await ids(
    "SELECT id FROM chat_line WHERE id = ANY($1) AND words IS NOT NULL",
    of("chat"),
  );
  return { orders, arrivals, messages, reports, lines, originals, chats };
}
type Gathered = Removed & { chats: string[] };

export type Kept = {
  orders: {
    number: string;
    at: Date;
    customer: string;
    note: string | null;
    place: number;
    what: string;
    milli: bigint;
    price: bigint;
    amount: bigint;
  }[];
  payments: {
    at: Date;
    payer: string | null;
    words: string | null;
    from: string;
    amount: bigint;
  }[];
  messages: { at: Date; sender: string | null; body: string }[];
  lines: { at: Date; list: ListKind; name: string; phone: string | null; amount: bigint | null }[];
  files: { kind: FileKind | "original"; body: Buffer }[];
};
/** All of it goes through memory, several times over, and the app may use 512 MB. */
export const LARGEST_COPY = 25 * 1024 * 1024;

/** A copy of what is kept of them. "large": it must be asked for in parts. */
export async function copyOfCustomer(
  pool: Pool,
  picks: Pick[],
  sought: Sought,
): Promise<Kept | "large"> {
  const { orders, arrivals, messages, reports, lines, originals, chats } = await gather(
    pool,
    picks,
    sought,
  );
  // An original is given only when it is about nobody else.
  const alone = `n.id = ANY($1) AND n.erased_at IS NULL
    AND (n.id IN (SELECT notice_id FROM order_arrival) OR n.id IN (SELECT notice_id FROM evidence))
    AND NOT EXISTS (SELECT 1 FROM order_arrival WHERE notice_id = n.id AND id <> ALL($2))
    AND NOT EXISTS (SELECT 1 FROM evidence WHERE notice_id = n.id AND id <> ALL($3))
    AND NOT EXISTS (SELECT 1 FROM notice_read WHERE notice_id = n.id AND problems <> '[]')`;
  const { rows: size } = await ask<{ size: string }>(
    pool,
    `SELECT (SELECT coalesce(sum(octet_length(file)), 0) FROM order_message WHERE id = ANY($4))
       + (SELECT coalesce(sum(octet_length(body)), 0) FROM notice n WHERE ${alone}) AS size`,
    [originals, arrivals, reports, messages],
  );
  if (Number(size[0]?.size) > LARGEST_COPY) return "large";

  type Row<T> = { [K in keyof T]: bigint extends T[K] ? string : T[K] };
  const [ordered, paid, wrote, listed, sent, raw] = await Promise.all([
    ask<Row<Kept["orders"][number]>>(
      pool,
      `SELECT o.number, v.made_at AS at, v.customer, v.note, l.place, l.what, l.quantity_milli AS milli,
         l.price_minor AS price, l.amount_minor AS amount
       FROM customer_order o JOIN LATERAL (SELECT * FROM order_version WHERE order_id = o.id
         ORDER BY version DESC LIMIT 1) v ON true JOIN order_line l ON l.version_id = v.id
       WHERE o.id = ANY($1) ORDER BY o.number, l.place`,
      [orders],
    ),
    ask<Row<Kept["payments"][number]>>(
      pool,
      `SELECT e.occurred_at AS at, e.payer, e.words, c.label AS from, e.amount_minor AS amount
       FROM evidence e JOIN connection c ON c.id = e.connection_id
       WHERE e.id = ANY($1) ORDER BY e.occurred_at, e.id`,
      [reports],
    ),
    ask<Kept["messages"][number]>(
      pool,
      `SELECT saved_at AS at, sender, body FROM order_message WHERE id = ANY($1)
       UNION ALL SELECT sent_at, concat_ws(', ', sender, customer), words FROM chat_line WHERE id = ANY($2)
       ORDER BY at`,
      [messages, chats],
    ),
    ask<Row<Kept["lines"][number]>>(
      pool,
      `SELECT DISTINCT ON (l.kind, l.name, l.phone, l.amount_minor) i.made_at AS at, l.kind AS list,
         l.name, l.phone, l.amount_minor AS amount
       FROM unnest($1::uuid[], $2::int[]) AS t (import, place)
       JOIN list_line l ON l.import_id = t.import AND l.place = t.place
       JOIN list_import i ON i.id = l.import_id
       ORDER BY l.kind, l.name, l.phone, l.amount_minor, i.number DESC`,
      [lines.map(({ list }) => list), lines.map(({ place }) => place)],
    ),
    ask<Kept["files"][number]>(
      pool,
      `SELECT file_kind AS kind, file AS body FROM order_message
       WHERE id = ANY($1) AND file IS NOT NULL ORDER BY saved_at`,
      [messages],
    ),
    ask<Kept["files"][number]>(
      pool,
      `SELECT 'original' AS kind, n.body FROM notice n WHERE ${alone} ORDER BY n.received_at`,
      [originals, arrivals, reports],
    ),
  ]);
  return {
    orders: ordered.rows.map((r) => ({
      ...r,
      milli: BigInt(r.milli),
      price: BigInt(r.price),
      amount: BigInt(r.amount),
    })),
    payments: paid.rows.map((r) => ({ ...r, amount: BigInt(r.amount) })),
    messages: wrote.rows,
    lines: listed.rows.map((r) => ({ ...r, amount: r.amount === null ? null : BigInt(r.amount) })),
    files: [...sent.rows, ...raw.rows],
  };
}

export type Gone = Record<"orders" | "payments" | "messages" | "lines" | "originals", number> & {
  /** Where the same customer can still be: other programs that sent an order, or were given one. */
  elsewhere: string[];
};

/** Takes the customer out of all that was chosen, at once or not at all. Nothing: nobody was chosen. */
export const eraseCustomer = (pool: Pool, picks: Pick[], sought: Sought, actor: string) =>
  joining(pool, async (client): Promise<Gone | undefined> => {
    // Always in the same order, so that two of these can't wait for each other.
    for (const { id } of picks
      .filter(({ kind }) => kind === "order")
      .sort((a, b) => (a.id < b.id ? -1 : 1)))
      await holdOrder(client, id);
    const all: Gathered = await gather(client, picks, sought);
    if (!Object.values(all).some((some) => some.length)) return undefined;
    const { rows: places } = await client.query<{ label: string }>(
      `SELECT DISTINCT c.label FROM connection c WHERE c.id IN (
         SELECT connection_id FROM order_from WHERE order_id = ANY($1)
         UNION SELECT connection_id FROM order_out WHERE order_id = ANY($1) AND state <> 'left'
         UNION SELECT connection_id FROM evidence WHERE id = ANY($2)) ORDER BY label`,
      [all.orders, all.reports],
    );
    const { rows: money } = await client.query<{ n: number }>(
      `SELECT count(DISTINCT coalesce(p.payment_id, e.id))::int AS n FROM evidence e
       LEFT JOIN payment_evidence p ON p.evidence_id = e.id AND p.undone_at IS NULL WHERE e.id = ANY($1)`,
      [all.reports],
    );
    await removeCustomer(client, all, actor);
    await client.query(
      "UPDATE chat_line SET customer = NULL, sender = NULL, words = NULL WHERE id = ANY($1)",
      [all.chats],
    );
    await record(client, actor, "customer.removed");
    return {
      orders: all.orders.length,
      payments: money[0]?.n ?? 0,
      messages: all.messages.length + all.chats.length,
      lines: all.lines.length,
      originals: all.originals.length,
      elsewhere: places.map(({ label }) => label),
    };
  });

/** When the customer of an order was removed, and by whom. */
export const namelessSince = async (pool: Pool, order: string) =>
  (
    await pool.query<{ at: Date; by: string | null }>(
      `SELECT removed_at AS at, (SELECT name FROM person WHERE 'person:' || person.id = removed_by) AS by
       FROM order_nameless WHERE order_id = $1`,
      [order],
    )
  ).rows[0];
