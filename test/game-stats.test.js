import test from "node:test";
import assert from "node:assert/strict";
import { monthlyTopGames, monthlyTopRivals, rivalYears } from "../src/game-stats.js";
import { emptyLibrary, mergeImport } from "../src/library.js";

const me = { playerId: "1", playerName: "Me" };
const player = (id, name) => ({ playerId: id, playerName: name });
const game = (tableId, gameName, playDate, players = []) => ({
  tableId, gameName, playDate, result: "win", players: [me, ...players],
});
const parsed = (games) => ({
  profile: { playerId: "1", playerName: "Me" }, games, gameStats: [], playerStats: [],
});

test("top games show two recorded titles, alphabetical ties and empty calendar months", () => {
  const library = mergeImport(emptyLibrary(), parsed([
    game("1", "Earlier", "2025-05-01"),
    game("2", "Zulu", "2025-06-02"), game("3", "Alpha", "2025-06-03"),
    game("4", "Beta", "2025-06-04"), game("5", "Zulu", "2025-06-05"),
    game("6", "Other", "2025-08-03"), game("7", "Undated", null),
  ])).library;
  assert.deepEqual(monthlyTopGames(library), [
    { month: "2025-06", games: [{ name: "Zulu", count: 2 }, { name: "Alpha", count: 1 }] },
    { month: "2025-07", games: [] },
    { month: "2025-08", games: [{ name: "Other", count: 1 }] },
  ]);
});

test("monthly rivals show 12 months, count each rival once per table, and exclude the profile", () => {
  const alice = player("2", "Alice"), bob = player("3", "Bob"), charlie = player("4", "Charlie"), dee = player("5", "Dee");
  const library = mergeImport(emptyLibrary(), {
    ...parsed([
      game("1", "Chess", "2025-01-01", [alice, alice, bob, charlie, dee]),
      game("2", "Chess", "2025-01-02", [alice, bob]),
      game("3", "Chess", "2025-03-01", []),
      game("4", "Chess", "2026-01-01", [charlie]),
      game("5", "Chess", null, [bob]),
    ]),
    playerStats: [{ playerId: "2", gamesPlayed: 100, wins: 10 }],
  }).library;
  assert.deepEqual(rivalYears(library), ["2026", "2025"]);
  const months = monthlyTopRivals(library, "2025");
  assert.equal(months.length, 12);
  assert.deepEqual(months[0].rivals, [
    { id: "2", name: "Alice", count: 2 }, { id: "3", name: "Bob", count: 2 }, { id: "4", name: "Charlie", count: 1 },
  ]);
  assert.deepEqual(months[1].rivals, []);
  assert.deepEqual(months[2].rivals, []);
  assert.deepEqual(monthlyTopRivals(library, "2026")[0].rivals, [{ id: "4", name: "Charlie", count: 1 }]);
});

test("re-imports do not double count; new tables update both visualizations", () => {
  const rival = player("2", "Rival");
  const first = game("1", "Chess", "2026-01-01", [rival]);
  let library = mergeImport(emptyLibrary(), parsed([first])).library;
  library = mergeImport(library, parsed([first, game("2", "Chess", "2026-01-02", [rival])])).library;
  assert.deepEqual(monthlyTopGames(library)[0].games, [{ name: "Chess", count: 2 }]);
  assert.deepEqual(monthlyTopRivals(library, "2026")[0].rivals, [{ id: "2", name: "Rival", count: 2 }]);
});

test("no applicable tables produces an empty chart and no year choices", () => {
  const library = mergeImport(emptyLibrary(), parsed([game("1", "Undated", null)])).library;
  assert.deepEqual(monthlyTopGames(library), []);
  assert.deepEqual(rivalYears(library), []);
});
