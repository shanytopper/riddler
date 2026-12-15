import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getTableName, sql } from "drizzle-orm";
import { createDatabase, type Db } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { ingestEvents } from "../ingest.ts";
import { newStorage, playThrough, seedSpringTrail, testContext } from "../test-support.ts";
import { readCredentials, restoreBackup, saveBackup } from "./recovery.ts";

test("a scheduled backup reads both settings from its configured file or fails closed", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "riddles-credentials-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "private test.env");
  const inherited = { DATABASE_URL: "other", RIDDLES_BACKUP_PASSPHRASE: "unrelated test value" };
  const secret = "only a # test setting";
  await writeFile(path, `DATABASE_URL=source\nRIDDLES_BACKUP_PASSPHRASE="${secret}"\n`);
  assert.deepEqual(await readCredentials(path, inherited), { url: "source", secret });
  await writeFile(path, "DATABASE_URL=source\n");
  await assert.rejects(readCredentials(path, inherited), /RIDDLES_BACKUP_PASSPHRASE/);
  await assert.rejects(readCredentials(join(directory, "missing"), inherited), /ENOENT/);
});

async function readRows(db: Db) {
  const result: Record<string, string[]> = {};
  for (const table of Object.values(schema)) {
    const { rows } = await db.execute<{ data: string }>(
      sql`SELECT row_to_json(t)::text AS data FROM ${table} t ORDER BY 1`,
    );
    result[getTableName(table)] = rows.map((row) => row.data);
  }
  return result;
}

test("encrypted database recovery preserves every table and refuses a partial or unsafe restore", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "riddles-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const secret = "a test-only example passphrase";
  const prior = Array.from(
    { length: 14 },
    (_, i) => `riddles-v1-2000-01-01T00-00-00.${String(i).padStart(3, "0")}Z-1234567890abcdef.rdb`,
  );
  for (const name of [...prior, "unrelated.rdb"]) await writeFile(join(directory, name), "older");

  const source = await createDatabase({ url: "" });
  let path: string;
  let original: Record<string, string[]>;
  try {
    await assert.rejects(saveBackup(source.db, directory, secret), /without trails/);
    assert.equal((await readdir(directory)).length, 15);
    const storage = newStorage(source);
    const { content } = await seedSpringTrail(source, storage);
    await storage.put("cache/map.pmtiles", new Uint8Array([0, 1, 128, 255, 10, 13, 0]));
    await source.db.insert(schema.trackDrafts).values({
      trackId: content.trackId,
      content: { ...content, name: { he: "טיול", en: "new draft" } },
    });
    await ingestEvents(source.db, {
      sessionId: "backup-session",
      deviceId: "sensitive-device-id",
      events: playThrough(content, testContext(), { optIn: true }),
    });
    await source.db.execute(sql`UPDATE tenants SET created_at = '2025-03-01 10:15:00.123456+00'`);
    original = await readRows(source.db);
    for (const rows of Object.values(original)) assert.ok(rows.length > 0);
    path = await saveBackup(source.db, directory, secret);
    assert.deepEqual(await readRows(source.db), original);
  } finally {
    await source.close();
  }
  const names = await readdir(directory);
  assert.equal(names.length, 15);
  assert.ok(names.includes("unrelated.rdb"));
  assert.ok(!names.includes(prior[0]!));
  const encrypted = await readFile(path);
  assert.ok(!encrypted.includes("sensitive-device-id"));
  assert.ok(!encrypted.includes(secret));

  const destination = await createDatabase({ url: "" });
  t.after(() => destination.close());
  const db = destination.db;
  const empty = await readRows(db);
  await assert.rejects(restoreBackup(db, path, "incorrect-passphrase"), /passphrase/);
  const damaged = join(directory, "bad.rdb");
  await writeFile(damaged, encrypted.subarray(0, -3));
  await assert.rejects(restoreBackup(db, damaged, secret), /Incomplete/);
  encrypted[encrypted.length - 1] = encrypted[encrypted.length - 1]! ^ 1;
  await writeFile(damaged, encrypted);
  await assert.rejects(restoreBackup(db, damaged, secret), /damaged/);
  assert.deepEqual(await readRows(db), empty);
  await restoreBackup(db, path, secret);
  assert.deepEqual(await readRows(db), original);
  await assert.rejects(restoreBackup(db, path, secret), /empty database/);
  assert.deepEqual(await readRows(db), original);
});
