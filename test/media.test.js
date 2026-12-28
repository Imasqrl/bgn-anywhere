import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { readMediaZip } from "../src/media.js";
import { emptyLibrary, mergeImport } from "../src/library.js";
import { summarize } from "../src/overview.js";

test("skips conflicting duplicate filenames instead of guessing which image is correct", async () => {
  const zip = new JSZip();
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  zip.file("one/cover.png", new Uint8Array([...png, 1]));
  zip.file("two/cover.png", new Uint8Array([...png, 1, 2]));
  zip.file("two/2_avatar.jpg", new Uint8Array([0xff, 0xd8, 0xff, 1]));
  zip.file("two/3_fake.png", new Uint8Array([0x3c, 0x73, 0x76, 0x67]));
  zip.file("other/unrelated.png", new Uint8Array([1]));
  const data = await zip.generateAsync({ type: "uint8array" });
  const parsed = {
    profile: { avatar: null },
    games: [{ gameThumbnail: "cover.png", players: [{ playerId: "2" }, { playerId: "3" }] }],
  };
  const { assets, skipped, ambiguous } = await readMediaZip(data, parsed, async (blob) => ({ width: blob.size, height: 10 }));
  assert.deepEqual(Object.keys(assets), ["2_avatar.jpg"]);
  assert.equal(ambiguous, 1);
  assert.equal(skipped, 1);
});

test("accepts identical duplicates and uses their content identity", async () => {
  const zip = new JSZip();
  const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  zip.file("one/cover.png", image);
  zip.file("two/cover.png", image);
  const data = await zip.generateAsync({ type: "uint8array" });
  const parsed = { profile: {}, games: [{ gameThumbnail: "cover.png", players: [] }] };
  const result = await readMediaZip(data, parsed, async () => ({ width: 10, height: 10 }));
  assert.match(result.assets["cover.png"].key, /^image:[a-f0-9]{64}$/);
  assert.equal(result.ambiguous, 0);
});

test("pairs reused image names with the matching export and refreshes player avatars", async () => {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const makeExport = (id, name) => ({
    profile: { playerId: "1" }, gameStats: [], playerStats: [],
    games: [{ tableId: id, gameName: name, gameThumbnail: "default.png", players: [{ playerId: "2", playerName: "Rival" }] }],
  });
  const read = async (parsed, suffix) => {
    const zip = new JSZip();
    zip.file("default.png", new Uint8Array([...png, suffix]));
    zip.file("2_avatar.png", new Uint8Array([...png, suffix, 9]));
    return readMediaZip(await zip.generateAsync({ type: "uint8array" }), parsed, async () => ({ width: 10, height: 10 }));
  };
  const first = makeExport("10", "First");
  const second = makeExport("11", "Second");
  const firstMedia = await read(first, 1);
  const secondMedia = await read(second, 2);
  let library = mergeImport(emptyLibrary(), first, firstMedia.assets).library;
  assert.equal(library.playerAvatars["2"], firstMedia.assets["2_avatar.png"].key);
  library = mergeImport(library, second, secondMedia.assets).library;
  const titles = summarize(library).topGames;
  assert.equal(titles.find((title) => title.name === "First").thumbnail, firstMedia.assets["default.png"].key);
  assert.equal(titles.find((title) => title.name === "Second").thumbnail, secondMedia.assets["default.png"].key);
  assert.notEqual(titles[0].thumbnail, titles[1].thumbnail);
  assert.equal(library.playerAvatars["2"], secondMedia.assets["2_avatar.png"].key);
});

test("rejects oversized extracted images instead of saving a partial archive", async () => {
  const zip = new JSZip();
  zip.file("cover.png", new Uint8Array(10 * 1024 * 1024 + 1));
  const data = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const parsed = { profile: {}, games: [{ gameThumbnail: "cover.png", players: [] }] };
  await assert.rejects(() => readMediaZip(data, parsed), /exceeds the allowed uncompressed size/);
});
