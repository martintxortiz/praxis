import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import { createRoot } from "react-dom/client";
import { currentPath, navigate } from "@/lib/router";
import { HOME, LOGIN } from "@/lib/routes";
import { applyTheme, readTheme } from "@/lib/theme";
import "./globals.css";

applyTheme(readTheme());
// Another icon in development, to tell its tabs apart.
if (import.meta.env.DEV) document.querySelector("link[rel=icon]")?.setAttribute("href", "/dev-icon.ico");
// A part that was not needed yet is gone after an update of the server, so this gets the new version.
window.addEventListener("vite:preloadError", () => location.reload());

const root = createRoot(document.body.appendChild(document.createElement("div")));
if (currentPath() === "/") navigate(HOME, { replace: true });
// The browser loads the page again on the way between these two, so that nothing of an earlier user is left.
if (currentPath() === LOGIN) import("./login").then(({ Login }) => root.render(<Login />));
else import("./dashboard").then(({ Dashboard }) => root.render(<Dashboard />));
