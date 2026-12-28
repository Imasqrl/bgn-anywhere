import test from "node:test";
import assert from "node:assert/strict";
import { createGraphClient, snapshotHeads } from "../src/graph.js";

const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("uploads in Graph-sized chunks without sending the token to the upload URL", async () => {
  const calls = [];
  const request = async (url, options = {}) => {
    calls.push({ url: String(url), ...options });
    if (String(url).startsWith("https://graph.microsoft.com/")) return response({ uploadUrl: "https://upload.example/session" });
    return response({}, calls.length === 2 ? 202 : 201);
  };
  const graph = createGraphClient(async () => "test-token", request);
  await graph.upload("folder", crypto.randomUUID(), null, new Blob([new Uint8Array(10 * 320 * 1024 + 3)]));
  assert.equal(calls.length, 3);
  assert.equal(calls[0].headers.Authorization, "Bearer test-token");
  assert.equal(calls[1].headers.Authorization, undefined);
  assert.equal(calls[1].headers["Content-Range"], "bytes 0-3276799/3276803");
  assert.equal(calls[2].headers["Content-Range"], "bytes 3276800-3276802/3276803");
});

test("download falls back to unselected metadata and never sends Graph tokens to the download URL", async () => {
  const calls = [];
  const request = async (url, options = {}) => {
    calls.push({ url: String(url), ...options });
    if (calls.length === 1) return response({ id: "file", name: "snapshot.json" });
    if (calls.length === 2) return response({ id: "file", name: "snapshot.json", "@content.downloadUrl": "https://download.example/file" });
    return new Response("snapshot");
  };
  const graph = createGraphClient(async () => "test-token", request);
  assert.equal(await (await graph.download({ id: "file", name: "snapshot.json" })).text(), "snapshot");
  assert.equal(calls[2].headers?.Authorization, undefined);
});

test("rejects unsafe pagination and upload URLs and incomplete snapshot ancestry", async () => {
  const graph = createGraphClient(async () => "token", async (url) =>
    String(url).includes("children") ? response({ value: [], "@odata.nextLink": "https://example.com/steal" }) : response({ uploadUrl: "http://example.com/" }));
  await assert.rejects(() => graph.list("folder"), /unexpected URL/);
  await assert.rejects(() => graph.upload("folder", crypto.randomUUID(), null, new Blob(["data"])), /HTTPS upload URL/);
  const id = crypto.randomUUID(), parent = crypto.randomUUID();
  assert.throws(() => snapshotHeads([{ id: "file", name: `bgn-anywhere-library-v1-${id}-${parent}.json` }]), /parent snapshot is missing/);
});
