import { makeSnapshot, readSnapshot } from "./snapshot.js";
import { readLibrary, syncMetadata, restoreSyncedLibrary } from "./library.js";
import { snapshotHeads } from "./graph.js";

export function syncIndicator(library) {
  const sync = library.sync;
  if (!sync?.base) return "Not synced on this browser yet.";
  const when = typeof sync.syncedAt === "string" ? new Date(sync.syncedAt) : null;
  const lastSync = when && !Number.isNaN(when.getTime())
    ? `Last synced on this browser: ${when.toLocaleString()}.`
    : "Last sync time not recorded. Sync to update it.";
  const changes = (library.revision || 0) !== sync.syncedRevision
    ? "Saved changes need syncing."
    : "No saved changes since last sync.";
  return `${lastSync} ${changes}`;
}

export async function syncLibrary(db, graph, accountId) {
  if (!accountId) throw new Error("The Microsoft account could not be identified.");
  const local = await readLibrary(db);
  const base = local.sync?.base || null;
  if (local.sync?.accountId && local.sync.accountId !== accountId) throw new Error("This library is linked to a different Microsoft account. Nothing was changed.");
  const folder = await graph.folder();
  const { ids, heads } = snapshotHeads(await graph.list(folder));
  if (heads.length > 1) throw new Error("OneDrive contains conflicting library histories. No files or local edits were replaced.");
  const head = heads[0] || null;
  if (!head && base) throw new Error("The previously synced OneDrive history is missing. Nothing was replaced.");
  if (!head) {
    if (!local.profile || !local.games.length) throw new Error("Import a game history before creating your first OneDrive snapshot.");
  } else if (!base) {
    if (local.profile || local.games.length || local.revision) {
      throw new Error("This browser already has a library and OneDrive has a separate library. Sync stopped to protect both copies.");
    }
    const restored = await readSnapshot(await graph.download(head), head.snapshotId, head.parent);
    return { library: await restoreSyncedLibrary(db, local, restored, head.snapshotId, accountId), message: "Restored the OneDrive library to this empty browser." };
  } else if (head.snapshotId !== base) {
    if ((local.revision || 0) !== local.sync.syncedRevision) throw new Error("Both this browser and OneDrive have changes. Sync stopped to protect both copies.");
    let ancestor = head;
    while (ancestor && ancestor.snapshotId !== base) ancestor = ancestor.parent ? ids.get(ancestor.parent) : null;
    if (!ancestor) throw new Error("The OneDrive library has a different history. Sync stopped to protect both copies.");
    const restored = await readSnapshot(await graph.download(head), head.snapshotId, head.parent);
    return { library: await restoreSyncedLibrary(db, local, restored, head.snapshotId, accountId), message: "Downloaded the newer OneDrive library." };
  } else if ((local.revision || 0) === local.sync.syncedRevision) {
    const updated = await syncMetadata(db, local, base, accountId);
    return {
      library: updated,
      message: (updated.revision || 0) === (local.revision || 0)
        ? "This browser and OneDrive are already in sync."
        : "OneDrive was checked; newer local edits still need syncing.",
    };
  }
  const id = crypto.randomUUID();
  const snapshot = await makeSnapshot(local, id, base);
  await graph.upload(folder, id, base, snapshot);
  const updated = await syncMetadata(db, local, id, accountId);
  return { library: updated, message: (updated.revision || 0) === (local.revision || 0) ? "Saved a private OneDrive snapshot." : "Saved a OneDrive snapshot; newer local edits still need syncing." };
}
