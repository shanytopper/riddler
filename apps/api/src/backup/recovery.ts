import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, unlink, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { getTableName, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";

// Restore in foreign-key order. Change the file version if the schema changes incompatibly.
const tables = [
  schema.tenants,
  schema.tracks,
  schema.trackVersions,
  schema.trackDrafts,
  schema.bundles,
  schema.bundleObjects,
  schema.sessions,
  schema.sessionEvents,
  schema.leaderboardEntries,
];
const magic = Buffer.from("RIDDLES1");
const maxFrame = 128 * 1024 * 1024;
const filenamePattern = /^riddles-v1-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[a-f0-9]{16}\.rdb$/;

export class BackupError extends Error {}

/** A scheduled job must never mix a private configuration with inherited credentials. */
export async function readCredentials(file?: string, environment = process.env) {
  const values = file === undefined ? environment : parseEnv(await readFile(file, "utf8"));
  const url = values.DATABASE_URL;
  const secret = values.RIDDLES_BACKUP_PASSPHRASE;
  if (!url?.trim() || !secret || secret.trim().length < 16)
    throw new BackupError(
      "Set DATABASE_URL and RIDDLES_BACKUP_PASSPHRASE (at least 16 characters).",
    );
  return { url, secret };
}

function deriveKey(passphrase: string, salt: Buffer) {
  if (passphrase.trim().length < 16)
    throw new BackupError("Set RIDDLES_BACKUP_PASSPHRASE to a secret of at least 16 characters.");
  return scryptSync(passphrase, salt, 32, { N: 65536, maxmem: 128 * 1024 * 1024 });
}

// Each file has a fresh 128-bit salt and hence its own key. Sequential nonces bind the order
// of all batches, including the empty batch that marks the end of each table.
function nonce(sequence: number) {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32BE(sequence, 8);
  return bytes;
}

function encryptBatch(data: string, key: Buffer, sequence: number, name: string) {
  if (Buffer.byteLength(data) > maxFrame) throw new BackupError("Database batch exceeds 128 MiB.");
  const cipher = createCipheriv("aes-256-gcm", key, nonce(sequence));
  cipher.setAAD(Buffer.from(name));
  const body = cipher.update(gzipSync(data, { level: 1 }));
  cipher.final();
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, cipher.getAuthTag(), body]);
}

async function readExactly(file: FileHandle, size: number) {
  const result = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await file.read(result, offset, size - offset);
    if (bytesRead === 0) throw new BackupError("Incomplete database backup.");
    offset += bytesRead;
  }
  return result;
}

async function decryptBatch(file: FileHandle, key: Buffer, sequence: number, name: string) {
  const header = await readExactly(file, 20);
  const size = header.readUInt32BE();
  if (size > maxFrame + 1024 * 1024) throw new BackupError("Invalid database backup size.");
  const decipher = createDecipheriv("aes-256-gcm", key, nonce(sequence));
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(header.subarray(4));
  const bytes = decipher.update(await readExactly(file, size));
  try {
    decipher.final();
  } catch {
    throw new BackupError("Wrong passphrase or damaged database backup.");
  }
  return gunzipSync(bytes, { maxOutputLength: maxFrame }).toString("utf8");
}

/** A consistent read of the application data. Keep only a batch in memory, one bundle at a time. */
export async function saveBackup(db: Db, directory: string, passphrase: string): Promise<string> {
  const salt = randomBytes(16);
  const key = deriveKey(passphrase, salt);
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const filename = `riddles-v1-${stamp}-${randomBytes(8).toString("hex")}.rdb`;
  const path = join(directory, filename);
  const temp = `${path}.partial`;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = await open(temp, "wx", 0o600);
  try {
    await file.writeFile(Buffer.concat([magic, salt]));
    let sequence = 0;
    await db.transaction(
      async (tx) => {
        const tracks = await tx.execute(sql`SELECT 1 FROM ${schema.tracks} LIMIT 1`);
        if (!tracks.rows.length)
          throw new BackupError("Refusing to back up a database without trails.");
        for (const table of tables) {
          // PostgreSQL handles both directions of JSON conversion. Avoid passing timestamps,
          // binary data or nested JSON numbers through JavaScript object conversions.
          await tx.execute(sql`DECLARE backup_rows NO SCROLL CURSOR FOR
          SELECT row_to_json(t)::text AS data FROM ${table} t`);
          const count = table === schema.bundleObjects ? sql`1` : sql`100`;
          while (true) {
            const { rows } = await tx.execute<{ data: string }>(
              sql`FETCH ${count} FROM backup_rows`,
            );
            const batch = `[${rows.map((row) => row.data).join(",")}]`;
            await file.writeFile(encryptBatch(batch, key, sequence++, getTableName(table)));
            if (!rows.length) break;
          }
          await tx.execute(sql`CLOSE backup_rows`);
        }
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    await file.sync();
    await file.close();
    await rename(temp, path);
  } catch (error) {
    await file.close();
    await unlink(temp);
    throw error;
  }

  // Rotate only this tool's completed snapshots in the dedicated directory. Keep the new file
  // even after a system clock change. A failed or empty read never reaches this step.
  const previous = (await readdir(directory, { withFileTypes: true }))
    .filter(
      (entry) => entry.isFile() && entry.name !== filename && filenamePattern.test(entry.name),
    )
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const old of previous.slice(13)) await unlink(join(directory, old));
  return path;
}

/** A restore cannot merge with existing data. Any failure, even in the last batch, rolls back. */
export async function restoreBackup(db: Db, path: string, passphrase: string): Promise<void> {
  const file = await open(path, "r");
  try {
    if (!(await readExactly(file, magic.length)).equals(magic))
      throw new BackupError("Unrecognized database backup format.");
    const key = deriveKey(passphrase, await readExactly(file, 16));
    let sequence = 0;
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`LOCK TABLE ${sql.join(tables, sql`, `)} IN SHARE ROW EXCLUSIVE MODE NOWAIT`,
      );
      const occupied = tables.map((table) => sql`EXISTS (SELECT 1 FROM ${table})`);
      if ((await tx.execute(sql`SELECT 1 WHERE ${sql.join(occupied, sql` OR `)}`)).rows.length)
        throw new BackupError("Restore requires an empty database.");
      for (const table of tables) {
        while (true) {
          const data = await decryptBatch(file, key, sequence++, getTableName(table));
          if (data === "[]") break;
          await tx.execute(sql`INSERT INTO ${table}
            SELECT * FROM json_populate_recordset(NULL::${table}, ${data}::json)`);
        }
      }
      if ((await file.read(Buffer.alloc(1))).bytesRead)
        throw new BackupError("Unexpected trailing data in database backup.");
    });
  } finally {
    await file.close();
  }
}
