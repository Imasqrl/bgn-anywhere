const MAX_SNAPSHOT = 300 * 1024 * 1024;
const types = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const optionalString = (value) => value == null || typeof value === "string";

function encode(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function decode(data) {
  if (typeof data !== "string" || data.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
    throw new Error("The snapshot contains invalid image data.");
  }
  const binary = atob(data);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export async function makeSnapshot(library, id, parent) {
  const assets = {};
  for (const [name, asset] of Object.entries(library.assets || {})) {
    if (!(asset.blob instanceof Blob) || !types.has(asset.blob.type)) throw new Error("The library contains an unsupported image.");
    assets[name] = { type: asset.blob.type, pixels: asset.pixels, data: encode(new Uint8Array(await asset.blob.arrayBuffer())) };
  }
  const { sync, ...data } = library;
  const blob = new Blob([JSON.stringify({ format: "bgn-anywhere-library", version: 1, id, parent, library: { ...data, assets } })], { type: "application/json" });
  if (blob.size > MAX_SNAPSHOT) throw new Error("The library snapshot exceeds the 300 MB sync limit; nothing was uploaded.");
  return blob;
}

export async function readSnapshot(blob, id, parent) {
  if (blob.size > MAX_SNAPSHOT) throw new Error("The OneDrive snapshot exceeds the 300 MB sync limit.");
  let snapshot;
  try { snapshot = JSON.parse(await blob.text()); }
  catch { throw new Error("The OneDrive snapshot is not valid JSON."); }
  const library = snapshot?.library;
  if (snapshot?.format !== "bgn-anywhere-library" || snapshot.version !== 1 || snapshot.id !== id || snapshot.parent !== parent ||
      !object(library) || library.version !== 1 || !object(library.profile) || typeof library.profile.playerId !== "string" ||
      typeof library.profile.playerName !== "string" ||
      !Array.isArray(library.games) || !Array.isArray(library.gameStats) || !Array.isArray(library.playerStats) ||
      !object(library.assets) || (library.revision != null && (!Number.isSafeInteger(library.revision) || library.revision < 0)) ||
      (library.playerAvatars != null && (!object(library.playerAvatars) || Object.values(library.playerAvatars).some((value) => typeof value !== "string"))) ||
      (library.titleFavorites != null && (!object(library.titleFavorites) || Object.values(library.titleFavorites).some((value) => typeof value !== "boolean"))) ||
      (library.opponentEdits != null && (!object(library.opponentEdits) || Object.values(library.opponentEdits).some((edit) =>
        !object(edit) || !optionalString(edit.notes) || (edit.isFavorite != null && typeof edit.isFavorite !== "boolean") ||
        (edit.tags != null && (!Array.isArray(edit.tags) || edit.tags.some((tag) => typeof tag !== "string"))))))) {
    throw new Error("The OneDrive snapshot has an unsupported or invalid library format.");
  }
  for (const game of library.games) {
    if (!object(game) || typeof game.tableId !== "string" || typeof game.gameName !== "string" ||
        !optionalString(game.playDate) || !optionalString(game.notes) || !optionalString(game.thumbnailAssetKey) ||
        (game.isFavorite != null && typeof game.isFavorite !== "boolean") || !Array.isArray(game.players) ||
        game.players.some((player) => !object(player) || typeof player.playerId !== "string" || typeof player.playerName !== "string")) {
      throw new Error("The OneDrive snapshot has an invalid game record.");
    }
  }
  if (library.gameStats.some((row) => !object(row) || typeof row.gameName !== "string") ||
      library.playerStats.some((row) => !object(row) || typeof row.playerId !== "string")) {
    throw new Error("The OneDrive snapshot has invalid summary records.");
  }
  const assets = {};
  for (const [name, asset] of Object.entries(library.assets)) {
    if (!asset || !types.has(asset.type) || !Number.isSafeInteger(asset.pixels) || asset.pixels <= 0 ||
        typeof asset.data !== "string" || asset.data.length > 14 * 1024 * 1024) {
      throw new Error("The OneDrive snapshot has an invalid image.");
    }
    Object.defineProperty(assets, name, { value: { blob: new Blob([decode(asset.data)], { type: asset.type }), pixels: asset.pixels }, enumerable: true, writable: true, configurable: true });
  }
  return { ...library, assets };
}
