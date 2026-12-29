import { useLayoutEffect, useState, type ComponentType, type ReactNode } from 'react';

/**
 * A component whose code is fetched when it's first drawn (or ahead of that, with `fetch`), and drawn the moment it's in.
 *
 * Not React's `lazy`: inside a Suspense, once its fallback has shown, React keeps it there for 300 ms, even when the code
 * came in 5. Every page opened in the app's first seconds, and the first builder or review on a computer, waited that long.
 */
export function late<P extends object>(load: () => Promise<ComponentType<P>>, waiting: ReactNode = null): ComponentType<P> & { fetch: () => Promise<unknown> } {
  let loaded: ComponentType<P> | undefined;
  const fetch = () => load().then((C) => (loaded = C));
  function Late(props: P) {
    // (Fixed for its life once it's in, so it never mounts again half way.)
    const [{ C, error }, set] = useState<{ C?: ComponentType<P>; error?: unknown }>(() => ({ C: loaded }));
    useLayoutEffect(() => {
      if (C) return;
      let on = true;
      fetch().then(
        (C) => on && set({ C }),
        (error: unknown) => on && set({ error: error ?? new Error('The page could not be loaded') }),
      );
      return () => {
        on = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // (The error boundary around it says what to do: a file gone since an update means the new version.)
    if (error) throw error;
    return C ? <C {...props} /> : waiting;
  }
  return Object.assign(Late, { fetch });
}
