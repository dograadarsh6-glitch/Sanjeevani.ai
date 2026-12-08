import { useEffect, useState } from 'react';

/**
 * Debounces a rapidly changing value (such as search input) by `delayMs` milliseconds
 * to prevent redundant re-renders and heavy list filtering on every keystroke.
 */
export function useDebounce<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
