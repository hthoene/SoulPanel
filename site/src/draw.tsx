import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { Spoken } from './language.tsx';
import type { Connection } from './connection.ts';

export function draw(connection: Connection, inside: () => Promise<ComponentType>): void {
  const root = document.getElementById('root');
  if (root)
    createRoot(root).render(
      <Spoken>
        <App connection={connection} inside={inside} />
      </Spoken>,
    );
}
