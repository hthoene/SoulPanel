// Runs before the page about privacy is painted, so that the wrong language never flashes. It chooses
// as `language.tsx` does, of the languages that page is written in.
{
  let chosen: string | null = null;
  try {
    chosen = localStorage.getItem('soulpanel.language');
  } catch {
    // The browser keeps nothing.
  }
  const wanted = (chosen === null ? navigator.languages : [chosen]).map(
    (tag) => tag.toLowerCase().split('-')[0],
  );
  const only = wanted.find((main) => main === 'en' || main === 'de') ?? 'en';
  const page = document.documentElement;
  page.lang = only;
  page.dataset.only = only;
  if (only === 'de') document.title = 'Datenschutz · SoulPanel';
}
