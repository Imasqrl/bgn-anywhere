import test from "node:test";
import assert from "node:assert/strict";
import { gameTitles, opponents } from "../src/explorers.js";
import { emptyLibrary, mergeImport, saveGameNote, saveTitleFavorite, saveOpponent, readLibrary, commitImport } from "../src/library.js";
import "fake-indexeddb/auto";

async function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(`explorers-${crypto.randomUUID()}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("library");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const game = (tableId, gameName, playDate, result, playerId = "2") => ({
  tableId, gameName, playDate, result, notes: "", isFavorite: false,
  players: [{ playerId: "1", playerName: "Me" }, { playerId, playerName: playerId === "2" ? "Rival" : "Other" }],
});
const parsed = (games) => ({
  profile: { playerId: "1", playerName: "Me" }, games,
  gameStats: [], playerStats: [{ playerId: "2", playerName: "Rival", gamesPlayed: 30, wins: 9 }],
});

test("filters titles by name or table, year, result and favorite", () => {
  const library = mergeImport(emptyLibrary(), parsed([
    game("11", "Chess", "2024-01-01", "win"), game("12", "Chess", "2025-01-01", "loss"), game("13", "Other", "2025-01-01", "draw"),
  ])).library;
  library.games[0].isFavorite = true;
  assert.deepEqual(gameTitles(library, { query: "11", year: "2024", result: "win", favorite: true }).map((row) => row.name), ["Chess"]);
  assert.deepEqual(gameTitles(library, { query: "chess", year: "2025" }).map((row) => [row.name, row.games.length, row.winRate]), [["Chess", 1, 0]]);
  assert.equal(gameTitles(library, { result: "win", year: "2025" }).length, 0);
});

test("opponents show source totals, recorded results and multi-tag filtering", () => {
  const library = mergeImport(emptyLibrary(), parsed([
    game("11", "Chess", "2024-01-01", "win"), game("12", "Chess", "2025-01-01", "loss"), game("13", "Other", "2025-01-01", "draw", "3"),
  ])).library;
  library.opponentEdits = { "2": { notes: "private", tags: ["Tournament", "Local"], isFavorite: true } };
  const [rival] = opponents(library, { query: "rIV", tag: "tournament", favorite: true });
  assert.deepEqual([rival.sharedGames, rival.games.length, rival.wins, rival.winRate, rival.opponentWins, rival.favoriteGame], [30, 2, 1, 50, 9, "Chess"]);
  assert.equal(opponents(library, { tag: "local" }).length, 1);
  assert.equal(opponents(library, { tag: "missing" }).length, 0);
});

test("edits and title favorites survive duplicate and new imports", async () => {
  const db = await database();
  await commitImport(db, parsed([game("11", "Chess", "2024-01-01", "win")]), {});
  await saveGameNote(db, "11", "private match note");
  await saveTitleFavorite(db, "Chess", true);
  await saveOpponent(db, "2", { notes: "private player note", tags: [" Tournament ", "local", "tournament", ""], isFavorite: true });
  await commitImport(db, parsed([game("11", "Chess", "2024-01-01", "win"), game("12", "Chess", "2025-01-01", "loss")]), {});
  let library = await readLibrary(db);
  assert.equal(library.games[0].notes, "private match note");
  assert.deepEqual(library.games.map((row) => row.isFavorite), [true, true]);
  assert.deepEqual(library.opponentEdits["2"], { notes: "private player note", tags: ["Tournament", "local"], isFavorite: true });
  await saveTitleFavorite(db, "Chess", false);
  library = (await commitImport(db, parsed([game("13", "Chess", "2025-02-01", "win")]), {})).library;
  assert.deepEqual(library.games.map((row) => row.isFavorite), [false, false, false]);
  db.close();
});
