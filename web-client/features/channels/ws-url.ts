/** Finds the address of the API's live WebSocket: what is configured, otherwise what follows from the address of the page. */

const LIVE_PATH = "/api/v1/ws/live";
const LOCAL_URL = `ws://127.0.0.1:8000${LIVE_PATH}`;

/** Middle parts of domains such as "example.co.uk", which have no subdomain although they have three parts. */
const SECOND_LEVEL_SUFFIXES = new Set("ac ad co com ed edu go gov gr lg mil ne net nom or org sch".split(" "));

const isLoopback = (hostname: string) => /^(localhost|.+\.localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(hostname);
const isIpAddress = (hostname: string) => /^[\d.]+$|^\[/.test(hostname);

/** The addresses that the environment gives, best first. */
export function configuredUrls(env: Readonly<Record<string, string | undefined>>): string[] {
  const read = (...names: string[]) => names.flatMap((name) => env[name]?.split(",") ?? []).map((url) => url.trim());
  // Coolify describes the services it runs. With HTTPS its proxy answers, and port 8000 only exists behind that.
  const services = read("SERVICE_URL_API_8000", "SERVICE_URL_API", "SERVICE_FQDN_API_8000", "SERVICE_FQDN_API");
  const domains = read("COOLIFY_URL", "COOLIFY_FQDN").filter((url) => /^(\w+:\/\/)?api\./.test(url));
  return [
    ...read("PRAXIS_WS_URL", "NEXT_PUBLIC_PRAXIS_WS_URL"),
    ...[...services, ...domains].map((url) => (/^(http|ws):/.test(url) ? url : url.replace(/:8000(?=\/|$)/, ""))),
    process.env.NEXT_PUBLIC_PRAXIS_WS_URL ?? "", // Written out like this, Next.js fills in the value from the build.
  ].filter(Boolean);
}

/** The first configured address that works from this page, otherwise the one that follows from the address of the page. */
export function liveUrl(configured: readonly string[], page: Pick<Location, "hostname" | "protocol">): string {
  const isSecure = page.protocol === "https:";
  for (const raw of configured) {
    const url = readUrl(raw, isSecure);
    // Settings for a developer's computer may end up on a server, where they would point at the computer of the visitor.
    if (url && (isLoopback(page.hostname) || !isLoopback(url.hostname))) return url.href;
  }
  return isLoopback(page.hostname) ? LOCAL_URL : `${isSecure ? "wss" : "ws"}://${apiHost(page.hostname)}${LIVE_PATH}`;
}

/** Accepts WebSocket and HTTP addresses, also without the protocol or the path. */
function readUrl(raw: string, isSecure: boolean): URL | null {
  const text = raw.includes("://") ? raw : `ws://${raw}`;
  if (!/^(ws|http)s?:/i.test(text) || !URL.canParse(text)) return null;
  const url = new URL(text);
  // Browsers block ws:// on an https:// page, except to the computer itself.
  const needsSecure = /^(wss|https):$/.test(url.protocol) || (isSecure && !isLoopback(url.hostname));
  url.protocol = needsSecure ? "wss:" : "ws:";
  if (/^(\/api\/v1)?\/*$/.test(url.pathname)) url.pathname = LIVE_PATH;
  return url;
}

/** The API is at "api." next to the page: for "praxis.example.com" and "example.com" that is "api.example.com". */
function apiHost(hostname: string): string {
  const labels = hostname.split(".");
  if (labels.length === 1 || isIpAddress(hostname)) return `${hostname}:8000`;
  if (labels[0] === "api") return hostname;
  const hasNoSubdomain = labels.length === 2 || (labels.length === 3 && labels[2].length === 2 && SECOND_LEVEL_SUFFIXES.has(labels[1]));
  return `api.${hasNoSubdomain ? hostname : labels.slice(1).join(".")}`;
}
