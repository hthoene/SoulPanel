import '../../style/door.css';
import '../../style/site.css';
import '../../style/more.css';
import './catalog.css';
import { Button } from '@slop2gether/react/button';
import { SegmentedControl } from '@slop2gether/react/segmented-control';
import { SidebarItem } from '@slop2gether/react/sidebar-item';
import { Suspense, use, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Items } from '../../blocks/item.tsx';
import { choose, learn, offered, Spoken } from '../../language.tsx';
import { PanelContext } from '../../panel.ts';
import { spoken } from '../../text.ts';
import { keyOf } from '../../values.ts';
import { blocks } from './block-examples.ts';
import { type Example, fields } from './examples.ts';
import { type Stage, stage, type State, statesOf } from './states.ts';

/**
 * Every building block with an example and all its states, for whoever works on them. It belongs to
 * the demo; nothing of it is delivered.
 */
const examples = [...fields, ...blocks];
const idOf = ({ kind, also, block }: Example) =>
  [block.path === undefined ? 'block' : 'field', kind, also ?? '']
    .filter(Boolean)
    .join('-')
    .replaceAll(' ', '-');
const nameOf = ({ kind, also }: Example) => (also ? `${kind} (${also})` : kind);

const watch = (tell: () => void) => {
  addEventListener('hashchange', tell);
  return () => removeEventListener('hashchange', tell);
};

function Catalog() {
  const hash = useSyncExternalStore(watch, () => location.hash.slice(1));
  const example = examples.find((one) => idOf(one) === hash) ?? examples[0];
  const [mode, setMode] = useState(document.documentElement.dataset.s2gTheme ?? 'daylight');
  const languages = offered();
  if (!example) return null;
  return (
    <div className="catalog">
      <nav aria-label="Building blocks">
        <h1>Building blocks</h1>
        <div className="catalog-set">
          <SegmentedControl
            label="Colours"
            items={[
              { value: 'daylight', label: 'Light' },
              { value: 'keynote', label: 'Dark' },
            ]}
            value={mode}
            onValueChange={(next) => {
              document.documentElement.dataset.s2gTheme = next;
              setMode(next);
            }}
          />
          {languages.length > 1 && (
            <SegmentedControl
              label="Language"
              items={languages.map(([value, label]) => ({ value, label }))}
              value={spoken().locale}
              onValueChange={choose}
            />
          )}
        </div>
        <ul>
          {examples.map((one) => (
            <li key={idOf(one)}>
              <SidebarItem
                href={`#${idOf(one)}`}
                aria-current={one === example ? 'page' : undefined}
              >
                {nameOf(one)}
              </SidebarItem>
            </li>
          ))}
        </ul>
      </nav>
      <main key={idOf(example)}>
        <h2>{nameOf(example)}</h2>
        <p className="sp-help">{example.use}</p>
        {statesOf(example).map((state) => (
          <Shown key={state.id} state={state} />
        ))}
      </main>
    </div>
  );
}

function Shown({ state }: { readonly state: State }) {
  const [tries, setTries] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new try is a new stage
  const coming = useMemo(() => stage(state), [state, tries]);
  return (
    <section data-state={state.id}>
      <header>
        <h3>{state.title}</h3>
        <Button aria-label={`Start again: ${state.title}`} onClick={() => setTries(tries + 1)}>
          Again
        </Button>
      </header>
      <Suspense fallback={null}>
        <Set key={tries} coming={coming} presses={state.presses} />
      </Suspense>
    </section>
  );
}

/** Presses one button after the other, each as soon as it is there. */
async function pressAll(stage: Element, names: readonly string[]) {
  for (const name of names) {
    for (let left = 100; left; left--) {
      const all = stage.querySelectorAll<HTMLElement>(
        'button:enabled:not([type=submit]), input[type=checkbox], dialog[open] [type=submit]',
      );
      const nameOfIt = (one: HTMLElement) => one.getAttribute('aria-label') ?? one.textContent;
      // What stands in a dialog comes first, since nothing else can be pressed then.
      const found = [...all].findLast((one) => nameOfIt(one) === name);
      if (found) {
        found.click();
        break;
      }
      await new Promise((done) => setTimeout(done, 30));
    }
    await new Promise((done) => setTimeout(done, 30));
  }
  scrollTo(0, 0);
}

function Set({
  coming,
  presses,
}: {
  readonly coming: Promise<Stage>;
  readonly presses: State['presses'];
}) {
  const { panel, place } = use(coming);
  const stand = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (stand.current && presses) void pressAll(stand.current, presses);
  }, [presses]);
  const page = panel.state.pages[keyOf(place)];
  if (page?.state !== 'ready') return <p>This example cannot be read.</p>;
  const { answer } = page;
  return (
    <PanelContext value={panel}>
      <div ref={stand} className="catalog-stand">
        <Items
          items={answer.page.items}
          can={answer.can}
          place={place}
          home={place}
          where="Example"
        />
      </div>
    </PanelContext>
  );
}

await learn();
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <Spoken>
      <Catalog />
    </Spoken>,
  );
}
