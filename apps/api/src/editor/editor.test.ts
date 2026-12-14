/// <reference types="node" />
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { Station, TrackContent } from "@riddles/bundle-schema";
import type { Database } from "../db/client.ts";
import { leaderboardEntries, tenants, trackDrafts, tracks, trackVersions } from "../db/schema.ts";
import { badRequest } from "../errors.ts";
import type { BuiltBundle, BundleBuilderFn } from "../publish.ts";
import { buildServer } from "../server.ts";
import {
  newDatabase,
  newStorage,
  playThrough,
  seedSpringTrail,
  testContext,
} from "../test-support.ts";
import { fitLegBoundsToStations, type EditorTrack } from "./drafts.ts";
import { registerConsole } from "./routes.ts";

const open: Database[] = [];
after(async () => {
  for (const database of open) await database.close();
});

/** A builder that skips the real map build; content passes through as its own snapshot. */
const fakeBuilder: BundleBuilderFn = async ({ content, version }): Promise<BuiltBundle> => {
  const zipBytes = new TextEncoder().encode(`zip-v${version}`);
  return {
    zipBytes,
    content,
    warnings: [],
    manifest: {
      schemaVersion: 1,
      bundleId: `bundle-v${version}`,
      tenantId: "t",
      trackId: content.trackId,
      trackVersion: version,
      builtAt: "2026-08-22T00:00:00.000Z",
      totalBytes: zipBytes.byteLength,
      files: {
        content: { path: "content.json", sha256: "0".repeat(64), bytes: 1 },
        media: [],
        maps: [],
      },
    } as unknown as BuiltBundle["manifest"],
  };
};

async function harness() {
  const database = await newDatabase();
  open.push(database);
  const storage = newStorage(database);
  const seed = await seedSpringTrail(database, storage);
  const app = buildServer({ db: database.db, storage });
  await registerConsole(app, {
    db: database.db,
    storage,
    password: "hunter2",
    cookieSecret: "test-secret",
    secureCookie: false,
    builder: fakeBuilder,
  });
  return { database, app, storage, ...seed };
}

type App = Awaited<ReturnType<typeof harness>>["app"];

/** Signs in and returns the session cookie header for subsequent requests. */
async function login(app: App, password = "hunter2"): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/console-api/login",
    payload: { password },
  });
  const cookie = res.cookies.find((c) => c.name === "console_session");
  return cookie ? `${cookie.name}=${cookie.value}` : "";
}

test("the console API refuses everything without a valid session", async () => {
  const { app, content } = await harness();
  assert.equal((await app.inject({ url: "/console-api/tracks" })).statusCode, 401);
  assert.equal(
    (await app.inject({ url: `/console-api/tracks/${content.trackId}` })).statusCode,
    401,
  );
  assert.equal(
    (await app.inject({ method: "POST", url: "/console-api/login", payload: { password: "nope" } }))
      .statusCode,
    403,
  );
  const cookie = await login(app);
  assert.notEqual(cookie, "");
  assert.equal(
    (await app.inject({ url: "/console-api/tracks", headers: { cookie } })).statusCode,
    200,
  );
});

test("lists tracks and returns the draft (seeded from the published version)", async () => {
  const { app, content } = await harness();
  const cookie = await login(app);

  const list = (await app.inject({ url: "/console-api/tracks", headers: { cookie } })).json()
    .tracks;
  assert.equal(list.length, 1);
  assert.equal(list[0].trackId, content.trackId);
  assert.equal(list[0].publishedVersion, 1);
  assert.equal(list[0].hasDraft, false);

  const draft = (
    await app.inject({ url: `/console-api/tracks/${content.trackId}`, headers: { cookie } })
  ).json().content as TrackContent;
  assert.equal(draft.trackId, content.trackId);
  assert.equal(draft.legs[0]!.stations.length, content.legs[0]!.stations.length);
});

test("saves an edited draft and publishes it as the next version", async () => {
  const { app, database, content } = await harness();
  const cookie = await login(app);

  const draft = structuredClone(content);
  draft.name = { he: "מסלול חדש", en: "A New Trail" };
  const numberStation = draft.legs[0]!.stations[0]!;
  assert.equal(numberStation.challenge!.type, "number");
  (numberStation.challenge as { answer: number }).answer = 42;
  numberStation.title = { he: "שער חדש", en: "A New Gate" };

  const put = await app.inject({
    method: "PUT",
    url: `/console-api/tracks/${content.trackId}`,
    headers: { cookie },
    payload: { content: draft },
  });
  assert.equal(put.statusCode, 200);

  // The draft now exists and reflects the edit.
  const reloaded = (
    await app.inject({ url: `/console-api/tracks/${content.trackId}`, headers: { cookie } })
  ).json().content as TrackContent;
  assert.equal((reloaded.legs[0]!.stations[0]!.challenge as { answer: number }).answer, 42);

  const publish = await app.inject({
    method: "POST",
    url: `/console-api/tracks/${content.trackId}/publish`,
    headers: { cookie },
  });
  assert.equal(publish.statusCode, 200);
  assert.equal(publish.json().version, 2);

  // Version 2 is stored, the track points at it, and the delivery API serves the new content.
  const versions = await database.db
    .select({ version: trackVersions.version })
    .from(trackVersions)
    .where(eq(trackVersions.trackId, content.trackId));
  assert.deepEqual(versions.map((v) => v.version).sort(), [1, 2]);
  const track = await app.inject({ url: `/tracks/${content.trackId}` });
  assert.equal(track.json().track.name.en, "A New Trail"); // the edited track name
  const published = await database.db
    .select({ content: trackVersions.content })
    .from(trackVersions)
    .where(and(eq(trackVersions.trackId, content.trackId), eq(trackVersions.version, 2)))
    .limit(1);
  assert.equal(
    (published[0]!.content.legs[0]!.stations[0]!.challenge as { answer: number }).answer,
    42,
  ); // the edited answer reached the published version
  const bundle = await app.inject({ url: `/tracks/${content.trackId}/bundle` });
  assert.equal(bundle.json().manifest.trackVersion, 2);
});

test("refuses to publish a draft that fails the validator", async () => {
  const { app, content } = await harness();
  const cookie = await login(app);

  const broken = structuredClone(content);
  // Remove the English side of a title: the "every language present" invariant fails.
  delete (broken.legs[0]!.stations[0]!.title as { en?: string }).en;

  // Saving is allowed (schema still holds — en is optional in the schema, required by the invariant).
  const put = await app.inject({
    method: "PUT",
    url: `/console-api/tracks/${content.trackId}`,
    headers: { cookie },
    payload: { content: broken },
  });
  assert.equal(put.statusCode, 200);

  const report = (
    await app.inject({
      method: "POST",
      url: `/console-api/tracks/${content.trackId}/validate`,
      headers: { cookie },
    })
  ).json();
  assert.equal(report.ok, false);
  assert.ok(report.errors.length > 0);

  const publish = await app.inject({
    method: "POST",
    url: `/console-api/tracks/${content.trackId}/publish`,
    headers: { cookie },
  });
  assert.equal(publish.statusCode, 400);
});

test("hides and unhides a leaderboard entry", async () => {
  const { app, content } = await harness();
  const cookie = await login(app);
  // Post a finished, opted-in session so there is an entry.
  const events = playThrough(content, testContext(), { optIn: true, teamName: "The Owls" });
  await app.inject({
    method: "POST",
    url: "/sessions/mod-1/events",
    payload: { events },
  });
  assert.equal(
    (await app.inject({ url: `/tracks/${content.trackId}/leaderboard` })).json().entries.length,
    1,
  );

  // Moderator hides it: gone from the public board, still listed in the console.
  const hide = await app.inject({
    method: "POST",
    url: "/console-api/leaderboard/mod-1/hide",
    headers: { cookie },
    payload: { hidden: true },
  });
  assert.equal(hide.statusCode, 200);
  assert.equal(
    (await app.inject({ url: `/tracks/${content.trackId}/leaderboard` })).json().entries.length,
    0,
  );
  const consoleBoard = (
    await app.inject({
      url: `/console-api/tracks/${content.trackId}/leaderboard`,
      headers: { cookie },
    })
  ).json().entries;
  assert.equal(consoleBoard.length, 1);
  assert.equal(consoleBoard[0].hidden, true);

  // Unhide restores it.
  await app.inject({
    method: "POST",
    url: "/console-api/leaderboard/mod-1/hide",
    headers: { cookie },
    payload: { hidden: false },
  });
  assert.equal(
    (await app.inject({ url: `/tracks/${content.trackId}/leaderboard` })).json().entries.length,
    1,
  );
});

test("creates a new track with a valid, publishable one-station skeleton", async () => {
  const { app } = await harness();
  const cookie = await login(app);

  const created = await app.inject({
    method: "POST",
    url: "/console-api/tracks",
    headers: { cookie },
    payload: { name: "Autumn Loop" },
  });
  assert.equal(created.statusCode, 200);
  const { trackId, slug } = created.json();
  assert.ok(trackId);
  assert.equal(slug, "autumn-loop"); // slugified from the name

  // It shows in the list as unpublished with a draft.
  const list = (await app.inject({ url: "/console-api/tracks", headers: { cookie } })).json()
    .tracks;
  const row = list.find((t: { trackId: string }) => t.trackId === trackId);
  assert.ok(row);
  assert.equal(row.publishedVersion, null);
  assert.equal(row.hasDraft, true);

  // The seed is a valid one-station skeleton that already passes the full validator.
  const draft = (
    await app.inject({ url: `/console-api/tracks/${trackId}`, headers: { cookie } })
  ).json().content as TrackContent;
  assert.equal(draft.legs[0]!.stations.length, 1);
  const report = (
    await app.inject({
      method: "POST",
      url: `/console-api/tracks/${trackId}/validate`,
      headers: { cookie },
    })
  ).json();
  assert.equal(report.ok, true);

  const publish = await app.inject({
    method: "POST",
    url: `/console-api/tracks/${trackId}/publish`,
    headers: { cookie },
  });
  assert.equal(publish.statusCode, 200);
  assert.equal(publish.json().version, 1); // the first published version
});

test("a station added to a new track's draft reaches the published version", async () => {
  const { app, database } = await harness();
  const cookie = await login(app);

  const { trackId } = (
    await app.inject({
      method: "POST",
      url: "/console-api/tracks",
      headers: { cookie },
      payload: { name: "Winter Walk" },
    })
  ).json();

  const draft = (
    await app.inject({ url: `/console-api/tracks/${trackId}`, headers: { cookie } })
  ).json().content as TrackContent;
  const bounds = (draft.legs[0]!.map as { bounds: [number, number, number, number] }).bounds;
  const second: Station = {
    id: "11111111-2222-4333-8444-555555555555",
    title: { he: "תחנה שנייה", en: "Second station" },
    arrival: { methods: [], automatic: false },
    challenge: null,
    hints: [],
    points: 0,
    reveal: { as: "pin" },
    location: { lat: (bounds[1] + bounds[3]) / 2, lng: (bounds[0] + bounds[2]) / 2 },
  };
  draft.legs[0]!.stations.push(second);

  const put = await app.inject({
    method: "PUT",
    url: `/console-api/tracks/${trackId}`,
    headers: { cookie },
    payload: { content: draft },
  });
  assert.equal(put.statusCode, 200);

  const publish = await app.inject({
    method: "POST",
    url: `/console-api/tracks/${trackId}/publish`,
    headers: { cookie },
  });
  assert.equal(publish.statusCode, 200);
  const version = publish.json().version;

  const published = await database.db
    .select({ content: trackVersions.content })
    .from(trackVersions)
    .where(and(eq(trackVersions.trackId, trackId), eq(trackVersions.version, version)))
    .limit(1);
  assert.equal(published[0]!.content.legs[0]!.stations.length, 2); // the added station reached publish
});

test("a long multi-word track name yields a schema-valid slug (no trailing hyphen)", async () => {
  const { app } = await harness();
  const cookie = await login(app);
  // Before the slugify fix this name truncated to a trailing "-" and 500'd on the schema check.
  const created = await app.inject({
    method: "POST",
    url: "/console-api/tracks",
    headers: { cookie },
    payload: { name: "The Great Downtown Historical Mystery Adventure Hunt" },
  });
  assert.equal(created.statusCode, 200);
  assert.match(created.json().slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test("the map region follows the stations, so a track can be placed anywhere", async () => {
  const { app } = await harness();
  const cookie = await login(app);
  const { trackId } = (
    await app.inject({
      method: "POST",
      url: "/console-api/tracks",
      headers: { cookie },
      payload: { name: "Far Away" },
    })
  ).json();

  // Move the only station far from the seed venue (Haifa), well outside the copied bounds.
  const draft = (
    await app.inject({ url: `/console-api/tracks/${trackId}`, headers: { cookie } })
  ).json().content as TrackContent;
  draft.legs[0]!.stations[0]!.location = { lat: 32.794, lng: 34.99 };
  const put = await app.inject({
    method: "PUT",
    url: `/console-api/tracks/${trackId}`,
    headers: { cookie },
    payload: { content: draft },
  });
  assert.equal(put.statusCode, 200);

  // The saved region was refit around the moved station and the track still validates.
  const saved = (
    await app.inject({ url: `/console-api/tracks/${trackId}`, headers: { cookie } })
  ).json().content as TrackContent;
  const [west, south, east, north] = (saved.legs[0]!.map as { bounds: number[] }).bounds as [
    number,
    number,
    number,
    number,
  ];
  assert.ok(west < 34.99 && 34.99 < east && south < 32.794 && 32.794 < north);
  const report = (
    await app.inject({
      method: "POST",
      url: `/console-api/tracks/${trackId}/validate`,
      headers: { cookie },
    })
  ).json();
  assert.equal(report.ok, true); // no "outside the leg's map bounds" error
});

test("a station with gps arrival saves and validates", async () => {
  const { app, content } = await harness();
  const cookie = await login(app);

  // gps is an automatic method on top of manual check-in (D6/D11); it only needs the station's location.
  const draft = structuredClone(content);
  draft.legs[0]!.stations[0]!.arrival = { methods: ["gps"], automatic: false, radiusMeters: 30 };
  const put = await app.inject({
    method: "PUT",
    url: `/console-api/tracks/${content.trackId}`,
    headers: { cookie },
    payload: { content: draft },
  });
  assert.equal(put.statusCode, 200);

  const report = (
    await app.inject({
      method: "POST",
      url: `/console-api/tracks/${content.trackId}/validate`,
      headers: { cookie },
    })
  ).json();
  assert.equal(report.ok, true);
  assert.deepEqual(report.errors, []);
});

test("a start point outside the stations' box grows the map region, and the track still validates", async () => {
  const { app, content } = await harness();
  const cookie = await login(app);
  type Bounds = [number, number, number, number];
  const boundsOf = (c: TrackContent) => (c.legs[0]!.map as { bounds: Bounds }).bounds;
  const contains = ([west, south, east, north]: Bounds, p: { lat: number; lng: number }) =>
    west < p.lng && p.lng < east && south < p.lat && p.lat < north;

  // The seed's start is at the first station; move the meeting point well north-west of every station.
  const meeting = { lat: 32.13, lng: 34.78 };
  const before = (
    await app.inject({ url: `/console-api/tracks/${content.trackId}`, headers: { cookie } })
  ).json().content as TrackContent;
  assert.equal(contains(boundsOf(before), meeting), false);

  const draft = structuredClone(before);
  draft.legs[0]!.start = {
    location: meeting,
    note: { he: "נפגשים בחניון", en: "Meet at the car park" },
  };
  const put = await app.inject({
    method: "PUT",
    url: `/console-api/tracks/${content.trackId}`,
    headers: { cookie },
    payload: { content: draft },
  });
  assert.equal(put.statusCode, 200);

  // The saved region grew to contain the start point without dropping any station, and the track
  // still validates: no "outside the leg's map bounds" error.
  const saved = (
    await app.inject({ url: `/console-api/tracks/${content.trackId}`, headers: { cookie } })
  ).json().content as TrackContent;
  assert.deepEqual(saved.legs[0]!.start?.location, meeting);
  assert.equal(contains(boundsOf(saved), meeting), true);
  for (const station of saved.legs[0]!.stations) {
    assert.equal(contains(boundsOf(saved), station.location!), true);
  }
  const report = (
    await app.inject({
      method: "POST",
      url: `/console-api/tracks/${content.trackId}/validate`,
      headers: { cookie },
    })
  ).json();
  assert.equal(report.ok, true);
});

function pinWalk(content: TrackContent): TrackContent {
  const walk = structuredClone(content);
  walk.trackId = randomUUID();
  walk.name = { en: "Spring Trail", he: "שביל המעיין" };
  walk.slug = "walk";
  delete walk.authoringNotes;
  const pin = (n: number): Station => ({
    id: randomUUID(),
    title: { en: `Station ${n}`, he: `תחנה ${n}` },
    location: { lat: 32.78 + n / 1000, lng: 34.99 },
    challenge: null,
    points: 0,
    hints: [],
    arrival: { methods: [], automatic: false },
    reveal: { as: "pin" },
    authoringNotes: `Check sign ${n} at the gate.`,
  });
  walk.legs = [{ id: randomUUID(), map: walk.legs[0].map, stations: [pin(1), pin(2)] }];
  return walk;
}

test("public track summaries keep directions but omit the operator's start note", async () => {
  const { app, content } = await harness();
  const walk = pinWalk(content);
  walk.legs[0].start = {
    location: walk.legs[0].stations[0].location,
    note: { en: "Meet here", he: "נפגשים כאן" },
    authoringNotes: "Call the guide before opening",
  };
  const cookie = await login(app);
  assert.equal((await postWalk(app, cookie, walk)).statusCode, 200);
  // Even the deliberately permissive test builder returns the unstripped draft.
  const release = await app.inject({
    method: "POST",
    url: `/console-api/tracks/${walk.trackId}/publish`,
    headers: { cookie },
  });
  assert.equal(release.statusCode, 200, release.body);
  const summary = await app.inject({ url: `/tracks/${walk.trackId}` });
  assert.equal(summary.json().track.start.note.en, "Meet here");
  assert.doesNotMatch(summary.body, /authoringNotes|Call the guide/);
});

function postWalk(app: App, cookie: string, content: unknown) {
  return app.inject({
    method: "POST",
    url: "/console-api/walks",
    headers: { cookie },
    payload: { content },
  });
}

test("a walk requires a signed-in operator, a valid ID and one outdoor leg with placed stations", async () => {
  const { app, content, database } = await harness();
  const walk = pinWalk(content);
  assert.equal((await postWalk(app, "", walk)).statusCode, 401);
  const cookie = await login(app);
  const leg = walk.legs[0];
  const first = leg.stations[0];
  for (const invalid of [
    undefined,
    { ...walk, trackId: "invalid" },
    { ...walk, legs: [leg, { ...leg, id: randomUUID() }] },
    {
      ...walk,
      legs: [
        { ...leg, map: { kind: "image", mediaId: randomUUID(), widthPx: 100, heightPx: 100 } },
      ],
    },
    { ...walk, legs: [{ ...leg, start: {} }] },
    ...[
      [],
      [first, first],
      [{ ...first, authoringNotes: "x".repeat(501) }],
      [{ ...first, challenge: content.legs[0].stations[0].challenge }],
      [{ ...first, location: undefined }],
      [{ ...first, location: { lat: 91, lng: 35 } }],
    ].map((stations) => ({ ...walk, legs: [{ ...leg, stations }] })),
  ]) {
    assert.equal((await postWalk(app, cookie, invalid)).statusCode, 400);
  }
  assert.equal((await database.db.select().from(tracks)).length, 1);
  assert.equal((await database.db.select().from(trackDrafts)).length, 0);
});

test("a walk imports once in capture order, fits bounds, keeps notes and stays private", async () => {
  const { app, database, content, tenant } = await harness();
  const cookie = await login(app);
  const walk = pinWalk(content);
  const leg = walk.legs[0];
  leg.stations.reverse();
  leg.stations[0].location = { lat: 32.794, lng: 34.99 };
  leg.start = { location: { lat: 32.7, lng: 34.76 }, authoringNotes: "Check sign at entrance." };
  leg.end = { location: { lat: 32.8, lng: 35.06 }, authoringNotes: "Check sign at exit." };
  const expected = { trackId: walk.trackId, slug: "spring-trail-2" };
  const [first, retry] = await Promise.all([
    postWalk(app, cookie, walk),
    postWalk(app, cookie, walk),
  ]);
  assert.equal(first.statusCode, 200);
  assert.equal(retry.statusCode, 200);
  assert.deepEqual(first.json(), expected);
  assert.deepEqual(retry.json(), expected);
  const stored = (await database.db.select().from(trackDrafts))[0]!;
  const saved = stored.content;
  assert.equal(saved.slug, expected.slug);
  assert.equal(saved.legs[0].stations[0].authoringNotes, "Check sign 2 at the gate.");
  assert.deepEqual(saved.legs[0].start, leg.start);
  assert.deepEqual(saved.legs[0].end, leg.end);
  assert.deepEqual(saved.legs[0].stations, leg.stations);
  const map = saved.legs[0].map;
  assert.equal(map.kind, "tiles");
  const [west, south, east, north] = map.bounds;
  assert.ok(west < 34.76 && south < 32.7 && east > 35.06 && north > 32.8);
  assert.equal((await app.inject({ url: `/tracks/${walk.trackId}` })).statusCode, 404);
  assert.equal((await app.inject({ url: `/tracks/${walk.trackId}/bundle` })).statusCode, 404);
  const playerList = await app.inject({ url: `/tenants/${tenant.tenantId}/tracks` });
  assert.deepEqual(
    playerList.json().map((t: { trackId: string }) => t.trackId),
    [content.trackId],
  );
  assert.doesNotMatch(playerList.body, /Check sign/);
  const list = (await app.inject({ url: "/console-api/tracks", headers: { cookie } })).json()
    .tracks;
  assert.equal(list.length, 2);
  assert.equal(list.find((t: EditorTrack) => t.trackId === walk.trackId).publishedVersion, null);

  // A repeated import leaves even the timestamp alone. A later desktop edit wins.
  assert.equal((await postWalk(app, cookie, walk)).statusCode, 200);
  assert.deepEqual(await database.db.select().from(trackDrafts), [stored]);
  const edited = structuredClone(saved);
  edited.legs[0].stations[0].authoringNotes = "Checked by the editor.";
  const put = await app.inject({
    method: "PUT",
    url: `/console-api/tracks/${walk.trackId}`,
    headers: { cookie },
    payload: { content: edited },
  });
  assert.equal(put.statusCode, 200);
  assert.equal((await postWalk(app, cookie, walk)).statusCode, 409);
  assert.deepEqual((await database.db.select().from(trackDrafts))[0]!.content, edited);
});

test("concurrent imports with different station notes preserve the first saved walk", async () => {
  const { app, content } = await harness();
  const cookie = await login(app);
  const first = pinWalk(content);
  const second = structuredClone(first);
  second.legs[0].stations[0].authoringNotes = "Return on Tuesday.";
  const res = await Promise.all([postWalk(app, cookie, first), postWalk(app, cookie, second)]);
  assert.deepEqual(res.map((r) => r.statusCode).sort(), [200, 409]);
  const saved = await app.inject({
    url: `/console-api/tracks/${first.trackId}`,
    headers: { cookie },
  });
  const expected = res[0].statusCode === 200 ? first : second;
  assert.deepEqual(saved.json().content.legs[0].stations, expected.legs[0].stations);
});

test("walk imports cannot overwrite published tracks or acknowledge another tenant's drafts", async () => {
  const { app, database, content, tenant } = await harness();
  const cookie = await login(app);
  const published = (await app.inject({ url: `/tracks/${content.trackId}` })).json();
  const existing = { ...pinWalk(content), trackId: content.trackId };
  assert.equal((await postWalk(app, cookie, existing)).statusCode, 409);
  assert.deepEqual((await app.inject({ url: `/tracks/${content.trackId}` })).json(), published);
  assert.equal((await database.db.select().from(trackDrafts)).length, 0);

  const tenantId = randomUUID();
  const walk = fitLegBoundsToStations(pinWalk(content));
  await database.db
    .insert(tenants)
    .values({ id: tenantId, slug: "other", data: { ...tenant, tenantId, slug: "other" } });
  await database.db.insert(tracks).values({ id: walk.trackId, tenantId, slug: walk.slug });
  await database.db.insert(trackDrafts).values({ trackId: walk.trackId, content: walk });
  assert.equal((await postWalk(app, cookie, walk)).statusCode, 409);
  assert.deepEqual((await database.db.select().from(trackDrafts))[0]!.content, walk);
});

test("a failed walk save rolls back the track so the same phone can retry", async () => {
  const { app, content, database } = await harness();
  const cookie = await login(app);
  const walk = pinWalk(content);
  await database.db.execute(sql`ALTER TABLE track_drafts ADD CONSTRAINT fail_walk CHECK (false)`);
  assert.equal((await postWalk(app, cookie, walk)).statusCode, 500);
  assert.equal((await database.db.select().from(tracks)).length, 1);
  await database.db.execute(sql`ALTER TABLE track_drafts DROP CONSTRAINT fail_walk`);
  assert.equal((await postWalk(app, cookie, walk)).statusCode, 200);
});

test("badRequest carries a 400 (sanity for the shared error helper)", () => {
  assert.equal(badRequest("x").status, 400);
});
