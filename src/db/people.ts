import type { Pool, PoolClient } from "pg";

export type Role = "owner" | "staff";
export type PersonRow = {
  id: string;
  name: string;
  email: string;
  role: Role;
  disabled_at: Date | null;
  /** A code from their phone is asked for after the password. */
  second_step: boolean;
};
export type NewPerson = { name: string; email: string; passwordHash: string };

const PEOPLE_LOCK = 7_265_617; // any fixed number: changes to who may sign in happen one at a time

export async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  let failed: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    failed = error as Error;
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release(failed); // a client that failed is thrown away, so nothing half-done is reused
  }
}

/** Whoever an actor in `column` is: a person by name, or a connection by what the owner calls it. */
export const WHO = (column: string) =>
  `coalesce((SELECT name FROM person WHERE 'person:' || person.id = ${column}),
    (SELECT label FROM connection WHERE 'connection:' || connection.id = ${column}))`;

export const record = (
  client: Pool | PoolClient,
  actor: string,
  action: string,
  subject?: string,
) =>
  client.query("INSERT INTO event (actor, action, subject_id) VALUES ($1, $2, $3)", [
    actor,
    action,
    subject ?? null,
  ]);

const changePeople = <T>(pool: Pool, work: (client: PoolClient) => Promise<T>) =>
  inTransaction(pool, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [PEOPLE_LOCK]);
    return work(client);
  });

async function insert(client: PoolClient, given: NewPerson, role: Role): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    "INSERT INTO person (name, email, role) VALUES ($1, $2, $3) RETURNING id",
    [given.name, given.email, role],
  );
  const id = rows[0]?.id as string;
  await client.query(
    `INSERT INTO sign_in (person_id, provider_id, account_id, password)
     VALUES ($1, 'credential', $2, $3)`,
    [id, id, given.passwordHash],
  );
  return id;
}

export const hasPeople = async (pool: Pool) =>
  ((await pool.query("SELECT 1 FROM person LIMIT 1")).rowCount ?? 0) > 0;

/** Marks a copy that holds a made-up shop. The history can't be rewritten, so this can't be taken off. */
const DEMO = "00000000-0000-7000-8000-00000000de30";
export const isDemo = async (pool: Pool): Promise<boolean> =>
  ((
    await pool.query("SELECT 1 FROM event WHERE subject_id = $1 AND action = 'demo.started'", [
      DEMO,
    ])
  ).rowCount ?? 0) > 0;

/**
 * Returns nothing when the copy already has someone. Two people trying at once: one wins. A demo needs
 * a copy where nothing has ever happened, and is marked before anything is put in it.
 */
export const createFirstOwner = (pool: Pool, given: NewPerson, demo = false) =>
  changePeople(pool, async (client) => {
    if ((await client.query("SELECT 1 FROM person LIMIT 1")).rowCount) return undefined;
    if (demo) {
      const { rows } = await client.query<{ used: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM event) OR EXISTS (SELECT 1 FROM connection)
           OR EXISTS (SELECT 1 FROM customer_order) OR EXISTS (SELECT 1 FROM order_message) AS used`,
      );
      if (rows[0]?.used) return undefined;
      await record(client, "server", "demo.started", DEMO);
    }
    const id = await insert(client, given, "owner");
    await record(client, `person:${id}`, "copy.claimed", id);
    return id;
  });

export const listPeople = async (pool: Pool) =>
  (
    await pool.query<PersonRow>(
      "SELECT id, name, email, role, disabled_at, second_step FROM person ORDER BY disabled_at IS NOT NULL, name",
    )
  ).rows;

export const personByEmail = async (pool: Pool, email: string) =>
  (
    await pool.query<PersonRow>(
      "SELECT id, name, email, role, disabled_at, second_step FROM person WHERE email = $1",
      [email],
    )
  ).rows[0];

export const isActive = async (pool: Pool, id: string) =>
  ((await pool.query("SELECT 1 FROM person WHERE id = $1 AND disabled_at IS NULL", [id]))
    .rowCount ?? 0) === 1;

export type InviteFor = { role: Role } | { person: string };

export const addInvite = (
  pool: Pool,
  given: InviteFor,
  codeHash: Buffer,
  hours: number,
  actor: string,
) =>
  inTransaction(pool, async (client) => {
    const [role, person] = "role" in given ? [given.role, null] : [null, given.person];
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO invite (role, person_id, code_hash, made_by, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5)) RETURNING id`,
      [role, person, codeHash, actor, hours],
    );
    await record(client, actor, person ? "person.password_link" : "person.invited", rows[0]?.id);
  });

const LIVE = `FROM invite i LEFT JOIN person p ON p.id = i.person_id
  WHERE i.code_hash = $1 AND i.used_at IS NULL AND i.expires_at > now() AND p.disabled_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM person m WHERE i.made_by = 'person:' || m.id AND m.disabled_at IS NOT NULL)`;

export type Invite = {
  id: string;
  role: Role | null;
  person_id: string | null;
  email: string | null;
};

export const findInvite = async (pool: Pool, codeHash: Buffer) =>
  (await pool.query<Invite>(`SELECT i.id, i.role, i.person_id, p.email ${LIVE}`, [codeHash]))
    .rows[0];

/** Uses up the link. Returns nothing when it is unknown, used, too old, or its person or maker was turned off. */
export const takeInvite = (
  pool: Pool,
  codeHash: Buffer,
  given: Partial<NewPerson> & { passwordHash: string },
) =>
  changePeople(pool, async (client) => {
    const { rows } = await client.query<Invite>(
      `SELECT i.id, i.role, i.person_id, p.email ${LIVE} FOR UPDATE OF i`,
      [codeHash],
    );
    const [invite] = rows;
    if (!invite) return undefined;
    let id = invite.person_id;
    if (id) {
      await client.query(
        "UPDATE sign_in SET password = $2, updated_at = now() WHERE person_id = $1 AND provider_id = 'credential'",
        [id, given.passwordHash],
      );
      await client.query("DELETE FROM session WHERE person_id = $1", [id]);
      // An older link for the same person must not undo this new password.
      await client.query(
        "UPDATE invite SET used_at = now() WHERE person_id = $1 AND used_at IS NULL AND id <> $2",
        [id, invite.id],
      );
    } else {
      if (!given.name || !given.email || !invite.role) return undefined;
      id = await insert(
        client,
        { name: given.name, email: given.email, passwordHash: given.passwordHash },
        invite.role,
      );
    }
    await client.query("UPDATE invite SET used_at = now() WHERE id = $1", [invite.id]);
    await record(
      client,
      `person:${id}`,
      invite.person_id ? "person.password_set" : "person.joined",
      id,
    );
    return id;
  });

/** Turning someone off signs them out everywhere, and ends the links they made. The last owner can't be turned off. */
export const disablePerson = (pool: Pool, id: string, actor: string) =>
  changePeople(pool, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE person SET disabled_at = now(), updated_at = now()
       WHERE id = $1 AND disabled_at IS NULL AND (role <> 'owner' OR EXISTS (
         SELECT 1 FROM person o WHERE o.role = 'owner' AND o.disabled_at IS NULL AND o.id <> $1))`,
      [id],
    );
    if (!rowCount) return false;
    await client.query("DELETE FROM session WHERE person_id = $1", [id]);
    await client.query(
      "UPDATE invite SET used_at = now() WHERE made_by = 'person:' || $1::uuid AND used_at IS NULL",
      [id],
    );
    await client.query(
      "UPDATE alert_way SET sealed = NULL, ended_at = now() WHERE person_id = $1 AND ended_at IS NULL",
      [id],
    );
    await record(client, actor, "person.turned_off", id);
    return true;
  });

export const enablePerson = (pool: Pool, id: string, actor: string) =>
  changePeople(pool, async (client) => {
    const { rowCount } = await client.query(
      "UPDATE person SET disabled_at = NULL, updated_at = now() WHERE id = $1 AND disabled_at IS NOT NULL",
      [id],
    );
    if (rowCount) await record(client, actor, "person.turned_on", id);
    return Boolean(rowCount);
  });

export const endSessions = (pool: Pool, id: string, actor: string) =>
  inTransaction(pool, async (client) => {
    await client.query("DELETE FROM session WHERE person_id = $1", [id]);
    await record(client, actor, "person.signed_out", id);
  });

/** False when this code was used before. A code from a phone stays right for a minute and a half. */
export const spendCode = async (pool: Pool, person: string, codeHash: Buffer) => {
  await pool.query("DELETE FROM second_step_used WHERE used_at < now() - interval '10 minutes'");
  const { rowCount } = await pool.query(
    "INSERT INTO second_step_used (person_id, code_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    [person, codeHash],
  );
  return Boolean(rowCount);
};

/** Whoever knew only the password before is asked for both now. `token` is the session that stays. */
export const secondStepIsOn = (pool: Pool, id: string, token: string) =>
  inTransaction(pool, async (client) => {
    await client.query("DELETE FROM session WHERE person_id = $1 AND token <> $2", [id, token]);
    await record(client, `person:${id}`, "person.second_step_on", id);
  });

/** For a lost phone. It may be signed in, so it is signed out as well. False: it was not on. */
export const dropSecondStep = (pool: Pool, id: string, actor: string) =>
  changePeople(pool, async (client) => {
    const { rowCount } = await client.query(
      "UPDATE person SET second_step = false, updated_at = now() WHERE id = $1 AND second_step",
      [id],
    );
    if (!rowCount) return false;
    await client.query("DELETE FROM second_step WHERE person_id = $1", [id]);
    await client.query("DELETE FROM session WHERE person_id = $1", [id]);
    await record(client, actor, "person.second_step_off", id);
    return true;
  });
