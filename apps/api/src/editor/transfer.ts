import { randomUUID } from "node:crypto";
import { validatorFor, type TrackContent } from "@riddles/bundle-schema";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { trackDrafts, trackVersions, tracks } from "../db/schema.ts";
import { badRequest, conflict, serviceUnavailable } from "../errors.ts";
import { operatorTenantId } from "./drafts.ts";

interface TrailCopy {
  draft: TrackContent | null;
  published: TrackContent | null;
  publishedVersion: number | null;
}

export interface TrailArchive {
  format: "riddles-trails";
  version: 1;
  exportedAt: string;
  trails: TrailCopy[];
}

/** One consistent read of the operator's saved work, without player data or bundle archives. */
export async function exportTrails(db: Db): Promise<TrailArchive> {
  const tenantId = await operatorTenantId(db);
  const trails = await db
    .select({
      draft: trackDrafts.content,
      published: trackVersions.content,
      publishedVersion: tracks.publishedVersion,
    })
    .from(tracks)
    .leftJoin(trackDrafts, eq(trackDrafts.trackId, tracks.id))
    .leftJoin(
      trackVersions,
      and(eq(trackVersions.trackId, tracks.id), eq(trackVersions.version, tracks.publishedVersion)),
    )
    .where(eq(tracks.tenantId, tenantId))
    .orderBy(asc(tracks.id));

  // Track creation and publication can each span multiple writes. Never report a partial backup.
  if (trails.some((t) => !t.published && (!t.draft || t.publishedVersion !== null)))
    throw serviceUnavailable("A trail is incomplete. Try backing up again in a moment.");
  return { format: "riddles-trails", version: 1, exportedAt: new Date().toISOString(), trails };
}

function hasKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

// JSON can represent NUL and unpaired surrogates, but PostgreSQL JSONB cannot.
// Check after schema validation, when the document has a bounded depth.
function validText(value: unknown): boolean {
  if (typeof value === "string") return !/[\0\uD800-\uDFFF]/u.test(value);
  return !value || typeof value !== "object" || Object.values(value).every(validText);
}

function isContent(value: unknown): value is TrackContent {
  // Drafts may have unfinished translations or other issues checked only on publication.
  return validatorFor("content")(value) && validText(value);
}

/** Validate the whole selection before creating anything, even the alternate published copies. */
function readTrails(body: unknown): TrackContent[] {
  if (
    !hasKeys(body, ["format", "version", "exportedAt", "trails"]) ||
    body.format !== "riddles-trails" ||
    body.version !== 1 ||
    typeof body.exportedAt !== "string" ||
    !Number.isFinite(Date.parse(body.exportedAt)) ||
    new Date(body.exportedAt).toISOString() !== body.exportedAt ||
    !Array.isArray(body.trails)
  )
    throw badRequest("Choose a Riddles trail backup in version 1 format.");
  if (body.trails.length < 1 || body.trails.length > 500)
    throw badRequest("Select between 1 and 500 trails to import.");

  const seen = new Set<string>();
  return body.trails.map((entry: unknown, index) => {
    const invalid = () => badRequest(`Trail ${index + 1} is incomplete or invalid.`);
    if (!hasKeys(entry, ["draft", "published", "publishedVersion"])) throw invalid();
    const { draft, published, publishedVersion } = entry;
    if (draft !== null && !isContent(draft)) throw invalid();
    if (published !== null && !isContent(published)) throw invalid();
    if (published === null) {
      if (publishedVersion !== null) throw invalid();
    } else if (
      typeof publishedVersion !== "number" ||
      !Number.isSafeInteger(publishedVersion) ||
      publishedVersion < 1 ||
      (draft && draft.trackId !== published.trackId)
    )
      throw invalid();

    const content = draft ?? published;
    if (!content || seen.has(content.trackId)) throw invalid();
    seen.add(content.trackId);
    return content;
  });
}

/** Each copy gets a new identity. Keep IDs inside the trail so references still work. */
export async function importTrails(db: Db, body: unknown) {
  const contents = readTrails(body);
  const tenantId = await operatorTenantId(db);
  const drafts = contents.map((content) => {
    const trackId = randomUUID();
    // The schema limits slugs to 64 characters and forbids adjacent hyphens.
    const slug = `${content.slug.slice(0, 46).replace(/-+$/, "")}-copy-${trackId.slice(-12)}`;
    return { trackId, content: { ...content, trackId, slug } };
  });
  const rows = drafts.map(({ trackId, content }) => ({
    id: trackId,
    slug: content.slug,
    tenantId,
    publishedVersion: null,
  }));
  await db.transaction(async (tx) => {
    const created = await tx
      .insert(tracks)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: tracks.id });
    if (created.length !== rows.length)
      throw conflict(
        "A trail ID or slug is already taken. Nothing was imported. Please try again.",
      );
    await tx.insert(trackDrafts).values(drafts);
  });
  return { tracks: rows.map(({ id, slug }) => ({ trackId: id, slug })) };
}
