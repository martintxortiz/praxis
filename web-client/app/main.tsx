import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import { render } from "@solidjs/web";
import { request } from "@/features/nodes/api";
import { navigate } from "@/lib/router";
import { HOME, LOGIN, SETTINGS } from "@/lib/routes";
import { applyTheme, readTheme } from "@/lib/theme";
import "./globals.css";

applyTheme(readTheme());
// Another icon in development, to tell its tabs apart.
if (import.meta.env.DEV) document.querySelector("link[rel=icon]")?.setAttribute("href", "/dev-icon.ico");
// A part that was not needed yet is gone after an update of the server, so this gets the new version.
window.addEventListener("vite:preloadError", () => location.reload());

// The back button would bring back the page from memory, with everything of an earlier user.
window.addEventListener("pagehide", () => (document.body.hidden = true));
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});

const root = document.body.appendChild(document.createElement("div"));
if (location.pathname === "/") navigate(HOME, { replace: true });
if (location.pathname === "/settings") navigate(SETTINGS, { replace: true });
// The browser loads the page again on the way between these two, so that nothing of an earlier user is left.
if (location.pathname === LOGIN) import("./login").then(({ Login }) => render(() => <Login />, root));
else void openDashboard();

/** Only shows the dashboard once the API confirmed the session. Without one, `request` opens the login. */
async function openDashboard() {
  const [{ Dashboard, FullPage }, first] = await Promise.all([import("./dashboard"), request("/session")]);
  let session = first;
  let closeProblem: (() => void) | undefined;
  while (!session.ok) {
    if (session.status === 401) return;
    closeProblem ??= render(() => <FullPage text="Couldn’t reach the Praxis API" onRetry={() => location.reload()} />, root);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    session = await request("/session");
  }
  closeProblem?.();
  render(() => <Dashboard />, root);
}
