export const LIVE_WS_PATH = "/api/v1/ws/live";
export const LOCAL_LIVE_WS_URL = `ws://127.0.0.1:8000${LIVE_WS_PATH}`;

const SECOND_LEVEL_PUBLIC_SUFFIXES = new Set(["ac", "ad", "co", "com", "ed", "edu", "go", "gov", "gr", "lg", "mil", "ne", "net", "nom", "or", "org", "sch"]);

export function firstHeaderValue(raw: string | null | undefined): string {
  return raw?.split(",")[0]?.trim() ?? "";
}

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0" || host.endsWith(".localhost");
}

function isIpHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

function isApexDomain(labels: readonly string[]): boolean {
  if (labels.length <= 2) return true;
  return labels.length === 3 && labels[2].length === 2 && SECOND_LEVEL_PUBLIC_SUFFIXES.has(labels[1]);
}

function parseHost(host: string | null | undefined): URL | null {
  const value = firstHeaderValue(host);
  if (!value) return null;
  try {
    return new URL(value.includes("://") ? value : `http://${value}`);
  } catch {
    return null;
  }
}

/** Normalizes a WebSocket or HTTP(S) URL (or bare hostname) into a ws(s)://.../api/v1/ws/live URL. */
export function normalizeWsUrl(
  raw: string | null | undefined,
  options?: { readonly secure?: boolean; readonly stripCoolifyInternalPort?: boolean },
): string | null {
  const value = firstHeaderValue(raw);
  if (!value) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  let parsed: URL;
  try {
    if (hasScheme) {
      parsed = new URL(value);
    } else {
      const probe = new URL(`http://${value}`);
      const defaultScheme = isLoopbackHost(probe.hostname) || options?.secure === false ? "ws://" : "wss://";
      parsed = new URL(`${defaultScheme}${value}`);
    }
  } catch {
    return null;
  }

  if (parsed.protocol === "https:") parsed.protocol = "wss:";
  else if (parsed.protocol === "http:") parsed.protocol = "ws:";
  else if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return null;

  if (options?.stripCoolifyInternalPort && parsed.protocol === "wss:" && parsed.port === "8000") {
    parsed.port = "";
  }

  // Browsers block insecure ws:// connections from https:// pages except for loopback addresses.
  if (options?.secure && parsed.protocol === "ws:" && !isLoopbackHost(parsed.hostname)) {
    parsed.protocol = "wss:";
  }

  const path = parsed.pathname.replace(/\/+$/, "");
  if (path === "" || path === "/api/v1") {
    parsed.pathname = LIVE_WS_PATH;
  }

  return parsed.toString();
}

/** Derives the default live WebSocket URL from the page's own host and protocol. */
export function deriveWsUrlFromOrigin(host: string | null | undefined, protocol?: string | null): string {
  const parsed = parseHost(host);
  if (!parsed) return LOCAL_LIVE_WS_URL;

  const hostname = parsed.hostname.toLowerCase();
  if (isLoopbackHost(hostname)) return LOCAL_LIVE_WS_URL;

  const proto = firstHeaderValue(protocol).replace(/:$/, "").toLowerCase();
  if (isIpHost(hostname)) {
    const wsProto = proto === "https" ? "wss" : "ws";
    return `${wsProto}://${hostname}:8000${LIVE_WS_PATH}`;
  }

  const wsProto = proto === "http" ? "ws" : "wss";
  const labels = hostname.split(".").filter(Boolean);
  if (labels.length <= 1) {
    return `${wsProto}://${hostname}:8000${LIVE_WS_PATH}`;
  }

  const apiHost =
    labels[0] === "api" ? hostname : isApexDomain(labels) ? `api.${hostname}` : `api.${labels.slice(1).join(".")}`;
  return `${wsProto}://${apiHost}${LIVE_WS_PATH}`;
}

export interface ServerWsCandidate {
  readonly raw: string;
  readonly fromCoolify?: boolean;
}

function addCandidate(list: ServerWsCandidate[], seen: Set<string>, raw: string | undefined, fromCoolify = false) {
  const value = firstHeaderValue(raw);
  if (!value || seen.has(value)) return;
  seen.add(value);
  list.push(fromCoolify ? { raw: value, fromCoolify: true } : { raw: value });
}

/**
 * Collects candidate WebSocket/API URLs from the server's runtime environment (plus an optional build-time fallback).
 * Read via index access so Next.js does not inline runtime env vars at build time.
 */
export function collectServerWsCandidates(
  env: Readonly<Record<string, string | undefined>>,
  buildTimeUrl?: string,
): ServerWsCandidate[] {
  const candidates: ServerWsCandidate[] = [];
  const seen = new Set<string>();

  addCandidate(candidates, seen, env["PRAXIS_WS_URL"]);
  addCandidate(candidates, seen, env["NEXT_PUBLIC_PRAXIS_WS_URL"]);

  for (const key of ["SERVICE_URL_API_8000", "SERVICE_URL_API", "SERVICE_FQDN_API_8000", "SERVICE_FQDN_API"]) {
    addCandidate(candidates, seen, env[key], true);
  }

  for (const key of ["COOLIFY_URL", "COOLIFY_FQDN"]) {
    for (const entry of (env[key] ?? "").split(",")) {
      const trimmed = entry.trim();
      const parsed = parseHost(trimmed);
      if (parsed && parsed.hostname.toLowerCase().startsWith("api.")) {
        addCandidate(candidates, seen, trimmed, true);
      }
    }
  }

  addCandidate(candidates, seen, buildTimeUrl);
  return candidates;
}

export interface ResolveLiveWsUrlOptions {
  readonly candidates?: readonly (string | ServerWsCandidate)[];
  readonly requestHost?: string | null;
  readonly requestProtocol?: string | null;
}

/** Picks the first valid WebSocket URL for the current page origin, ignoring stale localhost URLs on remote hosts. */
export function resolveLiveWsUrl({ candidates = [], requestHost, requestProtocol }: ResolveLiveWsUrlOptions): string {
  const parsedRequest = parseHost(requestHost);
  const isRemoteRequest = Boolean(parsedRequest && !isLoopbackHost(parsedRequest.hostname));
  const proto = firstHeaderValue(requestProtocol).replace(/:$/, "").toLowerCase();
  const secure = proto ? proto === "https" : isRemoteRequest;

  for (const entry of candidates) {
    const raw = typeof entry === "string" ? entry : entry.raw;
    const fromCoolify = typeof entry === "string" ? false : entry.fromCoolify === true;
    const normalized = normalizeWsUrl(raw, { secure, stripCoolifyInternalPort: fromCoolify });
    if (!normalized) continue;
    const targetHost = new URL(normalized).hostname;
    if (isRemoteRequest && isLoopbackHost(targetHost)) continue;
    return normalized;
  }

  return deriveWsUrlFromOrigin(requestHost, requestProtocol);
}
