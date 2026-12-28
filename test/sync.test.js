import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { commitImport, readLibrary, saveGameNote, saveTitleFavorite, saveOpponent, updateLibrary } from "../src/library.js";
import { syncIndicator, syncLibrary } from "../src/sync.js";
import { snapshotHeads } from "../src/graph.js";

async function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(`sync-${crypto.randomUUID()}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("library");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const parsed = {
  profile: { playerId: "1", playerName: "Me" },
  games: [{ tableId: "10", gameName: "Chess", playDate: "2025-01-01", result: "win", notes: "", isFavorite: false,
    players: [{ playerId: "1", playerName: "Me" }, { playerId: "2", playerName: "Rival" }] }],
  gameStats: [], playerStats: [],
};
function mockGraph() {
  const files = [];
  return {
    files,
    async folder() { return "folder"; },
    async list() { return files.map(({ id, name }) => ({ id, name })); },
    async upload(folder, id, parent, blob) { files.push({ id, name: `bgn-anywhere-library-v1-${id}-${parent || "root"}.json`, blob }); },
    async download(file) { return files.find((item) => item.id === file.id).blob; },
  };
}

test("sync preserves notes, favorites, multi-tags and images through imports and restore", async () => {
  const first = await database(), second = await database(), graph = mockGraph();
  const blob = new Blob(["image"], { type: "image/png" });
  await commitImport(first, parsed, { "Chess.png": { key: "image:test", blob, pixels: 25 } });
  await saveGameNote(first, "10", "match note");
  await saveTitleFavorite(first, "Chess", true);
  await saveOpponent(first, "2", { notes: "player note", tags: ["Tournament", "League"], isFavorite: true });
  await commitImport(first, parsed, {});
  const uploaded = (await syncLibrary(first, graph, "account")).library;
  assert.ok(Number.isFinite(Date.parse(uploaded.sync.syncedAt)));
  await syncLibrary(first, graph, "account");
  assert.equal(graph.files.length, 1);
  const restored = (await syncLibrary(second, graph, "account")).library;
  assert.ok(Number.isFinite(Date.parse(restored.sync.syncedAt)));
  assert.equal(restored.games[0].notes, "match note");
  assert.equal(restored.games[0].isFavorite, true);
  assert.deepEqual(restored.opponentEdits["2"], { notes: "player note", tags: ["Tournament", "League"], isFavorite: true });
  assert.equal(await restored.assets["image:test"].blob.text(), "image");
  await saveGameNote(second, "10", "updated note");
  await syncLibrary(second, graph, "account");
  const updated = (await syncLibrary(first, graph, "account")).library;
  assert.equal(updated.games[0].notes, "updated note");
  assert.deepEqual(updated.opponentEdits["2"].tags, ["Tournament", "League"]);
  assert.equal(graph.files.length, 2);
  first.close(); second.close();
});

test("sync indicator distinguishes unsynced, legacy, synced, and pending local edits", () => {
  const time = "2026-12-27T18:00:00.000Z";
  assert.equal(syncIndicator({ revision: 1 }), "Not synced on this browser yet.");
  assert.match(syncIndicator({ revision: 2, sync: { base: "head", syncedRevision: 2 } }), /Last sync time not recorded/);
  const library = { revision: 2, sync: { base: "head", syncedRevision: 2, syncedAt: time } };
  assert.equal(syncIndicator(library), `Last synced on this browser: ${new Date(time).toLocaleString()}. No saved changes since last sync.`);
  assert.match(syncIndicator({ ...library, revision: 3 }), /Saved changes need syncing/);
  assert.match(syncIndicator({ ...library, sync: { ...library.sync, syncedAt: "invalid" } }), /Last sync time not recorded/);
});

test("a successful no-change sync records a time for older libraries without uploading", async () => {
  const db = await database(), graph = mockGraph();
  await commitImport(db, parsed, {});
  await syncLibrary(db, graph, "account");
  await new Promise((resolve, reject) => {
    const tx = db.transaction("library", "readwrite");
    const store = tx.objectStore("library");
    const request = store.get("current");
    request.onsuccess = () => {
      delete request.result.sync.syncedAt;
      store.put(request.result, "current");
    };
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  assert.match(syncIndicator(await readLibrary(db)), /Last sync time not recorded/);
  const result = await syncLibrary(db, graph, "account");
  assert.ok(Number.isFinite(Date.parse(result.library.sync.syncedAt)));
  assert.equal((await readLibrary(db)).sync.syncedAt, result.library.sync.syncedAt);
  assert.equal(graph.files.length, 1);
  db.close();
});

test("an edit during a no-change sync remains marked pending", async () => {
  const db = await database(), graph = mockGraph();
  await commitImport(db, parsed, {});
  await syncLibrary(db, graph, "account");
  const list = graph.list;
  graph.list = async (...args) => {
    const files = await list(...args);
    await saveGameNote(db, "10", "new local note");
    return files;
  };
  const result = await syncLibrary(db, graph, "account");
  assert.match(result.message, /newer local edits still need syncing/);
  assert.match(syncIndicator(result.library), /Saved changes need syncing/);
  assert.equal(result.library.games[0].notes, "new local note");
  assert.equal(graph.files.length, 1);
  db.close();
});

test("sync refuses conflicting edits without replacing either library or prior snapshots", async () => {
  const first = await database(), second = await database(), graph = mockGraph();
  await commitImport(first, parsed, {});
  await syncLibrary(first, graph, "account");
  await syncLibrary(second, graph, "account");
  const lastSync = (await readLibrary(second)).sync.syncedAt;
  await saveGameNote(first, "10", "first device");
  await saveGameNote(second, "10", "second device");
  await syncLibrary(first, graph, "account");
  await assert.rejects(() => syncLibrary(second, graph, "account"), /both this browser and OneDrive have changes/i);
  assert.equal((await readLibrary(second)).games[0].notes, "second device");
  assert.equal((await readLibrary(second)).sync.syncedAt, lastSync);
  assert.equal(graph.files.length, 2);
  assert.equal((await readLibrary(first)).games[0].notes, "first device");
  first.close(); second.close();
});

test("edits made during upload remain unsynced locally and are uploaded next time", async () => {
  const db = await database(), graph = mockGraph(), upload = graph.upload;
  await commitImport(db, parsed, {});
  graph.upload = async (...args) => { await upload(...args); await saveGameNote(db, "10", "during upload"); };
  assert.match((await syncLibrary(db, graph, "account")).message, /newer local edits/);
  assert.equal((await readLibrary(db)).games[0].notes, "during upload");
  graph.upload = upload;
  await syncLibrary(db, graph, "account");
  assert.equal(graph.files.length, 2);
  db.close();
});

test("edits during a download prevent restore from replacing local data", async () => {
  const first = await database(), second = await database(), graph = mockGraph();
  await commitImport(first, parsed, {});
  await syncLibrary(first, graph, "account");
  const download = graph.download;
  graph.download = async (item) => {
    const blob = await download(item);
    await updateLibrary(second, (library) => ({ ...library, extra: "new local edit" }));
    return blob;
  };
  await assert.rejects(() => syncLibrary(second, graph, "account"), /changed during the download/);
  assert.equal((await readLibrary(second)).extra, "new local edit");
  first.close(); second.close();
});

test("independent local and remote libraries and divergent snapshot heads are not overwritten", async () => {
  const first = await database(), second = await database(), graph = mockGraph();
  await commitImport(first, parsed, {});
  await syncLibrary(first, graph, "account");
  await commitImport(second, parsed, {});
  await saveGameNote(second, "10", "local only");
  await assert.rejects(() => syncLibrary(second, graph, "account"), /separate library/);
  assert.equal((await readLibrary(second)).games[0].notes, "local only");
  const root = graph.files[0].id;
  const other = crypto.randomUUID();
  graph.files.push({ id: other, name: `bgn-anywhere-library-v1-${other}-${root}.json`, blob: new Blob() });
  const another = crypto.randomUUID();
  graph.files.push({ id: another, name: `bgn-anywhere-library-v1-${another}-${root}.json`, blob: new Blob() });
  assert.equal(snapshotHeads(await graph.list()).heads.length, 2);
  await assert.rejects(() => syncLibrary(first, graph, "account"), /conflicting library histories/);
  first.close(); second.close();
});

test("a malformed remote snapshot cannot replace an empty local library", async () => {
  const first = await database(), second = await database(), graph = mockGraph();
  await commitImport(first, parsed, {});
  await syncLibrary(first, graph, "account");
  const snapshot = JSON.parse(await graph.files[0].blob.text());
  snapshot.library.opponentEdits = { "2": { tags: "not-an-array" } };
  graph.files[0].blob = new Blob([JSON.stringify(snapshot)], { type: "application/json" });
  await assert.rejects(() => syncLibrary(second, graph, "account"), /invalid library format/);
  assert.equal((await readLibrary(second)).profile, null);
  first.close(); second.close();
});
