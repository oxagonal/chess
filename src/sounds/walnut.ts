/** The board's sounds, in one file of their own that's fetched only when a board is on screen and sounds are on (18 KB). */
import capture1 from './walnut/capture-1.flac?inline';
import capture2 from './walnut/capture-2.flac?inline';
import capture3 from './walnut/capture-3.flac?inline';
import castle from './walnut/castle.flac?inline';
import move1 from './walnut/move-1.flac?inline';
import move2 from './walnut/move-2.flac?inline';
import move3 from './walnut/move-3.flac?inline';
import move4 from './walnut/move-4.flac?inline';
import type { SoundKind } from '../lib/moveSound';

const files: Record<SoundKind, string[]> = { move: [move1, move2, move3, move4], capture: [capture1, capture2, capture3], castle: [castle] };
export default files;
