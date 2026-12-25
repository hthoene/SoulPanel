import { watchSystemTheme } from '@slop2gether/theme/modes/system.mjs';

export type Mode = 'system' | 'light' | 'dark';

const KEY = 'soulpanel.mode';

export function chosenMode(): Mode {
  const mode = localStorage.getItem(KEY);
  return mode === 'light' || mode === 'dark' ? mode : 'system';
}

function apply(): void {
  const mode = chosenMode();
  if (mode !== 'system') show(mode === 'dark' ? 'keynote' : 'daylight');
}

function show(theme: 'keynote' | 'daylight'): void {
  document.documentElement.dataset.s2gTheme = theme;
}

let system: 'keynote' | 'daylight' = 'daylight';
watchSystemTheme((theme) => {
  system = theme;
  if (chosenMode() === 'system') show(theme);
});

export function setMode(mode: Mode): void {
  if (mode === 'system') {
    localStorage.removeItem(KEY);
    show(system);
  } else {
    localStorage.setItem(KEY, mode);
    apply();
  }
}
