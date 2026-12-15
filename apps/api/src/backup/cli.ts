import { createDatabase } from "../db/client.ts";
import { BackupError, readCredentials, restoreBackup, saveBackup } from "./recovery.ts";

async function main() {
  const [command, path, ...extra] = process.argv.slice(2);
  if (
    (command !== "save" && command !== "restore") ||
    !path ||
    (extra.length > 0 && (extra.length !== 2 || extra[0] !== "--credentials" || !extra[1]))
  )
    throw new BackupError(
      "Usage: node apps/api/src/backup/cli.ts save <directory> | restore <file> [--credentials <env-file>]",
    );
  const { url, secret } = await readCredentials(extra[1]);

  const database = await createDatabase({ url, skipSchema: command === "save" });
  try {
    if (command === "save") {
      const filename = await saveBackup(database.db, path, secret);
      console.log("Saved encrypted database backup", filename);
    } else {
      await restoreBackup(database.db, path, secret);
      console.log("Database restored.");
    }
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  // Driver errors can include the connection URL or private SQL parameters.
  console.error(
    error instanceof BackupError
      ? error.message
      : "Database operation failed. Check the connection, schema and file permissions.",
  );
  process.exitCode = 1;
});
