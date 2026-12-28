import { gameTitles, opponents } from "./explorers.js";
import { saveGameNote, saveTitleFavorite, saveOpponent } from "./library.js";

const el = (id) => document.getElementById(id);
function node(tag, className = "", text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}
function table(headings, rows) {
  const wrapper = node("div", "table-wrap");
  const table = node("table", "data-table");
  const header = node("tr");
  for (const heading of headings) header.append(node("th", "", heading));
  const thead = node("thead");
  thead.append(header);
  const body = node("tbody");
  for (const row of rows) {
    const tr = node("tr");
    for (const cell of row) tr.append(node("td", "", String(cell ?? "—")));
    body.append(tr);
  }
  table.append(thead, body);
  wrapper.append(table);
  return wrapper;
}
const date = (value) => value?.replace("T", " ") || "Not recorded";

export function setupExplorers(context) {
  el("game-page").innerHTML = `
    <section class="card">
      <h2>Game Explorer</h2><p class="subtle">Filter recorded tables, explore a title and save private match notes.</p>
      <div class="filters">
        <div><label for="game-search">Search title or table ID</label><input id="game-search" type="search"></div>
        <div><label for="game-year">Year</label><select id="game-year"></select></div>
        <div><label for="game-result">Result</label><select id="game-result"><option value="">All</option><option value="win">Win</option><option value="loss">Loss</option><option value="draw">Draw</option><option value="abandoned">Abandoned</option><option value="unknown">Unknown</option></select></div>
        <label class="check"><input id="game-favorite-filter" type="checkbox"> Favorites only</label>
      </div>
      <p id="game-count" class="subtle"></p>
      <label for="game-choice">Choose a game</label><select id="game-choice"></select>
      <div id="game-detail"></div>
      <p id="game-status" role="status" aria-live="polite"></p>
    </section>`;
  el("opponent-page").innerHTML = `
    <section class="card">
      <h2>Opponent Explorer</h2><p class="subtle">Explore shared tables and organize opponents with private tags.</p>
      <div class="filters">
        <div><label for="opponent-search">Find a player or ID</label><input id="opponent-search" type="search"></div>
        <div><label for="opponent-tag-filter">Filter by tag</label><select id="opponent-tag-filter"></select></div>
        <label class="check"><input id="opponent-favorite-filter" type="checkbox"> Favorites only</label>
      </div>
      <p id="opponent-count" class="subtle"></p>
      <label for="opponent-choice">Choose an opponent</label><select id="opponent-choice"></select>
      <div id="opponent-detail"></div>
      <p id="opponent-status" role="status" aria-live="polite"></p>
    </section>`;
  let selectedGame = "", selectedOpponent = "", selectedTable = "";
  let gameDirty = false, opponentDirty = false;
  let matchingGames = [], matchingOpponents = [];

  function report(target, message, error = false) {
    el(target).textContent = message;
    el(target).className = error ? "error" : "success";
  }
  async function save(target, action) {
    if ((target === "game-status" ? opponentDirty : gameDirty) && !confirm("Saving refreshes both explorers and discards other unsaved edits. Continue?")) return;
    if (!context.beginBusy()) return;
    try {
      const updated = await action();
      context.saved(updated);
      render();
      report(target, "Saved on this PC.");
    } catch (error) {
      report(target, `Could not save: ${error.message}`, true);
    } finally { context.endBusy(); }
  }
  function options(select, choices, selected, emptyLabel) {
    select.replaceChildren();
    if (!choices.length) {
      select.add(new Option(emptyLabel, ""));
      select.disabled = true;
      return "";
    }
    select.disabled = false;
    for (const [value, label] of choices) select.add(new Option(label, value));
    select.value = choices.some(([value]) => value === selected) ? selected : choices[0][0];
    return select.value;
  }
  function discard(dirty) {
    return !dirty || confirm("Discard unsaved changes?");
  }
  function gameList() {
    matchingGames = gameTitles(context.getLibrary(), {
      query: el("game-search").value, year: el("game-year").value,
      result: el("game-result").value, favorite: el("game-favorite-filter").checked,
    });
    el("game-count").textContent = `${matchingGames.length} game titles match; counts reflect filtered tables.`;
    const select = el("game-choice");
    options(select, matchingGames.map((item) => [item.name, `${item.name} · ${item.games.length} recorded`]), selectedGame, "No games match these filters");
    if (selectedGame && !matchingGames.some((item) => item.name === selectedGame)) select.selectedIndex = -1;
  }
  function gameDetail() {
    const library = context.getLibrary();
    const item = gameTitles(library).find((game) => game.name === selectedGame);
    const detail = el("game-detail");
    detail.replaceChildren();
    gameDirty = false;
    if (!item) { detail.append(node("p", "subtle", "Choose a game to see its details.")); return; }
    const heading = node("div", "detail-heading");
    heading.append(context.picture(item.name, item.thumbnail), node("h3", "", item.name));
    const favorite = node("button", "secondary", item.favorite ? "Remove favorite" : "Save as favorite");
    favorite.type = "button";
    favorite.addEventListener("click", () => {
      if (!discard(gameDirty)) return;
      save("game-status", () => saveTitleFavorite(context.getDb(), item.name, !item.favorite));
    });
    heading.append(favorite);
    const bga = node("a", "external-link", "Open title on BGA");
    const url = new URL("https://boardgamearena.com/gamepanel");
    url.searchParams.set("game", item.name.normalize("NFKC").toLowerCase().replace(/\s+/g, ""));
    bga.href = url.href; bga.target = "_blank"; bga.rel = "noopener noreferrer";
    heading.append(bga);
    detail.append(heading, node("p", "", `${item.games.length} recorded plays · ${item.wins} wins · ${item.losses} losses · ${item.draws} draws · ${item.winRate}% of ${item.completed} completed`));
    const months = new Map(), people = new Map();
    for (const game of item.games) {
      if (game.playDate) {
        const month = game.playDate.slice(0, 7);
        const summary = months.get(month) || { plays: 0, wins: 0, ranks: [] };
        summary.plays++; if (game.result === "win") summary.wins++;
        if (game.rankingChange != null) summary.ranks.push(game.rankingChange);
        months.set(month, summary);
      }
      for (const player of game.players) {
        if (player.playerId === library.profile?.playerId) continue;
        const person = people.get(player.playerId) || { name: player.playerName, count: 0 };
        person.count++;
        people.set(player.playerId, person);
      }
    }
    if (months.size) {
      detail.append(node("h4", "", "Monthly plays and ranking"));
      detail.append(table(["Month", "Plays", "Wins", "Average ranking change"], [...months].sort(([a], [b]) => b.localeCompare(a)).map(([month, value]) => [
        month, value.plays, value.wins, value.ranks.length ? Math.round(value.ranks.reduce((a, b) => a + b, 0) * 10 / value.ranks.length) / 10 : "—",
      ])));
    }
    if (people.size) {
      detail.append(node("h4", "", "Frequent opponents"));
      detail.append(table(["Opponent", "Shared tables"], [...people.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map((person) => [person.name, person.count])));
    }
    const label = node("label", "", "Match details");
    label.htmlFor = "match-choice";
    const select = node("select");
    select.id = "match-choice";
    selectedTable = options(select, item.games.map((game) => [game.tableId, `${date(game.playDate)} · table ${game.tableId} · ${game.result}`]), selectedTable, "");
    detail.append(label, select);
    const match = node("div");
    detail.append(match);
    function renderMatch() {
      const game = item.games.find((row) => row.tableId === selectedTable);
      match.replaceChildren(node("p", "match-summary", `${game.gameName} · ${game.result} · ${game.position || "Position not recorded"} · Table ${game.tableId} · Score ${game.score ?? "—"}`));
      match.append(table(["Player", "Placement", "Score"], game.players.map((player) => [player.playerName, player.placementLabel || "Not recorded", player.score])));
      const form = node("form");
      const noteLabel = node("label", "", "Private match note");
      noteLabel.htmlFor = "game-note";
      const note = node("textarea");
      note.id = "game-note"; note.rows = 4; note.value = game.notes || "";
      note.addEventListener("input", () => { gameDirty = note.value !== (game.notes || ""); });
      const submit = node("button", "", "Save match note");
      submit.type = "submit";
      form.append(noteLabel, note, submit);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        save("game-status", () => saveGameNote(context.getDb(), game.tableId, note.value));
      });
      match.append(form);
    }
    select.addEventListener("change", () => {
      if (!discard(gameDirty)) { select.value = selectedTable; return; }
      selectedTable = select.value; gameDirty = false; renderMatch();
    });
    renderMatch();
  }
  function opponentList() {
    matchingOpponents = opponents(context.getLibrary(), {
      query: el("opponent-search").value, tag: el("opponent-tag-filter").value,
      favorite: el("opponent-favorite-filter").checked,
    });
    el("opponent-count").textContent = `${matchingOpponents.length} opponents match.`;
    const select = el("opponent-choice");
    options(select, matchingOpponents.map((item) => [item.id, `${item.name} (${item.id}) · ${item.sharedGames} games`]), selectedOpponent, "No opponents match these filters");
    if (selectedOpponent && !matchingOpponents.some((item) => item.id === selectedOpponent)) select.selectedIndex = -1;
  }
  function opponentDetail() {
    const library = context.getLibrary();
    const item = opponents(library).find((player) => player.id === selectedOpponent);
    const detail = el("opponent-detail");
    detail.replaceChildren();
    opponentDirty = false;
    if (!item) { detail.append(node("p", "subtle", "Choose an opponent to see their details.")); return; }
    const heading = node("div", "detail-heading");
    heading.append(context.picture(item.name, library.playerAvatars?.[item.id], "avatar"), node("h3", "", item.name));
    detail.append(heading, node("p", "", `${item.sharedGames} shared games · ${item.games.length} recorded tables · ${item.wins} wins · ${item.winRate}% of ${item.completed} completed`),
      node("p", "subtle", `Most played together: ${item.favoriteGame || "—"} · Their BGA wins: ${item.opponentWins} · Last played: ${date(item.games[0]?.playDate)}`));
    detail.append(node("h4", "", "Interaction timeline"));
    detail.append(table(["Date", "Game", "Table", "Your result", "Position", "Score"], item.games.map((game) => [
      date(game.playDate), game.gameName, game.tableId, game.result, game.position, game.score,
    ])));
    const form = node("form");
    form.innerHTML = `<label for="opponent-note">Private player note</label><textarea id="opponent-note" rows="4"></textarea>
      <label for="opponent-tags">Private tags</label><input id="opponent-tags" type="text" placeholder="Tournament, local league">
      <p class="subtle">Separate tags with commas. A player can have multiple tags.</p>
      <label class="check"><input id="opponent-favorite" type="checkbox"> Favorite opponent</label>
      <button type="submit">Save opponent</button>`;
    const note = form.querySelector("#opponent-note"), tags = form.querySelector("#opponent-tags"), favorite = form.querySelector("#opponent-favorite");
    note.value = item.notes; tags.value = item.tags.join(", "); favorite.checked = item.favorite;
    form.addEventListener("input", () => {
      opponentDirty = note.value !== item.notes || tags.value !== item.tags.join(", ") || favorite.checked !== item.favorite;
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      save("opponent-status", () => saveOpponent(context.getDb(), item.id, { notes: note.value, tags: tags.value.split(","), isFavorite: favorite.checked }));
    });
    detail.append(form);
  }
  function render() {
    const library = context.getLibrary();
    const year = el("game-year").value;
    const years = [...new Set(library.games.flatMap((game) => game.playDate ? [game.playDate.slice(0, 4)] : []))].sort().reverse();
    options(el("game-year"), [["", "All"], ...years.map((value) => [value, value])], year, "");
    const tag = el("opponent-tag-filter").value;
    const tags = [...new Set(opponents(library).flatMap((opponent) => opponent.tags))].sort((a, b) => a.localeCompare(b));
    options(el("opponent-tag-filter"), [["", "All tags"], ...tags.map((value) => [value, value])], tag, "");
    gameList(); opponentList();
    selectedGame ||= el("game-choice").value;
    selectedOpponent ||= el("opponent-choice").value;
    el("game-choice").value = selectedGame;
    el("opponent-choice").value = selectedOpponent;
    gameDetail(); opponentDetail();
  }
  for (const id of ["game-search", "game-year", "game-result", "game-favorite-filter"]) el(id).addEventListener("input", gameList);
  for (const id of ["opponent-search", "opponent-tag-filter", "opponent-favorite-filter"]) el(id).addEventListener("input", opponentList);
  el("game-choice").addEventListener("change", (event) => {
    if (!discard(gameDirty)) { event.target.value = selectedGame; return; }
    selectedGame = event.target.value; selectedTable = ""; gameDetail();
  });
  el("opponent-choice").addEventListener("change", (event) => {
    if (!discard(opponentDirty)) { event.target.value = selectedOpponent; return; }
    selectedOpponent = event.target.value; opponentDetail();
  });
  return { render, hasUnsavedEdits: () => gameDirty || opponentDirty };
}
