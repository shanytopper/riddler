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
  walkRoute,
  type FieldWalk,
  type RouteType,
} from "../src/walk/model.ts";
import { readWalk, writeWalk } from "../src/walk/storage.ts";

const first = { lat: 32.5, lng: 34.8, accuracy: 8 };
const second = { lat: 32.501, lng: 34.8, accuracy: null };

function namedWalk(route: RouteType): FieldWalk {
  return { ...newWalk(), route, name: "Canal path" };
}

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

test("resuming a legacy walk leaves the stored JSON untouched until the operator chooses a route", () => {
  const store = storage();
  const key = "riddles.operator.walk.v1";
  const legacy = addPoint(newWalk(), "station", first);
  legacy.points[0]!.notes = "Look for the sundial";
  const raw = JSON.stringify(legacy);
  store.setItem(key, raw);
  const resumed = readWalk(store)!;
  assert.equal(resumed.route, undefined);
  assert.equal(JSON.stringify(resumed), raw);
  assert.equal(store.getItem(key), raw);
  writeWalk(resumed, { ...resumed, route: "loop" }, store);
  assert.deepEqual(readWalk(store), { ...legacy, route: "loop" });
  store.setItem(key, JSON.stringify({ ...legacy, route: "unknown" }));
  assert.throws(() => readWalk(store), /Unreadable/);
});

test("a loop returns to the first station, including after reordering, without copying its note", () => {
  let walk = addPoint(namedWalk("loop"), "station", first);
  walk.points[0]!.notes = "First clue";
  walk = addPoint(walk, "station", second);
  walk.points[1]!.notes = "Second clue";
  const { pins, path } = walkRoute(walk);
  assert.equal(pins.length, 2);
  assert.deepEqual(path, [pins[0], pins[1], pins[0]]);
  assert.equal(lengthMetres(path), 222);
  const doc = toDraft(walk);
  assert.deepEqual(validateDocument("content", doc).schema, []);
  assert.equal(doc.estimate.distanceMeters, 222);
  const leg = doc.legs[0];
  assert.equal(leg.stations.length, 2);
  assert.deepEqual(leg.start, { location: leg.stations[0].location });
  assert.deepEqual(leg.end, leg.start);
  assert.equal(leg.stations[0].authoringNotes, "First clue");
  const reordered = moveStation(walk, pins[1]!.id, -1);
  const revised = toDraft(reordered).legs[0];
  assert.deepEqual(revised.start, { location: { lat: second.lat, lng: second.lng } });
  assert.deepEqual(revised.end, revised.start);
  assert.equal(revised.stations[0].authoringNotes, "Second clue");
  assert.equal(walkRoute(reordered).path.at(-1)?.id, pins[1]!.id);
});

test("a separate loop start anchors both waypoints and keeps its own note", () => {
  let walk = addPoint(namedWalk("loop"), "start", first);
  walk.points[0]!.notes = "Meet at the gate";
  walk = addPoint(walk, "station", second);
  assert.throws(() => addPoint(walk, "end", second), /loop/);
  const doc = toDraft(walk);
  const leg = doc.legs[0];
  assert.equal(leg.stations.length, 1);
  assert.equal(leg.start?.authoringNotes, "Meet at the gate");
  assert.deepEqual(leg.start?.location, { lat: first.lat, lng: first.lng });
  assert.deepEqual(leg.end, { location: leg.start!.location });
  assert.equal(doc.estimate.distanceMeters, 222);
  assert.deepEqual(doc, toDraft(structuredClone(walk)));
});

test("point-to-point needs distinct endpoints and can use the first and last stations", () => {
  const walk = addPoint(namedWalk("point-to-point"), "station", first);
  assert.equal(walkRoute(walk).needsFinish, true);
  assert.throws(() => toDraft(walk), /finish/);
  const nearby = addPoint(walk, "end", { ...first, lat: first.lat + 0.000005 });
  assert.equal(walkRoute(nearby).needsFinish, true);
  const open = addPoint(walk, "station", second);
  const { pins, path, needsFinish } = walkRoute(open);
  assert.equal(needsFinish, false);
  assert.deepEqual(path, pins);
  const doc = toDraft(open);
  assert.equal(doc.estimate.distanceMeters, 111);
  assert.equal(doc.legs[0].start, undefined);
  assert.equal(doc.legs[0].end, undefined);
});

test("a separate finish and its note survive switching to a loop, reloading and switching back", () => {
  const store = storage();
  const open = addPoint(addPoint(namedWalk("point-to-point"), "station", first), "end", second);
  open.points[1]!.notes = "Old mill";
  const original = toDraft(open);
  writeWalk(null, { ...open, route: "loop" }, store);
  const loop = readWalk(store)!;
  const { pins, path, heldFinish } = walkRoute(loop);
  assert.equal(pins.length, 1);
  assert.deepEqual(path, pins);
  assert.deepEqual(heldFinish, open.points[1]);
  assert.throws(() => toDraft(loop), /previous finish/);
  writeWalk(loop, { ...loop, route: "point-to-point" }, store);
  assert.deepEqual(toDraft(readWalk(store)!), original);
  assert.equal(original.legs[0].end?.authoringNotes, "Old mill");
});

test("an existing finish at the loop start retains its own note without a second marker", () => {
  const walk = addPoint(addPoint(namedWalk("point-to-point"), "station", first), "end", first);
  walk.points[1]!.notes = "Collect the key";
  const loop = { ...walk, route: "loop" as const };
  assert.equal(walkRoute(loop).heldFinish, undefined);
  assert.equal(walkRoute(loop).pins.length, 1);
  const leg = toDraft(loop).legs[0];
  assert.equal(leg.end?.authoringNotes, "Collect the key");
  assert.equal(leg.start?.authoringNotes, undefined);
  assert.equal(leg.stations[0].authoringNotes, undefined);
});
