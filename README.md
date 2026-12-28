# Board Game Navigator Anywhere

This is the separate browser rewrite of BGN, with Overview, Game Stats, Game Explorer and Opponent Explorer. It does not change the original Streamlit BGN project.

Run with Node.js:

```powershell
npm ci
npm run dev
```

Open `http://localhost:4174/`. Select a BGA game-history HTML export and, optionally, a ZIP of the matching export's adjacent cached image folder. Different exports can reuse image filenames for different games, so don't mix their image folders. Confirm the date the HTML was saved: BGA may use “Today” for dates, so the app resolves those dates using this input. The original files are not changed. Imports add new table IDs and preserve existing records; an export belonging to another BGA profile is rejected.

The app parses HTML in JavaScript without loading its external resources. Cached PNG, JPEG, GIF, and WebP files are decoded locally. Conflicting duplicate filenames and malformed images are skipped. Images are attached to match records from the HTML and ZIP imported together, not looked up globally by filename. Older libraries hide previously imported images of uncertain origin until the matching HTML and ZIP are re-imported; match records are preserved. HTML is limited to 20 MB, ZIP to 100 MB, each extracted image to 10 MB, and total extracted image data to 200 MB.

**Storage:** The library is saved in this browser's IndexedDB on this PC. Clearing site data may delete it. A different browser or site address (including a future GitHub Pages deployment) has its own separate storage. Keep the original exports and media ZIP. Existing SQLite databases, notes, favorites, groups, and Excel artwork workbooks are not migrated; the OneDrive proof of concept is also separate.

Game Explorer filters recorded tables by title or table ID, year, result and favorite. A favorite applies to the game title, including newly imported tables for that title. Notes are saved per match. Opponent Explorer offers a timeline, player notes, favorites and multiple comma-separated private tags, with a tag filter. Tags are not BGA groups and aren't imported from the original app.

Game Stats charts the two most-played games each month from June 2025 onward, matching the original visualization. Empty months are retained, and each stacked bar includes only that month's top two games. Below it, choose a year to see the top three rivals for each of its 12 months. Both use dated imported tables, not BGA lifetime totals, and recalculate after imports or a OneDrive restore. Ties are resolved alphabetically.

**OneDrive:** Sync is explicit, not automatic. Register the exact redirect URI shown in the app as a Single-page application URI in the existing Entra registration; the current local URI is `http://localhost:4174/`. Sign in with the same Microsoft account used for the proof of concept, then choose **Sync library**. The app requests `Files.ReadWrite.AppFolder` and saves the full library, including notes, tags and images, as private JSON snapshots in that app folder. These snapshots are not end-to-end encrypted and are subject to the security of your Microsoft account. The separate proof-of-concept test files are ignored.

Every page shows the last successful sync or up-to-date check on this browser in its local time, plus whether saved local edits need syncing. The indicator does not check for changes made in another browser until you sync. Older libraries do not have a recorded sync time; the next successful sync will set it.

Each changed sync creates a new snapshot, without overwriting earlier ones; snapshots accumulate and are limited to 300 MB each. Don't delete parent snapshots while relying on this sync history. An empty browser can restore an existing library. If both sides have changes, a browser has an unrelated local library, or the snapshot history forks or is incomplete, sync stops without replacing either copy. Automatic conflict resolution and a conflict-resolution interface are not yet provided. Keep independent backups, particularly before clearing browser data or switching site addresses.

The Overview uses imported match records for the four metrics, monthly activity and recent games. Like the Streamlit app, its most-played and regulars lists use BGA-provided summary counts when available; these can exceed the number of tables in the saved HTML.

Run `npm test` for automated tests and `npm run build` for a static production build. Deployment and the remaining database/artwork migration are later stages.
