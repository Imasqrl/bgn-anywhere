const recentFirst = (a, b) => (b.playDate || "").localeCompare(a.playDate || "") || b.tableId.localeCompare(a.tableId);
const folded = (value) => String(value || "").toLocaleLowerCase();
const favoriteFor = (library, title, fallback) => Object.hasOwn(library.titleFavorites || {}, title) ? library.titleFavorites[title] : fallback;

export function mostPlayedGame(games) {
  const counts = new Map();
  for (const game of games) counts.set(game.gameName, (counts.get(game.gameName) || 0) + 1);
  const [name, count] = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || [];
  return name === undefined ? null : { name, count };
}

export function gameTitles(library, filters = {}) {
  const query = folded(filters.query?.trim());
  const groups = new Map();
  for (const game of library.games) {
    if (query && !folded(game.gameName).includes(query) && !folded(game.tableId).includes(query)) continue;
    if (filters.year && !game.playDate?.startsWith(filters.year)) continue;
    if (filters.result && game.result !== filters.result) continue;
    if (filters.favorite && !favoriteFor(library, game.gameName, game.isFavorite)) continue;
    if (!groups.has(game.gameName)) groups.set(game.gameName, []);
    groups.get(game.gameName).push(game);
  }
  return [...groups].map(([name, games]) => {
    games.sort(recentFirst);
    const wins = games.filter((game) => game.result === "win").length;
    const losses = games.filter((game) => game.result === "loss").length;
    const draws = games.filter((game) => game.result === "draw").length;
    const completed = wins + losses + draws;
    return {
      name, games, wins, losses, draws, completed,
      winRate: completed ? Math.round(wins * 1000 / completed) / 10 : 0,
      favorite: favoriteFor(library, name, games.some((game) => game.isFavorite)),
      thumbnail: games.find((game) => game.thumbnailAssetKey)?.thumbnailAssetKey || null,
    };
  }).sort((a, b) => b.games.length - a.games.length || a.name.localeCompare(b.name));
}

export function opponents(library, filters = {}) {
  const found = new Map();
  for (const game of [...library.games].sort(recentFirst)) {
    for (const player of game.players) {
      if (player.playerId === library.profile?.playerId) continue;
      if (!found.has(player.playerId)) found.set(player.playerId, { id: player.playerId, name: player.playerName, games: [] });
      found.get(player.playerId).games.push(game);
    }
  }
  const stats = new Map(library.playerStats.map((row) => [row.playerId, row]));
  const query = folded(filters.query?.trim());
  return [...found.values()].map((item) => {
    const edit = library.opponentEdits?.[item.id] || {};
    const wins = item.games.filter((game) => game.result === "win").length;
    const completed = item.games.filter((game) => ["win", "loss", "draw"].includes(game.result)).length;
    const source = stats.get(item.id);
    return {
      ...item, notes: edit.notes || "", tags: edit.tags || [], favorite: !!edit.isFavorite,
      wins, completed, winRate: completed ? Math.round(wins * 1000 / completed) / 10 : 0,
      sharedGames: source?.gamesPlayed ?? item.games.length, opponentWins: source?.wins ?? 0,
      favoriteGame: mostPlayedGame(item.games)?.name || null,
    };
  }).filter((item) =>
    (!query || folded(item.name).includes(query) || folded(item.id).includes(query)) &&
    (!filters.tag || item.tags.some((tag) => folded(tag) === folded(filters.tag))) &&
    (!filters.favorite || item.favorite)
  ).sort((a, b) => b.sharedGames - a.sharedGames || a.name.localeCompare(b.name));
}
