import { type ComponentType, createElement, Suspense, useEffect, useState } from 'react';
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

/** Not with `lazy`: React shows what has waited there 300 ms later, unless something else comes meanwhile. */
export function PageScreen(props: Props) {
  const [View, setView] = useState<ComponentType<Props> | undefined>(() => ready);
  useEffect(() => {
    if (!View) void fetched(loadPage).then((file) => setView(() => file.default));
  }, [View]);
  const shape = createElement(Shape);
  return createElement(Suspense, { fallback: shape }, View ? createElement(View, props) : shape);
}
