import assert from "node:assert/strict";
import { test } from "node:test";
import { collectServerWsCandidates, deriveWsUrlFromOrigin, normalizeWsUrl, resolveLiveWsUrl } from "./ws-url.ts";

test("normalizes explicit WebSocket, HTTP(S), and bare host URLs", () => {
  assert.equal(normalizeWsUrl("wss://api.atalase.tech/api/v1/ws/live"), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(normalizeWsUrl("https://api.atalase.tech"), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(normalizeWsUrl("https://api.atalase.tech/"), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(normalizeWsUrl("https://api.atalase.tech/api/v1"), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(normalizeWsUrl("http://127.0.0.1:8000"), "ws://127.0.0.1:8000/api/v1/ws/live");
  assert.equal(normalizeWsUrl("api.atalase.tech", { secure: true }), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(normalizeWsUrl("api.atalase.tech", { secure: false }), "ws://api.atalase.tech/api/v1/ws/live");
  assert.equal(normalizeWsUrl("127.0.0.1:8000"), "ws://127.0.0.1:8000/api/v1/ws/live");
  assert.equal(normalizeWsUrl("https://api.atalase.tech:8000", { stripCoolifyInternalPort: true }), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(normalizeWsUrl("ws://api.atalase.tech/api/v1/ws/live", { secure: true }), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(normalizeWsUrl(""), null);
});

test("derives the API WebSocket URL from the current origin", () => {
  assert.equal(deriveWsUrlFromOrigin("atalase.tech", "https:"), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("www.atalase.tech", "https:"), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("praxis.atalase.tech", "https:"), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("api.atalase.tech", "https:"), "wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("example.co.uk", "https:"), "wss://api.example.co.uk/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("praxis.example.co.uk", "https:"), "wss://api.example.co.uk/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("localhost:3000", "http:"), "ws://127.0.0.1:8000/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("127.0.0.1:3000", "http:"), "ws://127.0.0.1:8000/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("[::1]:3000", "http:"), "ws://127.0.0.1:8000/api/v1/ws/live");
  assert.equal(deriveWsUrlFromOrigin("192.168.1.50:3000", "http:"), "ws://192.168.1.50:8000/api/v1/ws/live");
});

test("prefers runtime env vars and Coolify service URLs, and ignores stale localhost on remote domains", () => {
  const fromRuntime = collectServerWsCandidates(
    { NEXT_PUBLIC_PRAXIS_WS_URL: "wss://api.atalase.tech/api/v1/ws/live" },
    "ws://127.0.0.1:8000/api/v1/ws/live",
  );
  assert.equal(
    resolveLiveWsUrl({ candidates: fromRuntime, requestHost: "praxis.atalase.tech", requestProtocol: "https:" }),
    "wss://api.atalase.tech/api/v1/ws/live",
  );

  const staleLoopbackWithCoolify = collectServerWsCandidates(
    {
      NEXT_PUBLIC_PRAXIS_WS_URL: "ws://127.0.0.1:8000/api/v1/ws/live",
      SERVICE_URL_API: "https://api.atalase.tech",
    },
    "ws://127.0.0.1:8000/api/v1/ws/live",
  );
  assert.equal(
    resolveLiveWsUrl({ candidates: staleLoopbackWithCoolify, requestHost: "praxis.atalase.tech", requestProtocol: "https:" }),
    "wss://api.atalase.tech/api/v1/ws/live",
  );
  assert.equal(
    resolveLiveWsUrl({ candidates: staleLoopbackWithCoolify, requestHost: "localhost:3000", requestProtocol: "http:" }),
    "ws://127.0.0.1:8000/api/v1/ws/live",
  );

  const staleLoopbackOnly = collectServerWsCandidates({ NEXT_PUBLIC_PRAXIS_WS_URL: "ws://127.0.0.1:8000/api/v1/ws/live" });
  assert.equal(
    resolveLiveWsUrl({ candidates: staleLoopbackOnly, requestHost: "atalase.tech", requestProtocol: "https:" }),
    "wss://api.atalase.tech/api/v1/ws/live",
  );

  const fromCoolifyFqdn = collectServerWsCandidates({ COOLIFY_FQDN: "praxis.atalase.tech,api.atalase.tech" });
  assert.equal(
    resolveLiveWsUrl({ candidates: fromCoolifyFqdn, requestHost: "praxis.atalase.tech", requestProtocol: "https:" }),
    "wss://api.atalase.tech/api/v1/ws/live",
  );
});
