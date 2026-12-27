/**
 * Our own environment for a program of a test, with `more`. The settings of the service are left
 * out: whoever runs the test may have those of a real one there, and only the test itself says how
 * its own is set.
 */
export function environment(more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const own = Object.entries(process.env).filter(([name]) => !name.startsWith('SOULPANEL_'));
  return { ...Object.fromEntries(own), ...more };
}
