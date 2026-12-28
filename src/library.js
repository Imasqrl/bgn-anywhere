export function emptyLibrary() {
  return { version: 1, profile: null, games: [], gameStats: [], playerStats: [], assets: {}, playerAvatars: {}, opponentEdits: {}, titleFavorites: {}, revision: 0 };
}

export function mergeImport(library, parsed, assets = {}) {
  if (library.profile && library.profile.playerId !== parsed.profile.playerId) {
    throw new Error("This export belongs to a different BGA profile. Your existing library was not changed.");
  }
  const known = new Set(library.games.map((game) => game.tableId));
  const gameImages = new Map(parsed.games.flatMap((game) => {
    const key = assets[game.gameThumbnail]?.key;
    return key ? [[game.tableId, key]] : [];
  }));
  const favorites = { ...library.titleFavorites };
  for (const game of library.games) {
    if (!Object.hasOwn(favorites, game.gameName) && game.isFavorite) favorites[game.gameName] = true;
  }
  const additions = parsed.games.filter((game) => !known.has(game.tableId)).map((game) => ({
    ...game, isFavorite: Object.hasOwn(favorites, game.gameName) ? favorites[game.gameName] : game.isFavorite,
    thumbnailAssetKey: gameImages.get(game.tableId) || null,
  }));
  const mergeStats = (old, incoming, key) => {
    const rows = new Map(old.map((item) => [item[key], item]));
    for (const item of incoming) rows.set(item[key], item);
    return [...rows.values()];
  };
  const mergedAssets = { ...library.assets };
  for (const asset of Object.values(assets)) {
    if (asset.key) mergedAssets[asset.key] = { blob: asset.blob, pixels: asset.pixels };
  }
  const playerAvatars = { ...library.playerAvatars };
  const playerIds = new Set(parsed.games.flatMap((game) => game.players.map((player) => player.playerId)));
  for (const [name, asset] of Object.entries(assets)) {
    for (const playerId of playerIds) {
      if (name.startsWith(`${playerId}_`) && asset.key) {
        playerAvatars[playerId] = asset.key;
        break;
      }
    }
  }
  return {
    library: {
      ...library,
      profile: { ...parsed.profile, avatar: parsed.profile.avatar || library.profile?.avatar || null },
      games: [...library.games.map((game) => gameImages.has(game.tableId)
        ? { ...game, thumbnailAssetKey: gameImages.get(game.tableId) } : game), ...additions],
      gameStats: mergeStats(library.gameStats, parsed.gameStats, "gameName"),
      playerStats: mergeStats(library.playerStats, parsed.playerStats, "playerId"),
      assets: mergedAssets,
      playerAvatars,
      titleFavorites: favorites,
      revision: (library.revision || 0) + 1,
    },
    added: additions.length,
    duplicates: parsed.games.length - additions.length,
  };
}

export function updateLibrary(db, change) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("library", "readwrite");
    const store = transaction.objectStore("library");
    const request = store.get("current");
    let updated, failure;
    request.onsuccess = () => {
      try {
        const current = request.result || emptyLibrary();
        updated = change(current);
        updated.revision = (current.revision || 0) + 1;
        store.put(updated, "current");
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(updated);
    transaction.onabort = () => reject(failure || transaction.error || new Error("Changes were not saved."));
  });
}

export function saveGameNote(db, tableId, notes) {
  return updateLibrary(db, (library) => {
    if (!library.games.some((game) => game.tableId === tableId)) throw new Error("That match no longer exists.");
    return { ...library, games: library.games.map((game) => game.tableId === tableId ? { ...game, notes } : game) };
  });
}

export function saveTitleFavorite(db, title, favorite) {
  return updateLibrary(db, (library) => {
    if (!library.games.some((game) => game.gameName === title)) throw new Error("That game no longer exists.");
    return {
      ...library,
      titleFavorites: { ...library.titleFavorites, [title]: favorite },
      games: library.games.map((game) => game.gameName === title ? { ...game, isFavorite: favorite } : game),
    };
  });
}

export function saveOpponent(db, playerId, edits) {
  return updateLibrary(db, (library) => {
    if (!library.games.some((game) => game.players.some((player) => player.playerId === playerId)) ||
        playerId === library.profile?.playerId) throw new Error("That opponent no longer exists.");
    const seen = new Set();
    const tags = edits.tags.map((tag) => tag.trim()).filter((tag) => {
      const key = tag.toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return {
      ...library,
      opponentEdits: {
        ...library.opponentEdits,
        [playerId]: { ...library.opponentEdits?.[playerId], notes: edits.notes, tags, isFavorite: edits.isFavorite },
      },
    };
  });
}

function changeSync(db, change) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("library", "readwrite");
    const store = transaction.objectStore("library");
    const request = store.get("current");
    let value, failure;
    request.onsuccess = () => {
      try {
        value = change(request.result || emptyLibrary());
        store.put(value, "current");
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () => reject(failure || transaction.error || new Error("Sync state was not saved."));
  });
}

export function syncMetadata(db, captured, id, accountId) {
  return changeSync(db, (current) => {
    if ((current.sync?.base || null) !== (captured.sync?.base || null) ||
        (current.sync?.accountId || null) !== (captured.sync?.accountId || null)) {
      throw new Error("Sync state changed locally; a snapshot may have been uploaded. Nothing was overwritten; check OneDrive before retrying.");
    }
    return { ...current, sync: { base: id, accountId, syncedRevision: captured.revision || 0, syncedAt: new Date().toISOString() } };
  });
}

export function restoreSyncedLibrary(db, captured, restored, id, accountId) {
  return changeSync(db, (current) => {
    if ((current.revision || 0) !== (captured.revision || 0) ||
        (current.sync?.base || null) !== (captured.sync?.base || null)) {
      throw new Error("This browser changed during the download. The local library was not replaced.");
    }
    const revision = (current.revision || 0) + 1;
    return { ...restored, revision, sync: { base: id, accountId, syncedRevision: revision, syncedAt: new Date().toISOString() } };
  });
}

export function openLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("bgn-anywhere", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("library");
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Browser storage is blocked by another open tab."));
    request.onsuccess = () => resolve(request.result);
  });
}

export function readLibrary(db) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("library", "readonly");
    const request = transaction.objectStore("library").get("current");
    let value;
    request.onsuccess = () => { value = request.result || emptyLibrary(); };
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () => reject(transaction.error || new Error("Could not read the library."));
  });
}

export function commitImport(db, parsed, assets) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("library", "readwrite");
    const store = transaction.objectStore("library");
    const request = store.get("current");
    let result;
    let failure;
    request.onsuccess = () => {
      try {
        result = mergeImport(request.result || emptyLibrary(), parsed, assets);
        store.put(result.library, "current");
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure || transaction.error || new Error("Import was not saved."));
  });
}
