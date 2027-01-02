// Sets the theme before the first paint, so that a light page does not start dark. The page policy allows no inline script.
try {
  const theme = JSON.parse(localStorage.getItem("praxis:theme"));
  if (theme) document.documentElement.dataset.theme = theme;
} catch {}
