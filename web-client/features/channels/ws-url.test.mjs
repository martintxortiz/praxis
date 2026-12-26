import assert from "node:assert/strict";
import { test } from "node:test";
import { configuredUrls, liveUrl } from "./ws-url.ts";

const LIVE = "/api/v1/ws/live";
const page = (origin) => new URL(origin);

test("accepts WebSocket and HTTP addresses, with or without protocol and path", () => {
  const read = (raw, origin = "https://praxis.example.com") => liveUrl([raw], page(origin));
  for (const raw of [
    "wss://a.test/api/v1/ws/live",
    "https://a.test",
    "https://a.test/",
    "https://a.test/api/v1",
    "a.test",
    "ws://a.test",
    "http://a.test",
  ]) {
    assert.equal(read(raw), `wss://a.test${LIVE}`, raw);
  }
  assert.equal(read("a.test", "http://praxis.example.com"), `ws://a.test${LIVE}`);
  assert.equal(read("wss://a.test:9000/live"), "wss://a.test:9000/live");
  assert.equal(read("127.0.0.1:8001", "http://localhost:3000"), `ws://127.0.0.1:8001${LIVE}`);
  for (const invalid of ["ftp://a.test", "https://", "a b"]) assert.equal(read(invalid), `wss://api.example.com${LIVE}`, invalid);
});

test("without a setting, the address follows from the page", () => {
  for (const [origin, expected] of [
    ["https://example.com", "wss://api.example.com"],
    ["https://www.example.com", "wss://api.example.com"],
    ["https://praxis.example.com", "wss://api.example.com"],
    ["https://api.example.com", "wss://api.example.com"],
    ["https://example.co.uk", "wss://api.example.co.uk"],
    ["https://praxis.example.co.uk", "wss://api.example.co.uk"],
    ["http://localhost:3000", "ws://127.0.0.1:8000"],
    ["http://127.0.0.1:3000", "ws://127.0.0.1:8000"],
    ["http://[::1]:3000", "ws://127.0.0.1:8000"],
    ["http://192.168.1.50:3000", "ws://192.168.1.50:8000"],
    ["http://lab-pc:3000", "ws://lab-pc:8000"],
  ]) {
    assert.equal(liveUrl([], page(origin)), expected + LIVE, origin);
  }
});

test("own settings come before what Coolify says, and localhost is ignored on a server", () => {
  const env = { NEXT_PUBLIC_PRAXIS_WS_URL: `ws://127.0.0.1:8000${LIVE}`, SERVICE_URL_API: "https://live.example.com:8000" };
  assert.equal(liveUrl(configuredUrls(env), page("https://praxis.example.com")), `wss://live.example.com${LIVE}`);
  assert.equal(liveUrl(configuredUrls(env), page("http://localhost:3000")), `ws://127.0.0.1:8000${LIVE}`);
  assert.equal(liveUrl(configuredUrls({ ...env, PRAXIS_WS_URL: "wss://own.test" }), page("https://praxis.example.com")), `wss://own.test${LIVE}`);
  assert.deepEqual(configuredUrls({ COOLIFY_FQDN: "praxis.example.com, api.other.com", PRAXIS_WS_URL: "" }), ["api.other.com"]);
});
