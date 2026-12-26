import type { SaveStep } from '../protocol.ts';
import { t } from '../text.ts';

/** What the server is doing with something that was sent. */
export function saying({ step, ...rest }: SaveStep, title: (plugin: string) => string): string {
  switch (step) {
    case 'checking':
      return t('Asking the plugins …');
    case 'asked':
      return t('Your server asks you in the game. Answer there to go on.');
    case 'saving':
      return t('Saving …');
    case 'looking':
      return t('The connection broke. Looking whether it arrived …');
    case 'in-force':
      return t('{title}: in force, being written to the disk …', {
        title: title('plugin' in rest ? rest.plugin : ''),
      });
  }
}
