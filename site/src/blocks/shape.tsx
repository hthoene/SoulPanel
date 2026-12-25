import { Skeleton } from '@slop2gether/react/skeleton';

/** The shape of something that is still on its way. It appears only if that takes a moment. */
export function Shape() {
  return (
    <div className="sp-shape" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => (
        <div key={n}>
          <Skeleton />
          <Skeleton />
        </div>
      ))}
    </div>
  );
}
