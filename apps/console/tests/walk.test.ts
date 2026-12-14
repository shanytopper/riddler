import assert from "node:assert/strict";
import test from "node:test";
import { validateDocument } from "@riddles/bundle-schema";
import {
  addPoint,
  checkWalk,
  labelPoints,
  lengthMetres,
  moveStation,
  newWalk,
  toDraft,
} from "../src/walk/model.ts";
import { readWalk, writeWalk } from "../src/walk/storage.ts";

const first = { lat: 32.5, lng: 34.8, accuracy: 8 };
const second = { lat: 32.501, lng: 34.8, accuracy: null };
function storage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, v: string) => {
      map.set(key, v);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  } as Storage;
}

test("the first real pin becomes station 1 with no dummy stop, riddle or GPS requirement", () => {
  const walk = addPoint(newWalk(), "station", first);
  walk.name = "טיול ליד הנחל";
  const doc = toDraft(walk);
  const report = validateDocument("content", doc);
  assert.deepEqual(report.schema, []);
  assert.deepEqual(report.errors, []);
  const leg = doc.legs[0];
  assert.equal(leg.stations.length, 1);
  assert.deepEqual(leg.stations[0].location, { lat: first.lat, lng: first.lng });
  assert.equal(leg.stations[0].id, walk.points[0]!.id);
  assert.equal(leg.stations[0].title.he, "תחנה 1");
  assert.equal(leg.stations[0].authoringNotes, undefined);
  assert.equal(leg.stations[0].challenge, null);
  assert.equal(leg.stations[0].points, 0);
  assert.deepEqual(leg.stations[0].arrival.methods, []);
  assert.equal(leg.start, undefined);
  assert.equal(leg.end, undefined);
  assert(!JSON.stringify(doc).includes("accuracy"));
  assert.deepEqual(doc, toDraft(structuredClone(walk)));
});

test("private notes stay with their pins when reordering and never become public text", () => {
  let walk = addPoint(newWalk(), "station", first);
  walk.name = "River path";
  walk.points[0]!.notes = "  Count benches  ";
  walk = addPoint(walk, "end", first);
  walk = addPoint(walk, "start", first);
  walk = addPoint(walk, "station", second);
  walk.points[0]!.notes = "Start next to the sign";
  walk.points[2]!.notes = "שלט כחול";
  walk.points[3]!.notes = "Gate shuts early";
  assert.deepEqual(
    labelPoints(walk.points).map((p) => p.label),
    ["S", "1", "2", "F"],
  );
  assert.throws(() => addPoint(walk, "end", first));
  assert.equal(moveStation(walk, walk.points[1]!.id, -1), walk);
  walk = moveStation(walk, walk.points[1]!.id, 1);
  assert.equal(moveStation(walk, walk.points[2]!.id, 1), walk);
  assert.equal(lengthMetres(walk.points), 222);
  const doc = toDraft(walk);
  const leg = doc.legs[0];
  assert.equal(leg.start?.authoringNotes, "Start next to the sign");
  assert.equal(leg.start?.note, undefined);
  assert.equal(leg.end?.authoringNotes, "Gate shuts early");
  assert.equal(leg.end?.note, undefined);
  assert.equal(leg.stations[0].authoringNotes, "שלט כחול");
  assert.equal(leg.stations[1]!.authoringNotes, "Count benches");
  assert.equal(leg.stations[1]!.intro, undefined);
  assert.equal(leg.stations[1]!.location!.lat, first.lat);
  assert.equal(leg.stations[1]!.title.en, "Station 2");
  assert.deepEqual(validateDocument("content", doc).schema, []);
});

test("an unfinished field walk is recoverable even before it can be sent", () => {
  const store = storage();
  let walk = addPoint(newWalk(), "start", first);
  assert.throws(() => toDraft(walk), /station/);
  writeWalk(null, walk, store);
  const previous = readWalk(store);
  assert.deepEqual(previous, walk);
  walk = addPoint(walk, "station", second);
  assert.match(checkWalk(walk)!, /name/);
  walk.name = "Demo";
  walk.points[1]!.notes = "x".repeat(501);
  assert.throws(() => toDraft(walk), /500/);
  walk.points[1]!.notes = "Test";
  writeWalk(previous, walk, store);
  assert.throws(() => writeWalk(previous, null, store), /another tab/);
  assert.throws(() => writeWalk(previous, previous, store), /another tab/);
  assert.deepEqual(readWalk(store), walk);
  writeWalk(walk, null, store);
  assert.equal(readWalk(store), null);
  assert.throws(() => addPoint(walk, "station", { ...first, lng: NaN }), /coordinates/);
});
