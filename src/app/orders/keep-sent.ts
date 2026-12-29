import { keepOrderFile } from "../../db/messages.ts";
import { database } from "../../db/pool.ts";
import { openOrderFile } from "../../importer/pictures.ts";

/** Opens a file safely, and keeps it as a message. */
export async function keepSent(
  body: Buffer,
  actor: string,
): Promise<{ id: string } | { problem: string }> {
  const opened = await openOrderFile(body);
  if ("problem" in opened) return opened;
  const id = await keepOrderFile(database(), opened, actor);
  return id ? { id } : { problem: "Too many files came today. Try again tomorrow." };
}
