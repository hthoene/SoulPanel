import { Button } from '@slop2gether/react/button';
import { Card } from '@slop2gether/react/card';
import { Checkbox } from '@slop2gether/react/checkbox';
import { FileInput } from '@slop2gether/react/file-input';
import { FormField } from '@slop2gether/react/form-field';
import { Select } from '@slop2gether/react/select';
import { useId, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { emptyField } from '../parts/file-field.ts';
import { CheckIcon } from '../parts/icons.tsx';
import { usePanel, usePart } from '../panel.ts';
import { readPlace } from '../read/answers.ts';
import { at, flag, maps, number, text } from '../read/parts.ts';
import { ownAddress, replace, useRoute } from '../route.ts';
import { MOST_PLACES, placesIn, pluginOf, takeOver } from '../settings-file.ts';
import { locale, plural, t } from '../text.ts';
import { nameToSave, saveFile } from '../transfers.ts';
import type { Fields } from '../wire/news.ts';
import { OwnHeader } from './own.tsx';
import { Change } from './told-change.tsx';

/** As the server takes it. */
const MOST_BYTES = 512 << 10;

/** All settings of a plugin into a file, and out of one with a comparison first. */
export function SettingsFileScreen() {
  const start = usePart((state) => state.start);
  const { query } = useRoute();
  const usable = start?.plugins.filter(({ settings }) => settings.size) ?? [];
  const plugin = usable.find(({ id }) => id === query.get('plugin')) ?? usable[0];
  const choose = (id: string) =>
    replace(ownAddress('settings-file', new URLSearchParams({ plugin: id })));
  return (
    <>
      <OwnHeader
        title={t('Settings as a file')}
        help={t('For a copy of the settings of a plugin, or to take them to another server.')}
      />
      <div className="sp-blocks sp-settings-file">
        {!plugin && (
          <p className="sp-help">{t('There is no plugin whose settings you may take along.')}</p>
        )}
        {plugin && usable.length > 1 && (
          <FormField label={t('Plugin')}>
            <Select value={plugin.id} onChange={(event) => choose(event.currentTarget.value)}>
              {usable.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        {plugin?.settings.has('export') && (
          <Save key={`save ${plugin.id}`} plugin={plugin.id} title={plugin.title} />
        )}
        {plugin && usable.some(({ settings }) => settings.has('import')) && (
          <Load
            plugin={plugin.id}
            offered={usable.filter(({ settings }) => settings.has('import')).map(({ id }) => id)}
            onPlugin={choose}
          />
        )}
      </div>
    </>
  );
}

function Save({ plugin, title }: { readonly plugin: string; readonly title: string }) {
  const { connection } = usePanel();
  const online = usePart((state) => state.online);
  const [isBusy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ name: string; left: readonly Fields[] }>();
  const [problem, setProblem] = useState<string>();

  async function save() {
    if (isBusy) return;
    setBusy(true);
    setProblem(undefined);
    setSaved(undefined);
    try {
      const answer = await connection.ask({ ask: 'settings', plugin });
      const sheet = text(answer, 'text');
      if (sheet === undefined) {
        throw new NoAnswer(t('Your server gave an answer this site does not understand.'));
      }
      const name = nameToSave(`${(text(answer, 'name') ?? plugin).replace(/\.json$/i, '')}.json`);
      saveFile(name, new Blob([sheet], { type: 'application/json' }));
      setSaved({ name, left: maps(answer, 'left') });
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      setProblem(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card headingAs="h2" heading={t('Save as a file')}>
      <div className="sp-form">
        <p className="sp-help">
          {t(
            'Every setting of {title} you may see. Passwords and other secrets are never in it, nor what players have made.',
            { title },
          )}
        </p>
        <div className="sp-actions">
          <Button disabled={!online} aria-disabled={isBusy} onClick={() => void save()}>
            {t('Save the settings of {title}', { title })}
          </Button>
        </div>
        <div role="status">
          {isBusy && <p>{t('Your server puts them together …')}</p>}
          {problem !== undefined && <p className="sp-problem">{problem}</p>}
          {saved && (
            <p className="sp-done">
              <CheckIcon />
              <span>
                <bdi>{saved.name}</bdi>{' '}
                <span className="sp-help">{t('was saved by your browser')}</span>
              </span>
            </p>
          )}
        </div>
        {saved && <Left all={saved.left} />}
      </div>
    </Card>
  );
}

/** What is not in a file, or cannot be taken from it, each with its reason. */
function Left({ all }: { readonly all: readonly Fields[] }) {
  const panel = usePanel();
  if (!all.length) return null;
  return (
    <section className="sp-left">
      <h3>{plural(all.length, '{n} value is left out', '{n} values are left out')}</h3>
      <ul>
        {all.map((one, index) => {
          const what = text(one, 'title') ?? text(one, 'path');
          return (
            <li key={index}>
              <strong>
                {[text(one, 'object') ?? panel.titleOf(readPlace(one)), what]
                  .filter(Boolean)
                  .join(' · ')}
              </strong>{' '}
              <span className="sp-help">{text(one, 'text')}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type Compared = {
  readonly name: string;
  readonly plugin: string;
  readonly changes: readonly Fields[];
  readonly left: readonly Fields[];
  readonly same: number;
};

function Load({
  plugin,
  offered,
  onPlugin,
}: {
  readonly plugin: string;
  readonly offered: readonly string[];
  readonly onPlugin: (id: string) => void;
}) {
  const panel = usePanel();
  const online = usePart((state) => state.online);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [compared, setCompared] = useState<Compared>();
  const [taken, setTaken] = useState<number>();
  const shown = compared?.plugin === plugin ? compared : undefined;

  async function compare(file: File) {
    setBusy(true);
    setProblem(undefined);
    setCompared(undefined);
    setTaken(undefined);
    try {
      const sheet = await file.text().catch(() => {
        throw new NoAnswer(t('This browser cannot read the file any more. Choose it again.'));
      });
      const said = pluginOf(sheet);
      // Nobody has to choose first what the file says by itself.
      const of = said !== undefined && offered.includes(said) ? said : plugin;
      const answer = await panel.connection.ask({ ask: 'settings', plugin: of, text: sheet });
      if (of !== plugin) onPlugin(of);
      setCompared({
        name: file.name,
        plugin: of,
        changes: maps(answer, 'changes'),
        left: maps(answer, 'left'),
        same: number(answer, 'same') ?? 0,
      });
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      setProblem(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card headingAs="h2" heading={t('Import from a file')}>
      <div className="sp-form">
        <p className="sp-help">
          {t('First you see what would be different here. Nothing changes until you save it.')}
        </p>
        <FormField
          label={t('File with settings')}
          hint={t('As SoulPanel has saved it, on this server or on another one.')}
        >
          <FileInput
            accept=".json"
            validateAccept
            minFileSize={1}
            maxFileSize={MOST_BYTES}
            binary
            locale={locale()}
            formatError={t('This kind of file is not taken here.')}
            minSizeError={t('This file is empty.')}
            dropLabel={
              online ? t('Choose a file or drop it here') : t('This waits for the connection.')
            }
            aria-disabled={isBusy || !online}
            onChange={({ currentTarget: input }) => {
              const file = input.files?.[0];
              const fits = file && /\.json$/i.test(file.name) && file.size <= MOST_BYTES;
              if (!fits || !file.size) return;
              emptyField(input);
              void compare(file);
            }}
          />
        </FormField>
        <div role="status">
          {isBusy && <p>{t('Your server compares it with what it has …')}</p>}
          {problem !== undefined && <p className="sp-problem">{problem}</p>}
          {taken !== undefined && (
            <p className="sp-done">
              <CheckIcon />
              <span>
                {plural(
                  taken,
                  '{n} change is in the bar below. Look at it and save.',
                  '{n} changes are in the bar below. Look at them and save.',
                )}
              </span>
            </p>
          )}
        </div>
        {shown && taken === undefined && (
          <Comparison
            key={shown.name}
            compared={shown}
            onTake={(changes) => {
              const { length } = changes;
              takeOver(
                panel,
                changes,
                plural(length, '{n} change taken over', '{n} changes taken over'),
              );
              setTaken(length);
            }}
          />
        )}
      </div>
    </Card>
  );
}

const indexOf = (change: Fields) => number(change, 'index') ?? -1;

/** What would be different, with a tick at each that is wanted. */
function Comparison({
  compared: { name, changes, left, same },
  onTake,
}: {
  readonly compared: Compared;
  readonly onTake: (changes: readonly Fields[]) => void;
}) {
  const [without, setWithout] = useState<ReadonlySet<number>>(new Set());
  const id = useId();
  const wanted = changes.filter((change) => !without.has(indexOf(change)));
  const tooMany = placesIn(wanted) > MOST_PLACES;
  const facts = [
    changes.length
      ? plural(changes.length, '{n} value is different', '{n} values are different')
      : t('Nothing is different'),
    same > 0 && plural(same, '{n} is the same', '{n} are the same'),
  ].filter(Boolean);
  return (
    <section className="sp-compared" aria-labelledby={id}>
      <h3 id={id}>
        <bdi>{name}</bdi>
      </h3>
      <p role="status">{facts.join(', ')}.</p>
      {changes.length > 1 && (
        <div className="sp-actions">
          <Button onClick={() => setWithout(new Set())}>{t('Take all')}</Button>
          <Button onClick={() => setWithout(new Set(changes.map(indexOf)))}>
            {t('Take none')}
          </Button>
        </div>
      )}
      {changes.length > 0 && (
        <div className="sp-changes sp-taking">
          {[...Map.groupBy(changes, (change) => text(change, 'where') ?? '')].map(
            ([where, own]) => (
              <section key={where}>
                <h3>{where}</h3>
                <ul>
                  {own.map((change) => {
                    const index = indexOf(change);
                    return (
                      <li key={index}>
                        <label className="s2g-choice">
                          <Checkbox
                            checked={!without.has(index)}
                            onChange={(event) => {
                              const next = new Set(without);
                              if (event.currentTarget.checked) next.delete(index);
                              else next.add(index);
                              setWithout(next);
                            }}
                          />
                          <span>
                            <Change change={asProposed(change)} />
                            {flag(change, 'proposes') && (
                              <span className="sp-change-note">
                                {t('Is proposed; somebody else decides')}
                              </span>
                            )}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ),
          )}
        </div>
      )}
      <Left all={left} />
      {tooMany && (
        <p className="sp-problem">
          {t('{n} objects can be changed at once. Take the others afterwards.', { n: MOST_PLACES })}
        </p>
      )}
      {changes.length > 0 && (
        <Button
          variant="primary"
          disabled={!wanted.length || tooMany}
          onClick={() => onTake(wanted)}
        >
          {wanted.length
            ? plural(wanted.length, 'Take over {n} change', 'Take over {n} changes')
            : t('Choose what to take over')}
        </Button>
      )}
    </section>
  );
}

/** In a proposal what is there now is called what it was. */
const asProposed = (change: Fields): Fields => ({ ...change, was: at(change, 'now') ?? null });
