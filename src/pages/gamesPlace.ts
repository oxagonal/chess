/**
 * Where the Games list was left: its address, filters and all. A game's "← Games" goes back there,
 * and so does the Games tab from a game (the app sends that to the plain list).
 */
import { href } from '../router';

const KEY = 'chess-prep:gamesList';
let listHash: string | undefined;
/** The Games tab's last page was a game (or the over-the-board editor), not the list. */
let inGame = false;

/** The list is on screen at this address. */
export function rememberGamesList(hash: string) {
  listHash = hash;
  try {
    sessionStorage.setItem(KEY, hash);
  } catch {
    /* storage unavailable: kept until a reload */
  }
}

/** The list as you left it (this session), else the plain list. */
export function gamesListHref(): string {
  if (listHash === undefined) {
    try {
      listHash = sessionStorage.getItem(KEY) ?? undefined;
    } catch {
      /* storage unavailable */
    }
  }
  return listHash ?? href('games');
}

/** A game (or the editor) of the Games tab is on screen, or the list. */
export function setInGame(v: boolean) {
  inGame = v;
}

/**
 * Opening the plain list right after a game: the address to go back to instead (the list's filters),
 * if there's one to go back to.
 */
export function listToRestore(query: URLSearchParams): string | undefined {
  if (!inGame || query.toString()) return undefined;
  const h = gamesListHref();
  return h !== href('games') ? h : undefined;
}
