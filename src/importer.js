import { parseDocument } from "htmlparser2";
import { selectAll, selectOne } from "css-select";

function text(node) {
  if (!node) return "";
  const parts = [];
  function walk(current) {
    if (current.type === "text") {
      const value = current.data.trim();
      if (value) parts.push(value);
    } else if (current.type !== "script" && current.type !== "style") {
      for (const child of current.children || []) walk(child);
    }
  }
  walk(node);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function queryValue(url, key) {
  try { return new URL(url, "https://boardgamearena.com").searchParams.get(key); }
  catch { return null; }
}

export function assetName(reference) {
  if (!reference) return null;
  const clean = reference.split(/[?#]/, 1)[0].replaceAll("\\", "/");
  let name = clean.slice(clean.lastIndexOf("/") + 1);
  try { name = decodeURIComponent(name); } catch { /* Keep the original filename. */ }
  return name || null;
}

function bestImage(image) {
  if (!image) return null;
  const attributes = image.attribs || {};
  const candidates = (attributes.srcset || "").split(",").map((candidate) => {
    const parts = candidate.trim().split(/\s+/);
    const descriptor = /^([\d.]+)(w|x)$/.exec(parts[1] || "");
    return { value: parts[0], priority: descriptor ? Number(descriptor[1]) * (descriptor[2] === "x" ? 10000 : 1) : 0 };
  }).filter((candidate) => candidate.value);
  for (const attr of ["data-original", "data-src", "src"]) {
    if (attributes[attr]) candidates.push({ value: attributes[attr], priority: 0 });
  }
  candidates.sort((a, b) => b.priority - a.priority || b.value.localeCompare(a.value));
  return assetName(candidates[0]?.value);
}

function number(value) {
  const match = /-?\d+(?:\.\d+)?/.exec((value || "").replaceAll(",", ""));
  return match ? Number(match[0]) : null;
}

function placement(value) {
  const match = /(\d+)(?:st|nd|rd|th)/i.exec(value);
  return match ? Number(match[1]) : value.toLowerCase() === "winner" ? 1 : null;
}

function date(value, exportDate) {
  const raw = value.trim();
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: at (\d{1,2}):(\d{2}))?$/.exec(raw);
  let year, month, day, hour, minute;
  if (match) {
    [, month, day, year, hour = "0", minute = "0"] = match;
  } else {
    const today = /^today\s+at\s+(\d{1,2}):(\d{2})/i.exec(raw);
    if (!today || !/^\d{4}-\d{2}-\d{2}$/.test(exportDate || "")) return null;
    [year, month, day] = exportDate.split("-");
    [, hour, minute] = today;
  }
  const values = [year, month, day, hour, minute].map(Number);
  const [y, m, d, h, min] = values;
  const check = new Date(Date.UTC(y, m - 1, d, h, min));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d || h > 23 || min > 59) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function parseExport(html, exportDate) {
  const doc = parseDocument(html, { decodeEntities: true });
  const profileMatch = /gamestats\?player=(\d+)/.exec(html);
  let profileId = profileMatch?.[1] || null;
  const title = selectOne('meta[property="og:title"]', doc)?.attribs?.content || "";
  const titleMatch = /^(.+?)'s\s+(?:Board Game Profile|statistics)/i.exec(title);
  let profileLink = profileId ? selectOne(`a[href*="/player?id=${profileId}"]`, doc) : null;
  if (!profileId) {
    profileLink = selectOne('a[href*="/player?id="]', doc);
    profileId = queryValue(profileLink?.attribs?.href, "id");
  }
  if (!profileId) throw new Error("Could not identify the BGA profile in this export.");
  const profileName = titleMatch?.[1]?.trim() || text(profileLink) || "Player";
  const ownImage = selectAll("img", doc).find((image) => assetName(image.attribs?.src)?.startsWith(`${profileId}_`));

  const games = [];
  const seen = new Set();
  let relativeDates = 0;
  for (const row of selectAll("tr", doc)) {
    const link = selectOne('a.table_name[href*="table="]', row);
    const tableId = queryValue(link?.attribs?.href, "table");
    const cells = (row.children || []).filter((child) => child.type === "tag" && child.name === "td");
    if (!tableId || seen.has(tableId) || cells.length < 3) continue;
    seen.add(tableId);
    const players = [];
    for (const entry of selectAll(".simple-score-entry", row)) {
      const playerLink = selectOne('a[href*="/player?id="]', entry);
      const playerId = queryValue(playerLink?.attribs?.href, "id");
      if (!playerId) continue;
      const label = text(selectOne(".rank", entry));
      players.push({
        playerId, playerName: text(playerLink), profileUrl: playerLink.attribs.href,
        placement: placement(label), placementLabel: label || null,
        score: number(text(selectOne(".score", entry))),
      });
    }
    const own = players.find((player) => player.playerId === profileId);
    if (!own) continue;
    const rawDate = text(selectOne(".smalltext", cells[1])) || text(cells[1]);
    if (/^today\b/i.test(rawDate)) relativeDates++;
    const smallTexts = cells[3] ? selectAll(".smalltext", cells[3]).map(text) : [];
    const rankText = smallTexts.find((item) => /^-?\d+(?:\.\d+)?$/.test(item));
    const notes = [...new Set(smallTexts.filter((item) => item && item !== rankText))];
    const tiedFirst = /^\d+(?:st|nd|rd|th)/i.test(own.placementLabel || "") &&
      own.placement === 1 && players.some((player) => player !== own && player.placement === 1);
    let result = "unknown";
    if (notes.some((note) => note.toLowerCase().includes("table abandoned"))) result = "abandoned";
    else if (own.placementLabel === "Winner") result = "win";
    else if (own.placementLabel === "Loser") result = "loss";
    else if (own.placement !== null) result = tiedFirst ? "draw" : own.placement === 1 ? "win" : "loss";
    games.push({
      tableId, gameName: text(link), gameUrl: link.attribs.href,
      gameThumbnail: bestImage(selectOne("img.game_icon", row)),
      playDate: date(rawDate, exportDate), result, position: own.placementLabel,
      rankingChange: number(rankText), score: own.score, notes: notes.join("; ") || null,
      isFavorite: false, players,
    });
  }
  if (!games.length) throw new Error("No BGA game-history rows were found in this HTML file.");
  const gameStats = selectAll("#stats_by_games .stats_by_game", doc).flatMap((item) => {
    const link = selectOne("a.gamename", item);
    const count = /([\d,]+)\s+games?/i.exec(text(item));
    return link ? [{ gameName: text(link), gamesPlayed: count ? Number(count[1].replaceAll(",", "")) : 0 }] : [];
  });
  const playerStats = selectAll("#stats_by_opponents .stats_by_opp", doc).flatMap((item) => {
    const link = selectOne('a[href*="/player?id="]', item);
    const playerId = queryValue(link?.attribs?.href, "id");
    const count = /([\d,]+)\s+wins?\s+in\s+([\d,]+)\s+games?/i.exec(text(item));
    return playerId ? [{
      playerId, playerName: text(link),
      wins: count ? Number(count[1].replaceAll(",", "")) : 0,
      gamesPlayed: count ? Number(count[2].replaceAll(",", "")) : 0,
    }] : [];
  });
  return { profile: { playerId: profileId, playerName: profileName, avatar: assetName(ownImage?.attribs?.src) }, games, gameStats, playerStats, relativeDates };
}
