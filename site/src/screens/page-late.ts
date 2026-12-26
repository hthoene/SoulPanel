import { type ComponentType, createElement, lazy, Suspense, useState } from 'react';
import { views } from '../blocks/kind.ts';
import { Shape } from '../blocks/shape.tsx';
import { fetched } from '../fetched.ts';
import { loadControls } from '../fields/kind.ts';
import type { Place } from '../protocol.ts';

type Props = { readonly place: Place };

let ready: ComponentType<Props> | undefined;

/** What every page needs, and the start page does without. */
export async function loadPage() {
  const [file] = await Promise.all([import('./page.tsx'), loadControls(), views()]);
  ready = file.PageScreen;
  return { default: ready };
}

const Late = lazy(() => fetched(loadPage));

export function PageScreen(props: Props) {
  const [View] = useState<ComponentType<Props>>(() => ready ?? Late);
  return createElement(Suspense, { fallback: createElement(Shape) }, createElement(View, props));
}
