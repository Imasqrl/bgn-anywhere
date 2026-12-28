import { parseExport } from "./importer.js";
import { commitImport, openLibrary, readLibrary } from "./library.js";
import { readMediaZip } from "./media.js";
import { summarize } from "./overview.js";
import { setupExplorers } from "./explorers-ui.js";
import { setupGameStats } from "./game-stats-ui.js";
import { PublicClientApplication, InteractionRequiredAuthError } from "@azure/msal-browser";
import { createGraphClient } from "./graph.js";
import { syncIndicator, syncLibrary } from "./sync.js";
import "./style.css";

document.querySelector("#app").innerHTML = `
  <header class="masthead">
    <div><p class="eyebrow">BOARD GAME NAVIGATOR ANYWHERE</p><h1>Your game nights, in one place.</h1>
      <p>A little museum of every match, every rival, and every comeback.</p></div>
    <span class="badge">Overview</span>
  </header>
  <main>
    <div class="notice"><strong>Private library.</strong> History, notes and images are stored in this browser.
      OneDrive sync is manual and optional; clearing browser site data can erase the local library.
      Existing SQLite database and Excel artwork migration are not connected. Keep your original files.</div>
    <nav class="navigation" aria-label="Pages">
      <button type="button" data-page="overview-page" aria-current="page">Overview</button>
      <button type="button" data-page="stats-page">Game Stats</button>
      <button type="button" data-page="game-page">Game Explorer</button>
      <button type="button" data-page="opponent-page">Opponent Explorer</button>
    </nav>
    <p id="sync-indicator" class="subtle" role="status" aria-live="polite">Loading sync status…</p>
    <div id="overview-page">
    <section aria-labelledby="metrics-title"><h2 id="metrics-title" class="sr-only">Your library</h2><div id="metrics" class="metrics"></div></section>
    <div id="empty" class="notice">Your museum is waiting for its first game. Import a Board Game Arena HTML history export below.</div>
    <div id="overview" hidden>
      <div class="grid">
        <section class="card"><h2>Games across the years</h2><p class="subtle">Monthly recorded tables</p><div class="month-row column-header"><span>Month</span><span></span><span class="count-value">Tables</span></div><div id="months"></div></section>
        <section class="card"><h2>Most played</h2><p class="subtle">BGA totals when available</p><div class="column-header count-header">Plays</div><div id="games"></div></section>
        <section class="card"><h2>Your regulars</h2><p class="subtle">Players who share the most tables with you</p><div id="players"></div></section>
        <section class="card"><h2>From the table</h2><p class="subtle">Most recent recorded tables</p><div id="recent"></div></section>
      </div>
    </div>
    <section class="card import" aria-labelledby="import-title">
      <h2 id="import-title">Bring your game history home</h2>
      <p>Import a saved BGA history HTML file. Re-imports add new table IDs and preserve existing records.</p>
      <p>For accurate images, choose the ZIP made from the <strong>matching</strong> saved HTML file’s adjacent <code>_files</code> folder. Different exports can reuse image filenames for different games.</p>
      <p class="subtle">Older filename-only images are hidden until you re-import their matching HTML and image ZIP. Your existing game history is kept.</p>
      <form id="import-form">
        <label for="html-file">BGA game-history HTML</label>
        <input id="html-file" type="file" accept=".html,.htm,text/html" required>
        <label for="zip-file">Cached images ZIP <span class="subtle">(optional)</span></label>
        <input id="zip-file" type="file" accept=".zip,application/zip">
        <label for="export-date">Date the HTML was saved</label>
        <input id="export-date" type="date" required>
        <p class="subtle">Used only for dates shown as “Today” in the saved page. Check this date before importing.</p>
        <button id="import-button" type="submit">Import history</button>
      </form>
      <p id="status" role="status" aria-live="polite">Ready to import.</p>
    </section>
    </div>
    <section id="stats-page" hidden></section>
    <section id="game-page" hidden></section>
    <section id="opponent-page" hidden></section>
    <section class="card import" aria-labelledby="sync-title">
      <h2 id="sync-title">Private OneDrive sync</h2>
      <p>Sync manually to your OneDrive app folder. Previous snapshots are retained; conflicting changes stop sync rather than overwrite either copy.</p>
      <p class="subtle">Register this exact Single-page application redirect URI in Entra: <code id="redirect-uri"></code></p>
      <div class="navigation">
        <button id="sign-in" type="button" disabled>Sign in with Microsoft</button>
        <button id="sync-button" type="button" disabled>Sync library</button>
        <button id="sign-out" class="secondary" type="button" disabled>Sign out</button>
      </div>
      <p id="sync-account">Not signed in.</p>
      <p id="sync-status" role="status" aria-live="polite">Initializing Microsoft sign-in…</p>
    </section>
  </main>`;

const el = (id) => document.getElementById(id);
let db;
let library;
let urls = [];
let busy = false;
let explorers;
let gameStats;
let account = null, authReady = false;
const redirectUri = new URL(import.meta.env.BASE_URL, window.location.href).href;
const scopes = ["Files.ReadWrite.AppFolder"];
const auth = new PublicClientApplication({
  auth: { clientId: "9b74e1ce-026a-4f7c-9f98-87194727f78b", authority: "https://login.microsoftonline.com/consumers", redirectUri },
  cache: { cacheLocation: "sessionStorage" },
});
el("redirect-uri").textContent = redirectUri;

function controls() {
  for (const id of ["overview-page", "stats-page", "game-page", "opponent-page"]) el(id).inert = busy;
  document.querySelector("nav").inert = busy;
  el("sign-in").disabled = busy || !authReady || !!account;
  el("sign-out").disabled = busy || !authReady || !account;
  el("sync-button").disabled = busy || !authReady || !account || !db;
}
function beginBusy() {
  if (busy) return false;
  busy = true; controls(); return true;
}
function endBusy() {
  busy = false; controls();
}
function syncStatus(message, error = false) {
  el("sync-status").textContent = message;
  el("sync-status").className = error ? "error" : "success";
}
function allowDiscard() {
  return !explorers?.hasUnsavedEdits() || confirm("This action discards unsaved explorer edits. Continue?");
}
const graph = createGraphClient(async () => {
  if (!account) throw new Error("Sign in before syncing.");
  try { return (await auth.acquireTokenSilent({ account, scopes })).accessToken; }
  catch (error) {
    if (error instanceof InteractionRequiredAuthError) throw new Error("Microsoft sign-in needs interaction. Sign out and sign in again, then retry.");
    throw error;
  }
});
el("sign-in").addEventListener("click", async () => {
  if (!allowDiscard() || !beginBusy()) return;
  try { syncStatus("Redirecting to Microsoft sign-in…"); await auth.loginRedirect({ scopes }); }
  catch (error) { syncStatus(`Sign-in failed: ${error.message}`, true); endBusy(); }
});
el("sign-out").addEventListener("click", async () => {
  if (!allowDiscard() || !beginBusy()) return;
  try { syncStatus("Redirecting to Microsoft sign-out…"); await auth.logoutRedirect({ account, postLogoutRedirectUri: redirectUri }); }
  catch (error) { syncStatus(`Sign-out failed: ${error.message}`, true); endBusy(); }
});
el("sync-button").addEventListener("click", async () => {
  if (!allowDiscard() || !beginBusy()) return;
  try {
    syncStatus("Checking OneDrive and syncing…");
    const result = await syncLibrary(db, graph, account.homeAccountId);
    library = result.library;
    render(); explorers.render();
    syncStatus(result.message);
  } catch (error) { syncStatus(`Sync stopped: ${error.message}`, true); }
  finally { endBusy(); }
});

document.querySelectorAll("[data-page]").forEach((button) => button.addEventListener("click", () => {
  for (const page of ["overview-page", "stats-page", "game-page", "opponent-page"]) el(page).hidden = page !== button.dataset.page;
  document.querySelectorAll("[data-page]").forEach((item) => item.removeAttribute("aria-current"));
  button.setAttribute("aria-current", "page");
  document.querySelector(".badge").textContent = button.textContent;
}));

function status(message, error = false) {
  el("status").textContent = message;
  el("status").className = error ? "error" : "success";
}

function node(tag, className, value) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value !== undefined) item.textContent = value;
  return item;
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";
}

function picture(name, assetKey, className = "cover") {
  const asset = assetKey?.startsWith("image:") && library.assets[assetKey];
  if (!asset?.blob) return node("span", `${className} placeholder`, initials(name));
  const image = node("img", className);
  const url = URL.createObjectURL(asset.blob);
  urls.push(url);
  image.src = url;
  image.alt = "";
  return image;
}

function render() {
  for (const url of urls) URL.revokeObjectURL(url);
  urls = [];
  const summary = summarize(library);
  el("sync-indicator").textContent = syncIndicator(library);
  gameStats?.render();
  const heading = document.querySelector("h1");
  heading.textContent = library.profile ? `Your game nights, ${library.profile.playerName}.` : "Your game nights, in one place.";
  const metrics = [
    ["Games played", summary.games, `${summary.titles} distinct titles`],
    ["Victories", summary.wins, `${summary.winRate}% of completed games`],
    ["Games collected", summary.titles, "Unique titles played"],
    ["Rivals met", summary.opponents, "Players in your records"],
  ];
  el("metrics").replaceChildren(...metrics.map(([label, count, detail]) => {
    const card = node("div", "metric");
    card.append(node("span", "subtle", label), node("strong", "metric-value", String(count)), node("span", "subtle", detail));
    return card;
  }));
  el("empty").hidden = !!summary.games;
  el("overview").hidden = !summary.games;
  const maxMonth = Math.max(1, ...summary.months.map((month) => month.count));
  el("months").replaceChildren(...summary.months.map(({ month, count }) => {
    const row = node("div", "month-row");
    const track = node("span", "bar-track");
    const bar = node("span", "bar");
    bar.style.width = `${count / maxMonth * 100}%`;
    track.append(bar);
    row.append(node("span", "month-label", month), track, node("strong", "count-value", String(count)));
    return row;
  }));
  if (!summary.months.length) el("months").append(node("p", "subtle", "No dated tables found."));
  el("games").replaceChildren(...summary.topGames.map((game, index) => {
    const row = node("div", "list-row");
    row.append(node("span", "rank", String(index + 1).padStart(2, "0")), picture(game.name, game.thumbnail),
      node("strong", "grow", game.name), node("strong", "count-value", String(game.displayedCount)));
    return row;
  }));
  el("players").replaceChildren(...summary.topPlayers.map((player) => {
    const row = node("div", "list-row");
    const avatar = library.playerAvatars?.[player.id];
    const detail = node("div", "grow");
    detail.append(node("strong", "", player.name), node("small", "subtle", `${player.wins} recorded wins for you · ${player.opponentWins} opponent wins`));
    if (player.mostPlayed) {
      detail.append(node("small", "subtle", `Most played together: ${player.mostPlayed.name} · ${player.mostPlayed.count} recorded ${player.mostPlayed.count === 1 ? "table" : "tables"}`));
    }
    row.append(picture(player.name, avatar, "avatar"), detail, node("span", "", `${player.displayedCount} tables`));
    return row;
  }));
  el("recent").replaceChildren(...summary.recent.map((game) => {
    const row = node("div", "list-row");
    const detail = node("div", "grow");
    detail.append(node("strong", "", game.gameName), node("small", "subtle", `${game.playDate?.replace("T", " ") || "Date not recorded"} · #${game.tableId}`));
    row.append(picture(game.gameName, game.thumbnailAssetKey), detail, node("span", "result", game.result));
    return row;
  }));
}

function localDate(timestamp) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

el("html-file").addEventListener("change", () => {
  const file = el("html-file").files[0];
  if (file) el("export-date").value = localDate(file.lastModified);
});
el("import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;
  const html = el("html-file").files[0];
  const zip = el("zip-file").files[0];
  if (!html) { status("Choose a BGA HTML file.", true); return; }
  if (explorers?.hasUnsavedEdits() && !confirm("Importing refreshes the explorers and discards unsaved edits. Continue?")) return;
  if (html.size > 20 * 1024 * 1024) { status("The HTML file exceeds the 20 MB limit.", true); return; }
  if (zip && zip.size > 100 * 1024 * 1024) { status("The image ZIP exceeds the 100 MB limit.", true); return; }
  if (!beginBusy()) return;
  status("Reading your files locally…");
  try {
    const parsed = parseExport(await html.text(), el("export-date").value);
    const media = zip ? await readMediaZip(await zip.arrayBuffer(), parsed) : { assets: {}, skipped: 0, ambiguous: 0 };
    const result = await commitImport(db, parsed, media.assets);
    library = result.library;
    render();
    explorers.render();
    status(`Import saved: ${result.added} new tables, ${result.duplicates} already in your library, ${Object.keys(media.assets).length} image files read.${media.skipped ? ` ${media.skipped} invalid or unreadable image files skipped.` : ""}${media.ambiguous ? ` ${media.ambiguous} conflicting filenames skipped; use only the matching export's image folder.` : ""}${parsed.relativeDates ? ` ${parsed.relativeDates} “Today” dates used the selected export date.` : ""}`);
  } catch (error) {
    status(`Import failed: ${error.message}`, true);
  } finally {
    endBusy();
  }
});

async function initialize() {
  try {
    db = await openLibrary();
    db.onversionchange = () => {
      db.close(); db = null;
      status("This library was opened by a newer version. Reload this page.", true);
      el("sync-indicator").textContent = "Sync status unavailable. Reload this page.";
      el("import-button").disabled = true;
      controls();
    };
    library = await readLibrary(db);
    gameStats = setupGameStats(() => library);
    explorers = setupExplorers({
      getLibrary: () => library, getDb: () => db, picture,
      saved: (updated) => { library = updated; render(); },
      beginBusy, endBusy,
    });
    render();
    explorers.render();
  } catch (error) {
    el("import-button").disabled = true;
    el("sync-indicator").textContent = "Sync status unavailable: browser storage could not be opened.";
    status(`Browser storage is unavailable: ${error.message}`, true);
  }
}

el("export-date").value = localDate(Date.now());
el("import-button").disabled = true;
initialize().then(() => { if (db && library) el("import-button").disabled = false; controls(); });
async function initializeAuth() {
  try {
    await auth.initialize();
    const result = await auth.handleRedirectPromise();
    const accounts = auth.getAllAccounts();
    account = result?.account || auth.getActiveAccount() || (accounts.length === 1 ? accounts[0] : null);
    if (account) auth.setActiveAccount(account);
    authReady = true;
    el("sync-account").textContent = account ? `Signed in: ${account.username || account.name || "Microsoft account"}` : "Not signed in.";
    syncStatus(!account && accounts.length > 1 ? "Multiple accounts found. Sign in to choose an account." : account ? "Ready to sync." : "Sign in to enable sync.");
  } catch (error) { syncStatus(`Microsoft sign-in unavailable: ${error.message}`, true); }
  controls();
}
initializeAuth();
