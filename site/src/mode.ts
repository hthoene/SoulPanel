// Runs before the page is painted, so that the wrong mode never flashes.
{
  const chosen = localStorage.getItem('soulpanel.mode');
  const dark =
    chosen === 'dark' || (chosen !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.s2gTheme = dark ? 'keynote' : 'daylight';
}
