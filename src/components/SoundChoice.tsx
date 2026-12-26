import { useEffect } from 'react';
import { loadSounds, previewSound, setSound, useSound } from '../services/boardSound';

/** Settings → Board: sounds on or off, and how loud, on this device. */
export function SoundChoice() {
  const { on, volume } = useSound();
  // (No board on this page to fetch them: ready for the slider's sample.)
  useEffect(loadSounds, [on]);
  return (
    <>
      <label className="check" title="A wooden sound when a piece lands, a harder one for a capture, and a slide for castling. For this device only.">
        <input type="checkbox" checked={on} onChange={(e) => setSound({ on: e.target.checked })} />
        Sounds when pieces move
      </label>
      {on && (
        <label className="row sound-volume">
          <span>Volume</span>
          <input type="range" min={0} max={100} step={5} value={volume} onChange={(e) => setSound({ volume: Number(e.target.value) })} onPointerUp={previewSound} onKeyUp={previewSound} />
          <span className="muted small">A phone on silent stays silent.</span>
        </label>
      )}
    </>
  );
}
