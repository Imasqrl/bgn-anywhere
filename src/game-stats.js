const FIRST_MONTH = "2025-06";
const monthOf = (value) => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(value) ? value.slice(0, 7) : null;
const byName = (a, b) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b);

function nextMonth(month) {
  const [year, value] = month.split("-").map(Number);
  return value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, "0")}`;
}

export function monthlyTopGames(library) {
  const counts = new Map();
  for (const game of library.games) {
    const month = monthOf(game.playDate);
    if (!month || month < FIRST_MONTH) continue;
    if (!counts.has(month)) counts.set(month, new Map());
    const titles = counts.get(month);
    titles.set(game.gameName, (titles.get(game.gameName) || 0) + 1);
  }
  const datedMonths = [...counts.keys()].sort();
  if (!datedMonths.length) return [];
  const months = [];
  for (let month = datedMonths[0]; month <= datedMonths.at(-1); month = nextMonth(month)) {
    const titles = counts.get(month) || new Map();
    const games = [...titles].map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || byName(a.name, b.name)).slice(0, 2);
    months.push({ month, games });
    if (month === datedMonths.at(-1)) break;
  }
  return months;
}

export function rivalYears(library) {
  return [...new Set(library.games.map((game) => monthOf(game.playDate)?.slice(0, 4)).filter(Boolean))].sort().reverse();
}

export function monthlyTopRivals(library, year) {
  const months = Array.from({ length: 12 }, (_, index) => ({
    month: `${year}-${String(index + 1).padStart(2, "0")}`, players: new Map(),
  }));
  const games = [...library.games].sort((a, b) =>
    (b.playDate || "").localeCompare(a.playDate || "") || String(b.tableId).localeCompare(String(a.tableId)));
  for (const game of games) {
    const month = monthOf(game.playDate);
    if (!month || month.slice(0, 4) !== year) continue;
    const players = months[Number(month.slice(5)) - 1].players;
    const seen = new Set();
    for (const player of game.players) {
      if (!player.playerId || player.playerId === library.profile?.playerId || seen.has(player.playerId)) continue;
      seen.add(player.playerId);
      if (!players.has(player.playerId)) players.set(player.playerId, { id: player.playerId, name: player.playerName || player.playerId, count: 0 });
      players.get(player.playerId).count++;
    }
  }
  return months.map(({ month, players }) => ({
    month,
    rivals: [...players.values()].sort((a, b) => b.count - a.count || byName(a.name, b.name) || a.id.localeCompare(b.id)).slice(0, 3),
  }));
}
