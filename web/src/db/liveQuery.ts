import { createEffect, createSignal, onCleanup, type Accessor } from 'solid-js';
import { liveQuery } from 'dexie';

/**
 * Bridges a Dexie `liveQuery` Observable into a Solid 2.0 signal accessor.
 */
export function useLiveQuery<T>(
  querier: () => Promise<T> | T,
  initialValue: Exclude<T, Function>,
): Accessor<T> {
  const [value, setValue] = createSignal<T>(initialValue);
  const subscription = liveQuery(querier).subscribe({
    next: (result) => setValue(() => result),
    error: (err) => console.error('[cadence] liveQuery error:', err),
  });
  onCleanup(() => subscription.unsubscribe());
  return value;
}

/**
 * Reactive `liveQuery` bridge that resubscribes whenever `deps()` changes (Solid 2.0 effect split).
 */
export function useReactiveLiveQuery<D, T>(
  deps: () => D,
  querier: (dep: D) => Promise<T> | T,
  initialValue: Exclude<T, Function>,
): Accessor<T> {
  const [value, setValue] = createSignal<T>(initialValue);
  createEffect(deps, (currentDep) => {
    const subscription = liveQuery(() => querier(currentDep)).subscribe({
      next: (result) => setValue(() => result),
      error: (err) => console.error('[cadence] reactive liveQuery error:', err),
    });
    return () => subscription.unsubscribe();
  });
  return value;
}
