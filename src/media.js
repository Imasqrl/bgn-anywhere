import JSZip from "jszip";
import { assetName } from "./importer.js";

const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 200 * 1024 * 1024;
const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

function validImageHeader(bytes, extension) {
  const startsWith = (signature) => signature.every((value, index) => bytes[index] === value);
  if (extension === "png") return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (extension === "jpg" || extension === "jpeg") return startsWith([0xff, 0xd8, 0xff]);
  if (extension === "gif") return startsWith([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  if (extension === "webp") return startsWith([0x52, 0x49, 0x46, 0x46]) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  return false;
}

function readEntry(entry, limits) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, finished = false;
    const stream = entry.internalStream("uint8array");
    stream.on("data", (chunk) => {
      if (finished) return;
      size += chunk.length;
      limits.total += chunk.length;
      if (size > MAX_FILE || limits.total > MAX_TOTAL) {
        finished = true;
        stream.pause();
        reject(new Error("The image ZIP exceeds the allowed uncompressed size."));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("error", (error) => { if (!finished) { finished = true; reject(error); } });
    stream.on("end", () => { if (!finished) { finished = true; resolve(chunks); } });
    stream.resume();
  });
}

async function dimensions(blob) {
  const image = await createImageBitmap(blob);
  try { return { width: image.width, height: image.height }; }
  finally { image.close(); }
}

export async function readMediaZip(bytes, parsed, getDimensions = dimensions) {
  const zip = await JSZip.loadAsync(bytes);
  const names = new Set(parsed.games.map((game) => game.gameThumbnail).filter(Boolean));
  if (parsed.profile.avatar) names.add(parsed.profile.avatar);
  const players = new Set(parsed.games.flatMap((game) => game.players.map((player) => player.playerId)));
  const assets = {};
  const ambiguous = new Set();
  const limits = { total: 0 };
  let skipped = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const name = assetName(entry.name);
    const extension = name?.split(".").pop().toLowerCase();
    const type = IMAGE_TYPES[extension];
    if (!type || !(names.has(name) || [...players].some((id) => name.startsWith(`${id}_`)))) continue;
    const chunks = await readEntry(entry, limits);
    const blob = new Blob(chunks, { type });
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (!validImageHeader(header, extension)) { skipped++; continue; }
    let size;
    try { size = await getDimensions(blob); }
    catch { skipped++; continue; }
    const pixels = size.width * size.height;
    if (!Number.isSafeInteger(pixels) || pixels <= 0) { skipped++; continue; }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    const key = `image:${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    if (ambiguous.has(name)) continue;
    if (assets[name] && assets[name].key !== key) {
      delete assets[name];
      ambiguous.add(name);
    } else {
      assets[name] = { blob, pixels, key };
    }
  }
  return { assets, skipped, ambiguous: ambiguous.size };
}
