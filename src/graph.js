const GRAPH = "https://graph.microsoft.com/v1.0/";
const CHUNK = 10 * 320 * 1024;
const PREFIX = "bgn-anywhere-library-v1-";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NAME = new RegExp(`^${PREFIX}(${UUID})-(${UUID}|root)\\.json$`, "i");

async function failure(response, operation) {
  let detail = "";
  try {
    const body = await response.json();
    detail = body.error?.message ? `: ${body.error.message}` : "";
  } catch { /* Graph does not always return an error body. */ }
  throw new Error(`${operation} failed (HTTP ${response.status})${detail}`);
}

export function snapshotHeads(files) {
  const ids = new Map();
  for (const file of files) {
    const match = NAME.exec(file.name || "");
    if (!match) {
      if (file.name?.startsWith(PREFIX)) throw new Error("A OneDrive library snapshot has an unrecognized name; sync stopped.");
      continue;
    }
    if (typeof file.id !== "string" || !file.id) throw new Error("A OneDrive snapshot has no file ID; sync stopped.");
    const id = match[1].toLowerCase(), parent = match[2] === "root" ? null : match[2].toLowerCase();
    if (ids.has(id)) throw new Error("Duplicate OneDrive snapshot IDs found; sync stopped.");
    ids.set(id, { ...file, snapshotId: id, parent });
  }
  for (const item of ids.values()) {
    if (item.parent && !ids.has(item.parent)) throw new Error("A parent snapshot is missing from OneDrive; sync stopped.");
    const seen = new Set([item.snapshotId]);
    let parent = item.parent;
    while (parent) {
      if (seen.has(parent)) throw new Error("OneDrive snapshot history is invalid; sync stopped.");
      seen.add(parent);
      parent = ids.get(parent)?.parent;
    }
  }
  const parents = new Set([...ids.values()].map((item) => item.parent).filter(Boolean));
  const heads = [...ids.values()].filter((item) => !parents.has(item.snapshotId));
  return { ids, heads };
}

export function createGraphClient(getToken, request = fetch) {
  async function graph(path, options = {}, operation = "Microsoft Graph request") {
    const url = new URL(path, GRAPH);
    if (url.origin !== "https://graph.microsoft.com" || !url.pathname.startsWith("/v1.0/")) throw new Error("Microsoft Graph returned an unexpected URL.");
    const response = await request(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${await getToken()}` } });
    if (!response.ok) await failure(response, operation);
    return response.json();
  }
  return {
    async folder() {
      const folder = await graph("me/drive/special/approot", {}, "Checking the app folder");
      if (!folder.id) throw new Error("The app-folder response did not contain a folder ID.");
      return folder.id;
    },
    async list(folderId) {
      let next = `me/drive/items/${encodeURIComponent(folderId)}/children?$select=id,name,size`;
      const files = [];
      while (next) {
        const page = await graph(next, {}, "Listing library snapshots");
        if (!Array.isArray(page.value)) throw new Error("The snapshot listing was invalid.");
        files.push(...page.value);
        next = page["@odata.nextLink"];
      }
      return files;
    },
    async upload(folderId, id, parent, blob) {
      const name = `${PREFIX}${id}-${parent || "root"}.json`;
      const session = await graph(`me/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(name)}:/createUploadSession`, { method: "POST" }, "Creating an upload session");
      let upload;
      try { upload = new URL(session.uploadUrl); } catch { throw new Error("Microsoft Graph did not provide a valid upload URL."); }
      if (upload.protocol !== "https:") throw new Error("Microsoft Graph did not provide a valid HTTPS upload URL.");
      for (let start = 0; start < blob.size; start += CHUNK) {
        const end = Math.min(start + CHUNK, blob.size);
        const response = await request(upload.href, {
          method: "PUT", headers: { "Content-Range": `bytes ${start}-${end - 1}/${blob.size}` }, body: blob.slice(start, end),
        });
        if (!response.ok) await failure(response, "Library upload");
        if (end < blob.size && response.status !== 202) throw new Error("The library upload returned an unexpected response; check OneDrive before retrying.");
        if (end === blob.size && response.status !== 200 && response.status !== 201) throw new Error("Library upload completion was not confirmed; check OneDrive before retrying.");
      }
    },
    async download(file) {
      let item = await graph(`me/drive/items/${encodeURIComponent(file.id)}?$select=id,name,@microsoft.graph.downloadUrl`, {}, "Getting snapshot metadata");
      let url = item["@microsoft.graph.downloadUrl"] || item["@content.downloadUrl"];
      if (!url) {
        item = await graph(`me/drive/items/${encodeURIComponent(file.id)}`, {}, "Getting snapshot metadata");
        url = item["@microsoft.graph.downloadUrl"] || item["@content.downloadUrl"];
      }
      if (item.name !== file.name) throw new Error("The OneDrive snapshot changed while syncing.");
      let parsed;
      try { parsed = new URL(url); } catch { throw new Error("Microsoft Graph did not provide a valid download URL."); }
      if (parsed.protocol !== "https:") throw new Error("Microsoft Graph did not provide a valid HTTPS download URL.");
      const response = await request(parsed.href);
      if (!response.ok) await failure(response, "Library download");
      const size = Number(response.headers.get("content-length"));
      if (size > 300 * 1024 * 1024) throw new Error("The OneDrive snapshot exceeds the 300 MB sync limit.");
      return response.blob();
    },
  };
}
