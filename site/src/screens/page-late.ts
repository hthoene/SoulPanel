import { createElement, Suspense } from 'react';
import { views } from '../blocks/kind.ts';
import { Shape } from '../blocks/shape.tsx';
import { loadControls } from '../fields/kind.ts';
import { separate, useSeparate } from '../separate.ts';
import type { Place } from '../protocol.ts';

/** What every page needs, and the start page does without. */
export const page = separate(async () => {
  const [file] = await Promise.all([import('./page.tsx'), loadControls(), views()]);
  return file.PageScreen;
});

export function PageScreen(props: { readonly place: Place }) {
  const View = useSeparate(page);
  const shape = createElement(Shape);
  return createElement(Suspense, { fallback: shape }, View ? createElement(View, props) : shape);
}
