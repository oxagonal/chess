/** Words of a note, the squares they name circled on the board while you point at them (or for a moment, tapped). */
import { Fragment, useEffect, useMemo, useRef } from 'react';
import { TAP_MS, pointSquare, squareParts } from '../lib/pointedSquare';

export function SquareWords({ text }: { text: string }) {
  const parts = useMemo(() => squareParts(text), [text]);
  // (Taken off the page while pointed at, it takes its circle away.)
  const pointing = useRef(false);
  const touched = useRef(false);
  useEffect(() => () => {
    if (pointing.current) pointSquare(undefined);
  }, []);
  return parts.map((p, i) =>
    p.square ? (
      <span
        key={i}
        className="note-square"
        onPointerEnter={(e) => {
          if (e.pointerType !== 'mouse') return;
          pointing.current = true;
          pointSquare(p.square);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'mouse') return;
          pointing.current = false;
          pointSquare(undefined);
        }}
        onPointerDown={(e) => (touched.current = e.pointerType !== 'mouse')}
        // (A tap shows the square, as a tap on a move shows its position; the other words open the note to write in.)
        onClick={(e) => {
          if (!touched.current) return;
          e.stopPropagation();
          pointSquare(p.square, TAP_MS);
        }}
      >
        {p.text}
      </span>
    ) : (
      <Fragment key={i}>{p.text}</Fragment>
    ),
  );
}
