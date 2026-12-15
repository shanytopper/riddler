import { parseArchive, type TrailArchive } from "./archive.ts";

const STORE = "snapshots";
const LIMIT = 7;

function openHistory(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) throw new Error("Browser storage is unavailable.");
    const request = indexedDB.open("riddles.operator.backups", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { autoIncrement: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error("Close other console tabs and try again."));
    };
  });
}

/** Wait for the commit. A successful individual request can still be rolled back on quota errors. */
async function transact(mode: IDBTransactionMode, start: (store: IDBObjectStore) => void) {
  const db = await openHistory();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Browser storage failed."));
      start(tx.objectStore(STORE));
    });
  } finally {
    db.close();
  }
}

/** Keys are oldest first. Return null to ignore a response that arrived late. */
export function keysToReplace(
  keys: IDBValidKey[],
  latest: TrailArchive | undefined,
  incoming: TrailArchive,
): IDBValidKey[] | null {
  if (latest) {
    if (Date.parse(incoming.exportedAt) < Date.parse(latest.exportedAt)) return null;
    // Refresh the capture time on unchanged data without consuming a second slot.
    if (JSON.stringify(latest.trails) === JSON.stringify(incoming.trails)) return keys.slice(-1);
  }
  return keys.slice(0, Math.max(0, keys.length + 1 - LIMIT));
}

export async function rememberBackup(archive: TrailArchive): Promise<void> {
  if (archive.trails.length === 0) return;
  const incoming = parseArchive(archive);
  // One transaction serializes concurrent tabs. Read just the newest payload and the other keys.
  await transact("readwrite", (store) => {
    const keys = store.getAllKeys();
    const latest = store.openCursor(null, "prev");
    latest.onsuccess = () => {
      const expired = keysToReplace(keys.result, latest.result?.value, incoming);
      if (expired === null) return;
      for (const key of expired) store.delete(key);
      store.add(incoming);
    };
  });
}

export async function readBackups(): Promise<TrailArchive[]> {
  let records: unknown[] = [];
  await transact("readonly", (store) => {
    const request = store.getAll();
    request.onsuccess = () => {
      records = request.result;
    };
  });
  const backups: TrailArchive[] = [];
  for (const record of records.reverse()) {
    try {
      backups.push(parseArchive(record));
    } catch {
      // A damaged snapshot must not prevent recovery from the others.
    }
  }
  if (records.length > 0 && !backups.length) throw new Error("Cannot read the saved backups.");
  return backups;
}

export async function clearBackups(): Promise<void> {
  await transact("readwrite", (store) => store.clear());
}
