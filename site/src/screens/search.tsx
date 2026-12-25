import { CommandPalette } from '@slop2gether/react/command-palette';
import { type RefObject, useEffect, useState } from 'react';
import { usePanel, usePart } from '../panel.ts';
import type { Hit } from '../protocol.ts';
import { addressOf, go } from '../route.ts';

/** Finds pages and settings of all plugins by name and explanation. */
export function Search({ dialog }: { readonly dialog: RefObject<HTMLDialogElement | null> }) {
  const { connection } = usePanel();
  const plugins = usePart((state) => state.start?.plugins);
  const [hits, setHits] = useState<readonly Hit[]>();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    // Asked when it opens for the first time, never before.
    const opened = () => {
      if (!element.open) return;
      connection.find().then(setHits, () => undefined);
    };
    element.addEventListener('toggle', opened);
    return () => element.removeEventListener('toggle', opened);
  }, [connection, dialog, plugins]);

  return (
    <CommandPalette
      ref={dialog}
      label="Search settings and pages"
      searchLabel="Search settings and pages"
      emptyMessage={hits ? 'Nothing has this name.' : 'Asking your server …'}
      items={(hits ?? []).map(({ place, path, title, help, group }) => ({
        value: addressOf(place, path ? new URLSearchParams({ at: path }) : undefined),
        label: title,
        group,
        ...(help && { description: help }),
        ...(path && { keywords: path }),
      }))}
      onAction={go}
    />
  );
}
