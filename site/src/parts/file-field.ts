/**
 * Empties the field, so that the same file can be chosen again. It has to happen at once: a field
 * that is locked meanwhile would go on showing the file.
 */
export function emptyField(input: HTMLInputElement): void {
  input.value = '';
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
