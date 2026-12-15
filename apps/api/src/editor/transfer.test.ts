/// <reference types="node" />
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { sql } from "drizzle-orm";
import { createDatabase } from "../db/client.ts";
import { bundles, tenants, trackDrafts, tracks, trackVersions } from "../db/schema.ts";
import { buildServer } from "../server.ts";
import { newStorage, seedSpringTrail, springTrailTenant } from "../test-support.ts";
import { CONSOLE_COOKIE, issueToken } from "./auth.ts";
import { createTrack, saveDraft } from "./drafts.ts";
import { registerConsole } from "./routes.ts";
import type { TrailArchive } from "./transfer.ts";

async function setup(t: TestContext) {
  const database = await createDatabase({ url: "" });
  const { db } = database;
  const storage = newStorage(database);
  const app = buildServer({ db, storage });
  t.after(async () => {
    await app.close();
    await database.close();
  });
  const cookieSecret = randomUUID();
  await registerConsole(app, {
    db,
    storage,
    password: randomUUID(),
    cookieSecret,
    secureCookie: false,
  });
  const cookie = `${CONSOLE_COOKIE}=${issueToken(cookieSecret)}`;
  const backup = async () => {
    const response = await app.inject({ url: "/console-api/backups", headers: { cookie } });
    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers["cache-control"]), /no-store/);
    return response.json<TrailArchive>();
  };
  const restore = async (payload: object | string) =>
    app.inject({
      method: "POST",
      url: "/console-api/import",
      headers: { cookie, "content-type": "application/json" },
      payload,
    });
  return { db, app, backup, restore, seed: () => seedSpringTrail(database, storage) };
}

test("backup and import require a session, including before parsing an upload", async (t) => {
  const { app } = await setup(t);
  assert.equal((await app.inject("/console-api/backups")).statusCode, 401);
  const result = await app.inject({
    method: "POST",
    url: "/console-api/import",
    headers: { "content-type": "application/json" },
    payload: "{",
  });
  assert.equal(result.statusCode, 401);
});

test("a backup is scoped to the operator and restores saved work to a fresh venue", async (t) => {
  const source = await setup(t);
  const { content, tenant } = await source.seed();
  const other = { ...tenant, tenantId: randomUUID(), slug: "other" };
  await source.db.insert(tenants).values({
    id: other.tenantId,
    slug: other.slug,
    data: other,
    createdAt: new Date(Date.now() + 60_000),
  });
  await createTrack(source.db, other.tenantId, "Hidden from this operator");
  const draft = structuredClone(content);
  draft.slug = "renamed-draft";
  draft.legs[0]!.stations[0]!.authoringNotes = "Check this spot after rain 🌧";
  // An unfinished translation is allowed in the editor.
  delete draft.legs[0]!.stations[0]!.title.en;
  await saveDraft(source.db, content.trackId, draft);
  await createTrack(source.db, tenant.tenantId, "Unpublished walk");

  const archive = await source.backup();
  assert.equal(archive.format, "riddles-trails");
  assert.equal(archive.version, 1);
  assert.equal(archive.trails.length, 2);
  assert.deepEqual((await source.backup()).trails, archive.trails);
  assert.deepEqual(
    archive.trails.find((trail) => trail.published),
    {
      draft,
      published: content,
      publishedVersion: 1,
    },
  );
  assert.equal(
    archive.trails.find((trail) => !trail.published)?.draft?.name.en,
    "Unpublished walk",
  );

  const destination = await setup(t);
  const target = { ...springTrailTenant(), tenantId: randomUUID(), slug: "destination" };
  await destination.db
    .insert(tenants)
    .values({ id: target.tenantId, slug: target.slug, data: target });
  assert.deepEqual((await destination.backup()).trails, []);
  const result = await destination.restore(archive);
  assert.equal(result.statusCode, 200);
  const copies = result.json<{ tracks: { trackId: string; slug: string }[] }>().tracks;
  assert.equal(copies.length, archive.trails.length);
  const restored = await destination.db.select().from(trackDrafts);
  assert.equal(restored.length, copies.length);
  for (const [index, copy] of copies.entries()) {
    const original = archive.trails[index]!.draft!;
    assert.notEqual(copy.trackId, original.trackId);
    assert.notEqual(copy.slug, original.slug);
    assert.deepEqual(restored.find((row) => row.trackId === copy.trackId)?.content, {
      ...original,
      ...copy,
    });
    assert.equal((await destination.app.inject(`/tracks/${copy.trackId}`)).statusCode, 404);
  }
  const rows = await destination.db.select().from(tracks);
  assert.ok(rows.every((row) => row.tenantId === target.tenantId && row.publishedVersion === null));
  assert.deepEqual(await destination.db.select().from(trackVersions), []);
  assert.deepEqual(await destination.db.select().from(bundles), []);
});

test("reimporting the published copy creates separate drafts and never changes the original", async (t) => {
  const { backup, restore, seed, db } = await setup(t);
  const { content } = await seed();
  const archive = await backup();
  assert.equal(archive.trails[0]!.draft, null);
  await saveDraft(db, content.trackId, {
    ...structuredClone(content),
    authoringNotes: "New notes",
  });
  const first = await restore(archive);
  const second = await restore(archive);
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  const rows = await db.select().from(tracks);
  assert.equal(new Set(rows.map((row) => row.slug)).size, 3);
  const after = await backup();
  assert.equal(after.trails.length, 3);
  assert.equal(after.trails.filter((trail) => trail.published).length, 1);
  const original = after.trails.find((trail) => trail.published)!;
  assert.deepEqual(original.published, content);
  assert.equal(original.draft?.authoringNotes, "New notes");
  for (const { draft } of after.trails.filter((trail) => !trail.published)) {
    assert.deepEqual(draft, { ...content, trackId: draft!.trackId, slug: draft!.slug });
  }
});

test("malformed, unsupported and oversized imports leave no partial copies", async (t) => {
  const { backup, restore, seed, db } = await setup(t);
  const { content } = await seed();
  const archive = await backup();
  const trail = archive.trails[0]!;
  const draft = { ...content, trackId: randomUUID() };
  const isolated = { draft, published: null, publishedVersion: null };
  for (const input of [
    "{",
    { ...archive, format: "other" },
    { ...archive, version: 2 },
    { ...archive, exportedAt: "today" },
    { ...archive, tenantId: randomUUID() },
    { ...archive, trails: [] },
    { ...archive, trails: Array(501).fill(isolated) },
    { ...archive, trails: [trail, trail] },
    { ...archive, trails: [{ ...trail, draft }] },
    { ...archive, trails: [{ ...trail, publishedVersion: null }] },
    { ...archive, trails: [{ ...trail, published: null }] },
    { ...archive, trails: [{ ...isolated, published: {}, publishedVersion: 1 }] },
    { ...archive, trails: [{ ...isolated, draft: { ...draft, authoringNotes: "\0" } }] },
    { ...archive, trails: [{ ...isolated, draft: { ...draft, authoringNotes: "\uD800" } }] },
    { ...archive, trails: [trail, { ...isolated, draft: { ...draft, slug: "../bad" } }] },
  ]) {
    const response = await restore(input);
    assert.equal(response.statusCode, 400, response.body);
  }
  assert.equal((await restore(" ".repeat(10 * 1024 * 1024 + 1))).statusCode, 413);
  assert.deepEqual((await backup()).trails, archive.trails);

  // Force a storage failure after track rows have been inserted.
  await db.execute(sql`ALTER TABLE track_drafts ADD CONSTRAINT reject_test_write CHECK (false)`);
  assert.equal((await restore(archive)).statusCode, 500);
  assert.equal((await db.select().from(tracks)).length, 1);
  assert.deepEqual(await db.select().from(trackDrafts), []);
});
