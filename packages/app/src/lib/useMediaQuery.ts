import { useSyncExternalStore } from 'react';

/** The width from which the page has a right-hand column. `style.css` and `resultUx.css` use the same number in their `@media (min-width: 80rem)` rules. */
export const WIDE_RAIL_QUERY = '(min-width: 80rem)';

/** Whether a media query matches now, kept current while the window is resized. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', notify);
      return () => list.removeEventListener('change', notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
