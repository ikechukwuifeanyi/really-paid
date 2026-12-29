import { setting } from "../config.ts";
import { migrate, NewerDatabase } from "./migrate.ts";

try {
  const applied = await migrate(setting("DATABASE_OWNER_URL"), setting("DATABASE_URL"));
  console.log(applied.length ? `applied ${applied.join(", ")}` : "already up to date");
} catch (error) {
  if (error instanceof NewerDatabase) {
    console.log("the database is from a newer version, which this one can use. Nothing changed");
  } else {
    // The driver's own message can hold an address or a login, so print only messages we wrote.
    const code = (error as { code?: string }).code;
    console.error(
      code ? `migration failed: ${code}` : `migration failed: ${(error as Error).message}`,
    );
    process.exitCode = 1;
  }
}
