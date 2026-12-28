import test from "node:test";
import assert from "node:assert/strict";
import { parseExport } from "../src/importer.js";
import { emptyLibrary, mergeImport } from "../src/library.js";
import { summarize } from "../src/overview.js";

const row = (table, name, date, own, other, note = "") => `
  <tr><td><a class="table_name" href="/table?table=${table}">${name}</a><img class="game_icon" src="images/${name}.png"></td>
  <td><span class="smalltext">${date}</span></td><td>scores</td><td>
  <div class="simple-score-entry"><span class="rank">${own}</span><a href="/player?id=1">Me</a><span class="score">42</span></div>
  <div class="simple-score-entry"><span class="rank">${other}</span><a href="/player?id=2">Rival</a><span class="score">33</span></div>
  <span class="smalltext">${note}</span></td></tr>`;
const html = `<meta property="og:title" content="Me's Board Game Profile"><a href="/gamestats?player=1">stats</a>
  <table>${row("10", "Chess", "06/15/2025 at 14:30", "1st", "2nd")}
  ${row("11", "Chess", "Today at 09:00", "1st", "1st")}
  ${row("12", "Other", "07/01/2025", "Loser", "Winner", "Table abandoned")}
  ${row("10", "Chess", "06/15/2025", "1st", "2nd")}</table>
  <div id="stats_by_games"><div class="stats_by_game"><a class="gamename">Chess</a> 40 games</div></div>
  <div id="stats_by_opponents"><div class="stats_by_opp"><a href="/player?id=2">Rival</a> 5 wins in 30 games</div></div>`;

test("parses BGA matches, outcomes, summaries and relative dates", () => {
  const parsed = parseExport(html, "2025-07-04");
  assert.equal(parsed.profile.playerId, "1");
  assert.equal(parsed.profile.playerName, "Me");
  assert.deepEqual(parsed.games.map((game) => game.result), ["win", "draw", "abandoned"]);
  assert.equal(parsed.games[0].playDate, "2025-06-15T14:30");
  assert.equal(parsed.games[1].playDate, "2025-07-04T09:00");
  assert.equal(parsed.games[0].gameThumbnail, "Chess.png");
  assert.equal(parsed.relativeDates, 1);
  assert.equal(parsed.gameStats[0].gamesPlayed, 40);
  assert.equal(parsed.playerStats[0].gamesPlayed, 30);
});

test("re-import preserves existing matches and notes; another profile cannot mix into the library", () => {
  const parsed = parseExport(html, "2025-07-04");
  const first = mergeImport(emptyLibrary(), parsed);
  first.library.games[0].notes = "private note";
  first.library.games[0].isFavorite = true;
  const second = mergeImport(first.library, parsed);
  assert.equal(second.added, 0);
  assert.equal(second.duplicates, 3);
  assert.equal(second.library.games[0].notes, "private note");
  assert.equal(second.library.games[0].isFavorite, true);
  assert.throws(() => mergeImport(first.library, { ...parsed, profile: { playerId: "different" } }), /different BGA profile/);
});

test("reused filenames from different exports stay attached to their own matches", () => {
  const parsed = parseExport(html, "2025-07-04");
  const firstGame = { ...parsed.games[0], gameThumbnail: "default.png" };
  const secondGame = { ...parsed.games[1], gameThumbnail: "default.png", gameName: "Different game" };
  const assetA = { key: "image:aaa", blob: new Blob(["first"]), pixels: 25 };
  const assetB = { key: "image:bbb", blob: new Blob(["second"]), pixels: 25 };
  let library = mergeImport(emptyLibrary(), { ...parsed, games: [firstGame] }, { "default.png": assetA }).library;
  library.games[0].notes = "private note";
  library.games[0].isFavorite = true;
  library = mergeImport(library, { ...parsed, games: [secondGame] }, { "default.png": assetB }).library;
  assert.equal(library.games[0].thumbnailAssetKey, "image:aaa");
  assert.equal(library.games[1].thumbnailAssetKey, "image:bbb");
  assert.equal(library.assets["image:aaa"].blob, assetA.blob);
  assert.equal(library.assets["image:bbb"].blob, assetB.blob);
  library = mergeImport(library, { ...parsed, games: [firstGame] }, { "default.png": assetB }).library;
  assert.equal(library.games[0].thumbnailAssetKey, "image:bbb");
  assert.equal(library.games[0].notes, "private note");
  assert.equal(library.games[0].isFavorite, true);
  assert.equal(library.games.length, 2);
});

test("legacy filename-only images are not displayed as trusted matches", () => {
  const library = mergeImport(emptyLibrary(), parseExport(html, "2025-07-04")).library;
  library.assets["Chess.png"] = { blob: new Blob(["unverified"]), pixels: 1 };
  assert.equal(summarize(library).topGames[0].thumbnail, null);
});

test("Overview uses recorded outcomes and BGA summary counts", () => {
  const library = mergeImport(emptyLibrary(), parseExport(html, "2025-07-04")).library;
  const summary = summarize(library);
  assert.deepEqual([summary.games, summary.wins, summary.completed, summary.winRate], [3, 1, 2, 50]);
  assert.deepEqual([summary.titles, summary.opponents], [2, 1]);
  assert.deepEqual(summary.months, [{ month: "2025-06", count: 1 }, { month: "2025-07", count: 2 }]);
  assert.equal(summary.topGames[0].displayedCount, 40);
  assert.equal(summary.topPlayers[0].displayedCount, 30);
  assert.equal(summary.topPlayers[0].wins, 1);
  assert.deepEqual(summary.topPlayers[0].mostPlayed, { name: "Chess", count: 2 });
});

test("regulars' most-played games count recorded shared tables and break ties consistently", () => {
  const parsed = parseExport(html, "2025-07-04");
  const library = mergeImport(emptyLibrary(), {
    ...parsed,
    games: parsed.games.map((game, index) => index === 1 ? { ...game, gameName: "Other" } : game),
  }).library;
  assert.deepEqual(summarize(library).topPlayers[0].mostPlayed, { name: "Other", count: 2 });
  library.games[2].players = library.games[2].players.filter((player) => player.playerId !== "2");
  assert.deepEqual(summarize(library).topPlayers[0].mostPlayed, { name: "Chess", count: 1 });
});

test("rejects unrelated HTML and leaves invalid dates undated", () => {
  assert.throws(() => parseExport("<p>Not a BGA export</p>", "2025-07-04"), /profile/);
  const invalid = parseExport(html.replace("06/15/2025 at 14:30", "02/31/2025"), "2025-07-04");
  assert.equal(invalid.games[0].playDate, null);
});
