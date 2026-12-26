import { useEffect, useRef } from 'react';
import { peekAt, unpeek, type Peek } from '../lib/boardPeek';

/** Shows a position on the page's board while there is one (a new object for each), and takes it away with the component. */
export function useBoardPeek(p: Peek | undefined) {
  const shown = useRef<Peek | undefined>(undefined);
  useEffect(() => {
    if (p) peekAt(p);
    else if (shown.current) unpeek(shown.current);
    shown.current = p;
  }, [p]);
  useEffect(
    () => () => {
      if (shown.current) unpeek(shown.current);
      shown.current = undefined;
    },
    [],
  );
}
