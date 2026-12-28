/** The address of the page, which changes without loading the page again. Plain links to pages of Praxis just work. */

const listeners = new Set<() => void>();
const announce = () => {
  for (const listener of listeners) listener();
};

export const currentPath = () => location.pathname;

export function onNavigate(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** With `replace`, the back button skips the page that is left. */
export function navigate(path: string, { replace = path === location.pathname } = {}) {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  announce();
}

window.addEventListener("popstate", announce);
window.addEventListener("click", (e) => {
  const link = e.target instanceof Element ? e.target.closest("a") : null;
  // The browser takes care of new tabs, downloads, other sites, and places on the same page.
  if (!link || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  if (link.target || link.hasAttribute("download") || link.origin !== location.origin || link.hash) return;
  e.preventDefault();
  navigate(link.pathname);
});
