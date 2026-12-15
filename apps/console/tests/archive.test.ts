import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultChoice,
  forImport,
  latest,
  parseArchive,
  stationCount,
  trailName,
  type TrailArchive,
} from "../src/backup/archive.ts";
import { addPoint, newWalk, toDraft } from "../src/walk/model.ts";

function archive(): TrailArchive {
  const walk = addPoint({ ...newWalk(), name: "שביל הבאר", route: "loop" }, "station", {
    lat: 32.5,
    lng: 34.8,
    accuracy: 7,
  });
  const published = toDraft(walk);
  const draft = structuredClone(published);
  draft.name.en = "New name";
  draft.legs[0].stations[0].authoringNotes = "Count the trees here";
  const other = toDraft({ ...walk, id: crypto.randomUUID(), name: "Upper path" });
  return {
    format: "riddles-trails",
    version: 1,
    exportedAt: new Date().toISOString(),
    trails: [
      { draft, published, publishedVersion: 3 },
      { draft: other, published: null, publishedVersion: null },
      {
        draft: null,
        published: toDraft({ ...walk, id: crypto.randomUUID(), name: "Lake path" }),
        publishedVersion: 1,
      },
    ],
  };
}

test("a portable copy previews bilingual saved work and offers the latest versions", () => {
  const file = archive();
  const copy = parseArchive(JSON.parse(JSON.stringify(file)));
  assert.deepEqual(copy, file);
  assert.deepEqual(copy.trails.map(defaultChoice), ["draft", "draft", "published"]);
  assert.deepEqual(
    copy.trails.map((entry) => trailName(latest(entry))),
    ["New name", "Upper path", "Lake path"],
  );
  assert.equal(stationCount(latest(copy.trails[0]!)), 1);
  const selection = forImport(copy, copy.trails.map(defaultChoice));
  assert.equal(
    selection.trails[0]!.draft?.legs[0].stations[0].authoringNotes,
    "Count the trees here",
  );
  assert.equal(selection.trails[0]!.published, null);
  assert.equal(selection.trails[2]!.publishedVersion, 1);
});

test("choosing the published copy excludes private edits and unselected trails", () => {
  const file = archive();
  const selected = forImport(file, ["published", "skip", "skip"]);
  assert.deepEqual(selected.trails, [{ ...file.trails[0], draft: null }]);
  assert.equal(selected.trails[0]!.published!.name.he, "שביל הבאר");
  assert.doesNotMatch(JSON.stringify(selected), /Count the trees|Upper path|Lake path/);
  assert.ok(file.trails[0]!.draft);
  assert.throws(() => forImport(file, ["skip", "skip", "skip"]));
  assert.throws(() => forImport(file, ["draft", "published", "skip"]));
  assert.throws(() => forImport(file, ["draft"]));
});

test("broken, duplicate, incompatible and mismatched records cannot be previewed", () => {
  const file = archive();
  const row = file.trails[0]!;
  for (const bad of [
    null,
    {},
    { ...file, version: 2 },
    { ...file, exportedAt: "unknown" },
    ...[
      [],
      [null],
      [row, row],
      [{ ...row, publishedVersion: null }],
      [{ ...row, published: file.trails[2]!.published }],
      [{ ...row, draft: { ...row.draft, name: { en: {} } } }],
      [{ ...row, draft: { ...row.draft, legs: [null] } }],
    ].map((trails) => ({ ...file, trails })),
  ])
    assert.throws(() => parseArchive(bad));
});

test("the transfer limit counts encoded bytes of the selected trails", () => {
  const file = archive();
  file.trails[0]!.draft!.authoringNotes = "ר".repeat(5 * 1024 * 1024);
  assert.throws(() => forImport(file, ["draft", "skip", "skip"]), /fewer trails/);
  assert.equal(forImport(file, ["published", "skip", "skip"]).trails.length, 1);
});
