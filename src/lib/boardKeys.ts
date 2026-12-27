/**
 * The keys of the board screens, in one place: the same key does the same thing wherever it works (← → step,
 * Home End to the ends, Enter goes on), and ? lists them (components/KeysHelp). Each screen handles its own;
 * this is what they promise, so a key added to a screen goes here too.
 */
export type KeyScreen = 'builder' | 'review' | 'puzzle' | 'train' | 'endgame';

export interface KeyRow {
  keys: string[];
  what: string;
}

export const BOARD_KEYS: { screen: KeyScreen; title: string; rows: KeyRow[] }[] = [
  {
    screen: 'puzzle',
    title: 'A puzzle',
    rows: [
      { keys: ['←', '→'], what: 'Step back and forward' },
      { keys: ['Home', 'End'], what: 'The puzzle’s position (once it’s over, the game’s start), the end of your line' },
      { keys: ['Backspace'], what: 'Take back the move you wrote' },
      { keys: ['Enter'], what: 'Check your line, then the next puzzle (or Replay the solution)' },
      { keys: ['s'], what: 'Show the solution (it asks first)' },
    ],
  },
  {
    screen: 'train',
    title: 'Opening training',
    rows: [
      { keys: ['←', '→'], what: 'Look back through the line, and come back' },
      { keys: ['Home', 'End'], what: 'The line’s start, back to where you are' },
      { keys: ['h'], what: 'Show the move' },
      { keys: ['Enter'], what: 'Continue, at a line’s end (from an empty note too; Ctrl/⌘+Enter saves what you wrote and goes on)' },
    ],
  },
  {
    screen: 'review',
    title: 'A game’s review',
    rows: [
      { keys: ['←', '→'], what: 'Step back and forward' },
      { keys: ['Home', 'End'], what: 'The game’s start and end' },
      { keys: ['x'], what: 'Flip the board' },
      { keys: ['p'], what: 'Pass: skip a move, to show what the other side threatens (again takes it back)' },
      { keys: ['Esc'], what: 'Back to the game from a line you tried' },
    ],
  },
  {
    screen: 'builder',
    title: 'The builder',
    rows: [
      { keys: ['←', '→'], what: 'Step back and forward (at a branch, → lists the moves: the variation picker)' },
      { keys: ['↑', '↓'], what: 'The other moves from the same position, without stepping back' },
      { keys: ['Home', 'End'], what: 'The start, the end of the line' },
      { keys: ['a'], what: 'Add line: the moves on the board, to the chapter' },
      { keys: ['g'], what: 'Next gap' },
      { keys: ['x'], what: 'Flip the board' },
      { keys: ['↑', '↓'], what: 'In the variation picker: choose a move' },
      { keys: ['→', 'Enter'], what: 'In the variation picker: play it' },
      { keys: ['1–9'], what: 'In the variation picker: play that row' },
      { keys: ['←', 'Esc'], what: 'In the variation picker: close it' },
    ],
  },
  {
    screen: 'endgame',
    title: 'An endgame',
    rows: [
      { keys: ['←', '→'], what: 'Step back and forward' },
      { keys: ['Home', 'End'], what: 'The start, the end of the line' },
    ],
  },
];

/** Which board screen an address is (`#/games/<id>`, `#/puzzles?go=…`), for ? to list its keys first. */
export function keyScreen(hash: string): KeyScreen | undefined {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const [top, sub] = path.split('/');
  const q = new URLSearchParams(query);
  if (top === 'train') return 'train';
  if ((top === 'repertoire' && sub) || top === 'fix') return 'builder';
  if (top === 'games' && sub) return 'review';
  if ((top === 'puzzles' && q.has('go')) || (top === 'mistakes' && q.has('start'))) return 'puzzle';
  if (top === 'endgames' && q.has('drill')) return 'endgame';
  return undefined;
}

/**
 * The builder's two letters: a adds the moves on the board to the chapter, g goes to the next gap. Undefined while
 * there's nothing for the key to do, as its button isn't there then either: `closed` (playing from memory, or a
 * question about where the line goes or a move's note is open), nothing `unsaved`, no gaps left. A held key acts once.
 */
export function builderKey(e: { key: string; repeat?: boolean }, on: { closed: boolean; unsaved: boolean; gapsLeft: number }): 'add' | 'gap' | undefined {
  if (e.repeat || on.closed) return undefined;
  const k = e.key.toLowerCase();
  if (k === 'a') return on.unsaved ? 'add' : undefined;
  if (k === 'g') return on.gapsLeft > 0 ? 'gap' : undefined;
  return undefined;
}

/**
 * What Enter does in a move's note: with nothing written it goes on (a new line there is no use, and the box has
 * the cursor by itself after a miss), Ctrl/⌘+Enter saves what's written, and anything else is typing.
 */
export function enterInNote(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey?: boolean; isComposing?: boolean }, text: string): 'go' | 'save' | undefined {
  if (e.key !== 'Enter' || e.isComposing) return undefined;
  if (!text.trim()) return e.shiftKey ? undefined : 'go';
  return e.ctrlKey || e.metaKey ? 'save' : undefined;
}
