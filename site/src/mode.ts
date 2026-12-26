// Runs before the page is painted, so that the wrong mode never flashes.
{
  let chosen: string | null = null;
  try {
    chosen = localStorage.getItem('soulpanel.mode');
  } catch {
    // The browser keeps nothing.
  }
  const dark =
    chosen === 'dark' || (chosen !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.s2gTheme = dark ? 'keynote' : 'daylight';
}
