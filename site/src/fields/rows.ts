import { useState } from 'react';

/** A steady key for each row of a list, so that a row keeps its state when others come and go. */
export function useRows(count: number) {
  const [state, setState] = useState(() => ({ keys: fresh(0, count), next: count }));
  let { keys } = state;
  if (keys.length !== count) {
    // Somebody else has changed the list, or it was undone.
    keys =
      count < keys.length
        ? keys.slice(0, count)
        : [...keys, ...fresh(state.next, count - keys.length)];
    setState({ keys, next: state.next + count });
  }
  return {
    keys,
    /** To be called with each change of the list. */
    arrange: (next: readonly (string | null)[]) =>
      setState({
        keys: next.map((key, index) => key ?? `row${state.next + index}`),
        next: state.next + next.length,
      }),
  };
}

const fresh = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => `row${from + index}`);
