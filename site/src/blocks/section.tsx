import { Card } from '@slop2gether/react/card';
import { FieldRow } from '../fields/row.tsx';
import type { BlockProps } from './register.tsx';

export function Section({ block, place, home, where: name }: BlockProps<'section'>) {
  return (
    <Card id={block.id} className="sp-section" heading={block.title} headingAs="h2">
      {block.help && <p className="sp-help">{block.help}</p>}
      <div className="sp-fields">
        {block.fields.map((field) => (
          <FieldRow
            key={field.path}
            place={place}
            home={home}
            where={name}
            field={field}
            bare={!('default' in field)}
          />
        ))}
      </div>
    </Card>
  );
}
