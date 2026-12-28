import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { commitImport, openLibrary, readLibrary } from "../src/library.js";

const parsed = (playerId, tableId) => ({
  profile: { playerId, playerName: "Tester", avatar: null },
  games: [{ tableId, gameName: "Example", players: [] }], gameStats: [], playerStats: [],
});

test("persists imports and rejects a different profile without changing saved data", async () => {
  const db = await openLibrary();
  await commitImport(db, parsed("1", "10"), {});
  await assert.rejects(() => commitImport(db, parsed("2", "11"), {}), /different BGA profile/);
  assert.deepEqual((await readLibrary(db)).games.map((game) => game.tableId), ["10"]);
  db.close();
});

test("serializes concurrent imports without dropping either match", async () => {
  const db = await openLibrary();
  await Promise.all([commitImport(db, parsed("1", "20"), {}), commitImport(db, parsed("1", "21"), {})]);
  const ids = (await readLibrary(db)).games.map((game) => game.tableId);
  assert.ok(ids.includes("20"));
  assert.ok(ids.includes("21"));
  db.close();
});
