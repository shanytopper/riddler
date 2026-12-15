import assert from "node:assert/strict";
import test from "node:test";
import type { TrailArchive } from "../src/backup/archive.ts";
import { clearBackups, keysToReplace, readBackups, rememberBackup } from "../src/backup/history.ts";
import { addPoint, newWalk, toDraft } from "../src/walk/model.ts";

function snapshot(): TrailArchive {
  const walk = addPoint(newWalk(), "station", { lat: 32.5, lng: 34.8, accuracy: 8 });
  const draft = toDraft({ ...walk, route: "loop", name: "River path" });
  return {
    format: "riddles-trails",
    version: 1,
    exportedAt: "2026-01-01T12:00:00.000Z",
    trails: [{ draft, published: null, publishedVersion: null }],
  };
}

test("refreshes an unchanged copy without losing older states and ignores late responses", () => {
  const original = snapshot();
  const refreshed = structuredClone(original);
  refreshed.exportedAt = "2026-01-01T12:01:00.000Z";
  const keys = [2, 4, 7, 9, 10, 11, 20];
  assert.deepEqual(keysToReplace(keys, original, refreshed), [20]);
  assert.equal(keysToReplace(keys, refreshed, snapshot()), null);
});

test("keeps the seven newest changes, including private notes and publish-only changes", () => {
  const original = snapshot();
  const edited = structuredClone(original);
  edited.trails[0]!.draft!.legs[0].stations[0]!.authoringNotes = "Try a counting riddle";
  const published = structuredClone(original);
  published.trails[0]!.published = published.trails[0]!.draft;
  published.trails[0]!.publishedVersion = 1;
  assert.deepEqual(keysToReplace([], undefined, original), []);
  assert.deepEqual(keysToReplace([1, 2, 3, 4, 5, 6], original, edited), []);
  const keys = [2, 4, 7, 9, 10, 11, 20];
  assert.deepEqual(keysToReplace(keys, original, edited), [2]);
  assert.deepEqual(keysToReplace(keys, original, published), [2]);
});

test("empty and invalid responses never reach storage, and missing storage is reported", async () => {
  const archive = snapshot();
  await rememberBackup({ ...archive, trails: [] });
  const invalid = snapshot();
  invalid.trails[0]!.draft = null;
  await assert.rejects(rememberBackup(invalid), (error: Error) => !/storage/i.test(error.message));
  if (!globalThis.indexedDB) {
    await assert.rejects(rememberBackup(archive), /storage/i);
    await assert.rejects(readBackups(), /storage/i);
    await assert.rejects(clearBackups(), /storage/i);
  }
});
