import { mostPlayedGame } from "./explorers.js";

export function summarize(library) {
  const games = [...library.games].sort((a, b) => (b.playDate || "").localeCompare(a.playDate || ""));
  const wins = games.filter((game) => game.result === "win").length;
  const completed = games.filter((game) => ["win", "loss", "draw"].includes(game.result)).length;
  const months = new Map(), titles = new Map(), opponents = new Map();
  for (const game of games) {
    if (game.playDate) {
      const month = game.playDate.slice(0, 7);
      months.set(month, (months.get(month) || 0) + 1);
    }
    const title = titles.get(game.gameName) || { name: game.gameName, count: 0, thumbnail: null };
    title.count++;
    title.thumbnail ||= game.thumbnailAssetKey || null;
    titles.set(game.gameName, title);
    for (const player of game.players) {
      if (player.playerId === library.profile?.playerId) continue;
      const opponent = opponents.get(player.playerId) || { id: player.playerId, name: player.playerName, count: 0, wins: 0, games: [] };
      opponent.count++;
      opponent.games.push(game);
      if (game.result === "win") opponent.wins++;
      opponents.set(player.playerId, opponent);
    }
  }
  const gameStats = new Map(library.gameStats.map((row) => [row.gameName, row]));
  const playerStats = new Map(library.playerStats.map((row) => [row.playerId, row]));
  const topGames = [...titles.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 6)
    .map((item) => ({ ...item, displayedCount: gameStats.get(item.name)?.gamesPlayed ?? item.count }));
  const topPlayers = [...opponents.values()].map(({ games, ...item }) => ({
    ...item, mostPlayed: mostPlayedGame(games), displayedCount: playerStats.get(item.id)?.gamesPlayed ?? item.count,
    opponentWins: playerStats.get(item.id)?.wins ?? 0,
  })).sort((a, b) => b.displayedCount - a.displayedCount || a.name.toLowerCase().localeCompare(b.name.toLowerCase())).slice(0, 7);
  return {
    games: games.length, wins, completed, winRate: completed ? Math.round((wins * 1000) / completed) / 10 : 0,
    titles: titles.size, opponents: opponents.size,
    months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count })),
    topGames, topPlayers, recent: games.slice(0, 7),
  };
}
