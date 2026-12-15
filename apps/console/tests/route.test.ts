import assert from "node:assert/strict";
import test from "node:test";
import { blankChallenge } from "../src/model.ts";
import { routeOverview } from "../src/overview/route.ts";
import { addPoint, newWalk, toDraft, type FieldWalk, type RouteType } from "../src/walk/model.ts";

const fix = (n: number) => ({ lat: 32 + n / 1000, lng: 34, accuracy: 7 });

function walk(route: RouteType = "point-to-point"): FieldWalk {
  const start = { ...newWalk(), route, name: "Garden" };
  return addPoint(addPoint(start, "station", fix(1)), "station", fix(2));
}

test("implicit endpoints have rows but no extra markers or copied notes", () => {
  const field = walk();
  field.points[0]!.notes = "Count the gates";
  const content = toDraft(field);
  content.estimate.distanceMeters = 900;
  const original = structuredClone(content);
  const { stops, pins, path, loop, distanceMeters } = routeOverview(content);
  assert.deepEqual(
    stops.map((s) => [s.id, s.index, s.caption, s.note]),
    [
      ["start", null, "First station", ""],
      [field.points[0]!.id, 0, "Information", "Count the gates"],
      [field.points[1]!.id, 1, "Information", ""],
      ["end", null, "Last station", ""],
    ],
  );
  assert.ok(stops.every((s) => s.hasLocation));
  assert.deepEqual(
    pins.map((p) => p.label),
    ["1", "2"],
  );
  assert.ok(pins.every((p) => p.accuracy === null));
  assert.deepEqual(path, pins);
  assert.equal(loop, false);
  assert.equal(distanceMeters, 111);
  assert.deepEqual(content, original);
});

test("a loop at the first station has one marker there and a return segment", () => {
  const content = toDraft(walk("loop"));
  const route = routeOverview(content);
  assert.equal(route.loop, true);
  assert.deepEqual(
    route.pins.map((p) => p.label),
    ["1", "2"],
  );
  assert.deepEqual(
    route.path.map((p) => p.label),
    ["1", "2", "1"],
  );
  assert.equal(route.stops.at(-1)?.caption, "Same as start");
  assert.equal(route.distanceMeters, 222);
});

test("a separate meeting point shares a marker with a finish less than one metre away", () => {
  const field = addPoint(walk("loop"), "start", fix(0));
  field.points[0]!.notes = "Meet by the tree";
  const content = toDraft(field);
  content.legs[0].end!.location!.lat += 0.000005;
  const { pins, path, stops, loop } = routeOverview(content);
  assert.equal(loop, true);
  assert.deepEqual(
    pins.map((p) => p.label),
    ["S", "1", "2"],
  );
  assert.deepEqual(
    path.map((p) => p.label),
    ["S", "1", "2", "S"],
  );
  assert.equal(stops[0]?.note, "Meet by the tree");
  assert.equal(stops.at(-1)?.note, "");
});

test("each leg gets its own locations, localized names, riddles and points", () => {
  const content = toDraft(walk());
  const leg = toDraft(addPoint(addPoint(walk(), "start", fix(0)), "end", fix(3))).legs[0];
  content.legs.push(leg);
  leg.end!.note = { en: "Public directions" };
  Object.assign(leg.stations[0], {
    title: { en: "Gate", he: "שער" },
    challenge: blankChallenge("text"),
    points: 10,
  });
  Object.assign(leg.stations[1]!, {
    title: { en: "  ", he: "עץ" },
    challenge: blankChallenge("choice"),
    points: 15,
  });
  const route = routeOverview(content, 1);
  assert.deepEqual(
    route.pins.map((p) => p.label),
    ["S", "1", "2", "F"],
  );
  assert.deepEqual(
    route.stops.map((s) => [s.title, s.caption, s.riddle]),
    [
      ["Start", "Separate start", false],
      ["Gate", "Text riddle", true],
      ["עץ", "Single choice", true],
      ["Finish", "Separate finish", false],
    ],
  );
  assert.equal(route.stops.at(-1)?.note, "");
  assert.equal(route.stationCount, 2);
  assert.equal(route.riddleCount, 2);
  assert.equal(route.points, 25);
  assert.equal(route.distanceMeters, 334);
  assert.equal(routeOverview(content).points, 0);
});

test("free order retains pins without suggesting a path or distance", () => {
  const content = toDraft(walk("loop"));
  content.rules.order = "free";
  const route = routeOverview(content);
  assert.equal(route.pins.length, 2);
  assert.deepEqual(route.path, []);
  assert.equal(route.distanceMeters, null);
});

test("a missing or invalid stop never creates a shortcut between valid pins", () => {
  const content = toDraft(addPoint(walk(), "station", fix(3)));
  const middle = content.legs[0].stations[1]!;
  for (const location of [undefined, { lat: NaN, lng: 34 }, { lat: 32, lng: 181 }]) {
    middle.location = location;
    const route = routeOverview(content);
    assert.deepEqual(
      route.pins.map((p) => p.label),
      ["1", "3"],
    );
    assert.equal(route.stops[2]?.hasLocation, false);
    assert.deepEqual(route.path, []);
    assert.equal(route.distanceMeters, null);
  }
});

test("an explicit unplaced waypoint cannot silently fall back to the first station", () => {
  const content = toDraft(walk());
  content.legs[0].start = {};
  const route = routeOverview(content);
  assert.equal(route.stops[0]?.hasLocation, false);
  assert.deepEqual(route.path, []);
  assert.equal(route.distanceMeters, null);
});

test("an image map keeps the station list without plotting GPS pins", () => {
  const content = toDraft(walk());
  content.legs[0].map = { kind: "image", mediaId: "garden", widthPx: 300, heightPx: 200 };
  const route = routeOverview(content);
  assert.equal(route.stops.length, 4);
  assert.deepEqual(route.pins, []);
  assert.deepEqual(route.path, []);
  assert.equal(route.distanceMeters, null);
});
