import assert from "node:assert/strict";
import test from "node:test";
import { exportWalk, parseWalkFile, restoreWalk } from "../src/backup/walkFile.ts";
import { addPoint, newWalk, walkRoute, type FieldWalk } from "../src/walk/model.ts";
import { readWalk } from "../src/walk/storage.ts";

const fix = { lat: 31.123456, lng: 34.123456, accuracy: 8.25 };

function unfinished(): FieldWalk {
  const walk = addPoint(addPoint(newWalk(), "station", fix), "end", {
    ...fix,
    lng: 34.15,
    accuracy: null,
  });
  walk.points[1]!.notes = "  התחנה הבאה  ";
  return { ...walk, route: "loop" };
}

test("walk files keep unfinished routes, held pins, accuracy and private notes", () => {
  for (const walk of [newWalk(), addPoint(newWalk(), "start", fix), unfinished()]) {
    const raw = exportWalk({ ...walk, unexpected: "extra" } as FieldWalk);
    assert(!raw.includes("unexpected"));
    const parsed = parseWalkFile(JSON.parse(raw));
    assert.deepEqual(parsed, walk);
    assert.deepEqual(walkRoute(parsed).heldFinish, walkRoute(walk).heldFinish);
  }
});

test("reject unrelated, invalid or ambiguous walk files before replacing any data", () => {
  const file = JSON.parse(exportWalk(unfinished()));
  const [pin, end] = file.walk.points;
  for (const input of [
    null,
    {},
    { ...file, version: 2 },
    { ...file, format: "riddles-trails" },
    ...[
      { id: "untrusted" },
      { legId: pin.id },
      { route: false },
      { name: {} },
      { points: [pin, pin] },
      { points: [end, pin] },
      { points: [pin, { ...end, kind: "start" }] },
      { points: [{ ...pin, lng: 181 }] },
      { points: [{ ...pin, accuracy: -2 }] },
      { points: [{ ...pin, notes: "x".repeat(501) }] },
    ].map((patch) => ({ ...file, walk: { ...file.walk, ...patch } })),
  ])
    assert.throws(() => parseWalkFile(input));
});

test("restoring creates independent IDs and refuses to replace an existing local walk", () => {
  let value: string | null = null;
  const store = {
    getItem: (_key: string) => value,
    setItem: (_key: string, text: string) => {
      value = text;
    },
    removeItem: (_key: string) => {
      value = null;
    },
  } as Storage;
  const walk = unfinished();
  const original = structuredClone(walk);
  restoreWalk(walk, store);
  const restored = readWalk(store)!;
  assert.deepEqual(walk, original);
  assert.notEqual(restored.id, walk.id);
  assert.notEqual(restored.legId, walk.legId);
  restored.points.forEach((point, index) => {
    assert.notEqual(point.id, walk.points[index]!.id);
    assert.deepEqual(point, { ...walk.points[index], id: point.id });
  });
  assert.throws(() => restoreWalk(newWalk(), store), /another tab/);
  assert.deepEqual(readWalk(store), restored);
  value = "unreadable data";
  assert.throws(() => restoreWalk(walk, store));
  assert.equal(value, "unreadable data");
});
