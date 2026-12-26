import type { Followed } from '../following.ts';
import { t } from '../text.ts';
import { TextButton } from './row.tsx';

/** That a value goes with what was typed, or why it does not. */
export function Follows({
  followed: { now, problem, canRetry },
  again,
  saved,
  wouldBe,
}: {
  readonly followed: Followed;
  readonly again: () => void;
  /** What is saved, where the other one is shown in its place. */
  readonly saved?: string;
  /** What it would be, where the saved one still stands in its field. */
  readonly wouldBe?: string;
}) {
  if (problem !== undefined) {
    return (
      <>
        {t('Shown as saved, without what you have typed. {why}', { why: problem })}
        {canRetry && (
          <>
            {' '}
            <TextButton label={t('Try again')} onClick={again}>
              {t('Try again')}
            </TextButton>
          </>
        )}
      </>
    );
  }
  if (!now) return t('Is worked out with what you have typed …');
  if (wouldBe !== undefined) {
    return t('Would be {value} with what you have typed', { value: wouldBe });
  }
  return saved === undefined
    ? t('With what you have typed. Nothing is saved yet.')
    : t('With what you have typed, not saved yet. Saved: {value}', { value: saved });
}
