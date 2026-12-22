/**
 * The Games list's search box: type anything and it's read as what it looks like, every part having to hold.
 *   blitz, bullet, rapid, classical, daily          the time control
 *   3+0, 5+3, 180+2, 3 min                          the clock (minutes, or seconds when it's 30 or more)
 *   won, lost, draw                                  your result
 *   white, black                                     your color
 *   lichess, chess.com, otb                          the site
 *   checkmate, resigned, on time, stalemate, …       how it ended
 *   rated, unrated, reviewed, not reviewed
 *   2025, march, today, yesterday, this week, this month
 *   >2000, <1800, 2000-2200, 2100+                   the opponent's rating
 *   under 30 moves, over 60 moves                    the game's length (full moves)
 *   Nxe5, O-O, e4 e5 Nf3, 1.e4 c6 2.d4               a move played (by either side, any time), a run of moves in that
 *                                                    order, or (numbered) the game's own moves from there; a comma
 *                                                    keeps moves apart ("Bf5, gxf4": both played, anywhere)
 *   a FEN                                            a position reached (the explorer's search, any move order)
 *   "caro kann", najdorf, B12, a name, an event      anything else: the opponent, the opening (the book's name, its
 *                                                    ECO code, your own name for it) or the event
 * Pure: the page gives it each game's opening name and the time. */
import type { GameSource, StoredGame } from './types';

export type EndKind = 'mate' | 'resign' | 'time' | 'stalemate' | 'repetition' | 'agreed' | 'insufficient' | 'abandoned';

export type SearchTerm = { raw: string } & (
  | { kind: 'tc'; value: string }
  | { kind: 'clock'; seconds: number; inc?: number }
  | { kind: 'result'; value: 'win' | 'draw' | 'loss' }
  | { kind: 'color'; value: 'white' | 'black' }
  | { kind: 'site'; value: GameSource }
  | { kind: 'end'; value: EndKind }
  | { kind: 'rated'; value: boolean }
  | { kind: 'reviewed'; value: boolean }
  | { kind: 'year'; value: number }
  | { kind: 'month'; value: number }
  | { kind: 'since'; from: number; to?: number; label: string }
  | { kind: 'rating'; min?: number; max?: number }
  | { kind: 'length'; min?: number; max?: number }
  | { kind: 'moves'; sans: string[]; at?: number }
  | { kind: 'fen'; fen: string }
  | { kind: 'opponent'; value: string }
  | { kind: 'text'; value: string }
);

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const TIME_CLASSES: Record<string, string> = { bullet: 'bullet', blitz: 'blitz', rapid: 'rapid', classical: 'classical', daily: 'correspondence', correspondence: 'correspondence' };
const RESULTS: Record<string, 'win' | 'draw' | 'loss'> = { won: 'win', win: 'win', wins: 'win', victory: 'win', victories: 'win', lost: 'loss', loss: 'loss', losses: 'loss', lose: 'loss', draw: 'draw', draws: 'draw', drawn: 'draw', drew: 'draw' };
const ENDS: Record<string, EndKind> = {
  checkmate: 'mate',
  checkmated: 'mate',
  mate: 'mate',
  mated: 'mate',
  resigned: 'resign',
  resign: 'resign',
  resigns: 'resign',
  resignation: 'resign',
  timeout: 'time',
  flag: 'time',
  flagged: 'time',
  stalemate: 'stalemate',
  repetition: 'repetition',
  agreed: 'agreed',
  agreement: 'agreed',
  abandoned: 'abandoned',
  insufficient: 'insufficient',
};
/** Words that only join the others ("games as white in march"). */
const FILLER = new Set(['in', 'as', 'with', 'game', 'games', 'the', 'my', 'i', 'and', 'by', 'on', 'of', 'a', 'played', 'from', 'where', 'that']);

const FEN = /[rnbqkpRNBQKP1-8]{1,8}(?:\/[rnbqkpRNBQKP1-8]{1,8}){7}(?:\s+[wb](?:\s+(?:[KQkq]{1,4}|-))?(?:\s+(?:[a-h][36]|-))?(?:\s+\d+\s+\d+)?)?/;
const FIGURINES: Record<string, string> = { '♔': 'K', '♚': 'K', '♕': 'Q', '♛': 'Q', '♖': 'R', '♜': 'R', '♗': 'B', '♝': 'B', '♘': 'N', '♞': 'N', '♙': '', '♟': '' };
const SAN = /^(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?|O-O(?:-O)?)[+#]?[!?]*$/;
/** A move number: "12." or "12..." (its move may follow it in the same word). */
const NUMBER = /^(\d{1,3})(\.{1,3}|…)(.*)$/;

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A move as typed, made comparable: figurines to letters, 0-0 to O-O, no check or symbols. */
export function normalSan(s: string): string {
  return s
    .replace(/[♔♚♕♛♖♜♗♝♘♞♙♟]/g, (c) => FIGURINES[c] ?? c)
    .replace(/0-0-0/g, 'O-O-O')
    .replace(/0-0/g, 'O-O')
    .replace(/[+#!?]+$/g, '');
}

/** Read the search box into its parts (empty: nothing to search). */
export function parseSearch(query: string): SearchTerm[] {
  const out: SearchTerm[] = [];
  let rest = query;
  const take = (re: RegExp, make: (m: RegExpMatchArray) => SearchTerm | undefined) => {
    for (;;) {
      const m = rest.match(re);
      if (!m || m.index === undefined) return;
      const t = make(m);
      if (!t) return;
      out.push(t);
      rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
    }
  };
  // A pasted position first (its slashes and digits would read as other things).
  take(FEN, (m) => ({ kind: 'fen', fen: m[0].trim(), raw: m[0].trim() }));
  // "Quoted words" stay together, as text.
  take(/"([^"]+)"/, (m) => ({ kind: 'text', value: m[1].trim(), raw: m[0] }));
  // Phrases of more than one word.
  take(/\b(?:on time|out of time|lost on time)\b/i, (m) => {
    if (/lost/i.test(m[0])) out.push({ kind: 'result', value: 'loss', raw: 'lost' });
    return { kind: 'end', value: 'time', raw: m[0] };
  });
  take(/\bover[ -]the[ -]board\b/i, (m) => ({ kind: 'site', value: 'otb', raw: m[0] }));
  take(/\bchess\.?\s?com\b/i, (m) => ({ kind: 'site', value: 'chesscom', raw: m[0] }));
  take(/\b(?:not reviewed|to review|unreviewed)\b/i, (m) => ({ kind: 'reviewed', value: false, raw: m[0] }));
  take(/\b(?:this|last) (?:week|month)\b|\btoday\b|\byesterday\b/i, (m) => sinceTerm(m[0]));
  take(/\b(?:under|fewer than|less than|<)\s*(\d{1,3})\s*moves?\b/i, (m) => ({ kind: 'length', max: Number(m[1]) - 1, raw: m[0] }));
  take(/\b(?:over|more than|>)\s*(\d{1,3})\s*moves?\b/i, (m) => ({ kind: 'length', min: Number(m[1]) + 1, raw: m[0] }));
  take(/\b(\d{1,3})\s*moves?\b/i, (m) => ({ kind: 'length', min: Number(m[1]), max: Number(m[1]), raw: m[0] }));
  take(/(?<![\w.])(\d{1,4})\s*\+\s*(\d{1,2})(?![\w.])/, (m) => ({ kind: 'clock', seconds: clockSeconds(Number(m[1])), inc: Number(m[2]), raw: m[0] }));
  take(/\b(\d{1,3})\s*(?:min|mins|minutes|m)\b/i, (m) => ({ kind: 'clock', seconds: Number(m[1]) * 60, raw: m[0] }));
  take(/(?<![\w])(\d{3,4})\s*[-–]\s*(\d{3,4})(?![\w])/, (m) => ({ kind: 'rating', min: Number(m[1]), max: Number(m[2]), raw: m[0] }));
  take(/(?:>=?|≥)\s*(\d{3,4})\b/, (m) => ({ kind: 'rating', min: Number(m[1]), raw: m[0] }));
  take(/(?:<=?|≤)\s*(\d{3,4})\b/, (m) => ({ kind: 'rating', max: Number(m[1]), raw: m[0] }));
  take(/\b(\d{3,4})\+(?![\d])/, (m) => ({ kind: 'rating', min: Number(m[1]), raw: m[0] }));
  // Then word by word: keywords, moves (a run of them is one part), names and openings.
  // (A comma ends a line of moves: "Bf5, gxf4" are two moves played anywhere, "e4 e5 Nf3" one line.)
  const words = rest.split(/(,)|[\s;]+/).filter(Boolean);
  let run: { sans: string[]; at?: number; raw: string[] } | undefined;
  let opponentNext = false;
  const endRun = () => {
    if (run?.sans.length) out.push({ kind: 'moves', sans: run.sans, ...(run.at !== undefined ? { at: run.at } : {}), raw: run.raw.join(' ') });
    run = undefined;
  };
  for (const word of words) {
    if (word === ',') {
      endRun();
      continue;
    }
    const lower = plain(word);
    // A move number, maybe with its move ("1.e4", "12...Nf6"): starts a numbered run.
    const num = word.match(NUMBER);
    if (num && Number(num[1]) > 0) {
      const ply = (Number(num[1]) - 1) * 2 + (num[2].length > 1 ? 1 : 0);
      // A number that carries the line on keeps it going (1.e4 c6 2.d4); any other starts a line of its own.
      if (run && (run.at === undefined ? run.sans.length > 0 : run.at + run.sans.length !== ply)) endRun();
      if (!run) run = { sans: [], at: ply, raw: [] };
      else if (run.at === undefined) run.at = ply;
      run.raw.push(word);
      const san = num[3] && normalSan(num[3]);
      if (san && SAN.test(san)) run.sans.push(san);
      continue;
    }
    const san = normalSan(word);
    if (SAN.test(san)) {
      if (!run) run = { sans: [], raw: [] };
      run.sans.push(san);
      run.raw.push(word);
      continue;
    }
    endRun();
    if (lower === 'vs' || lower === 'against' || lower === 'versus') {
      opponentNext = true;
      continue;
    }
    if (opponentNext) {
      opponentNext = false;
      out.push({ kind: 'opponent', value: word, raw: word });
      continue;
    }
    if (lower in TIME_CLASSES) out.push({ kind: 'tc', value: TIME_CLASSES[lower], raw: word });
    else if (lower in RESULTS) out.push({ kind: 'result', value: RESULTS[lower], raw: word });
    else if (lower === 'white' || lower === 'black') out.push({ kind: 'color', value: lower, raw: word });
    else if (lower === 'lichess') out.push({ kind: 'site', value: 'lichess', raw: word });
    else if (lower === 'chesscom') out.push({ kind: 'site', value: 'chesscom', raw: word });
    else if (lower === 'otb') out.push({ kind: 'site', value: 'otb', raw: word });
    else if (lower in ENDS) out.push({ kind: 'end', value: ENDS[lower], raw: word });
    else if (lower === 'rated') out.push({ kind: 'rated', value: true, raw: word });
    else if (lower === 'unrated' || lower === 'casual') out.push({ kind: 'rated', value: false, raw: word });
    else if (lower === 'reviewed') out.push({ kind: 'reviewed', value: true, raw: word });
    else if (/^(19[89]\d|20\d\d)$/.test(lower)) out.push({ kind: 'year', value: Number(lower), raw: word });
    else if (monthOf(lower) !== undefined) out.push({ kind: 'month', value: monthOf(lower)!, raw: word });
    else if (FILLER.has(lower)) continue;
    else out.push({ kind: 'text', value: word, raw: word });
  }
  endRun();
  return out;
}

/** "180+2" is seconds, "3+2" minutes. */
const clockSeconds = (n: number) => (n >= 30 ? n : n * 60);

function monthOf(word: string): number | undefined {
  if (word.length < 3) return undefined;
  const i = MONTHS.findIndex((m) => m.startsWith(word) && (word.length >= 3 || m === word));
  return i >= 0 && (word.length >= 3 || MONTHS[i] === word) ? i : undefined;
}

const DAY = 86_400_000;
function sinceTerm(raw: string, now = Date.now()): SearchTerm {
  const r = raw.toLowerCase();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  if (r === 'today') return { kind: 'since', from: today, label: 'Today', raw };
  if (r === 'yesterday') return { kind: 'since', from: today - DAY, to: today, label: 'Yesterday', raw };
  if (r.endsWith('week')) {
    const monday = today - ((start.getDay() + 6) % 7) * DAY;
    return r.startsWith('this') ? { kind: 'since', from: monday, label: 'This week', raw } : { kind: 'since', from: monday - 7 * DAY, to: monday, label: 'Last week', raw };
  }
  const first = new Date(start.getFullYear(), start.getMonth(), 1).getTime();
  const prev = new Date(start.getFullYear(), start.getMonth() - 1, 1).getTime();
  return r.startsWith('this') ? { kind: 'since', from: first, label: 'This month', raw } : { kind: 'since', from: prev, to: first, label: 'Last month', raw };
}

/** How a game ended, from what the site said (Lichess's status, Chess.com's result for the side that lost). */
export function endOf(g: Pick<StoredGame, 'termination'>): EndKind | undefined {
  const t = (g.termination ?? '').toLowerCase();
  if (t === 'mate' || t === 'checkmated') return 'mate';
  if (t === 'resign' || t === 'resigned') return 'resign';
  if (t === 'outoftime' || t === 'timeout' || t === 'timevsinsufficient') return 'time';
  if (t === 'stalemate') return 'stalemate';
  if (t === 'repetition') return 'repetition';
  if (t === 'agreed' || t === 'draw') return 'agreed';
  if (t === 'insufficient' || t === '50move') return 'insufficient';
  if (t === 'abandoned' || t === 'nostart' || t === 'aborted') return 'abandoned';
  return undefined;
}

/** Common clocks (seconds), for a game's own when it wasn't kept: the nearest to its first clock readings. */
const CLOCKS = [15, 30, 60, 120, 180, 300, 420, 600, 900, 1200, 1500, 1800, 2700, 3600, 5400];

/** A game's clock: as kept ("180+2"), else its starting time worked out from its first clock readings. */
export function clockOf(g: Pick<StoredGame, 'timeControl' | 'clocks'>): { seconds: number; inc?: number } | undefined {
  const m = g.timeControl?.match(/^(\d+)\+(\d+)$/);
  if (m) return { seconds: Number(m[1]), inc: Number(m[2]) };
  const first = Math.max(g.clocks?.[0] ?? 0, g.clocks?.[1] ?? 0);
  if (!first) return undefined;
  return { seconds: CLOCKS.reduce((a, b) => (Math.abs(b - first) < Math.abs(a - first) ? b : a)) };
}

/** A move as written in a game against one as typed: the same piece to the same square (what's typed must hold). */
export function sameMove(played: string, typed: string): boolean {
  const a = normalSan(played);
  const b = normalSan(typed);
  if (a === b) return true;
  if (b.startsWith('O-O') || a.startsWith('O-O')) return false;
  const parse = (s: string) => {
    const m = s.match(/^([KQRBN])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=?([QRBN]))?$/);
    return m && { piece: m[1] ?? 'P', file: m[2], rank: m[3], capture: !!m[4], dest: m[5], promo: m[6] };
  };
  const p = parse(a);
  const t = parse(b);
  if (!p || !t || p.piece !== t.piece || p.dest !== t.dest) return false;
  if (t.capture && !p.capture) return false;
  if (t.promo && t.promo !== p.promo) return false;
  // (A pawn capture names its file; a piece's own file or rank only where the game wrote one.)
  if (t.file && p.file && t.file !== p.file) return false;
  if (t.piece === 'P' && t.capture && t.file && !p.file) return false;
  if (t.rank && p.rank && t.rank !== p.rank) return false;
  return true;
}

/** Whether a game played these moves: in a row anywhere, or (`at`) from that move of the game. */
export function playedMoves(sans: readonly string[], typed: readonly string[], at?: number): boolean {
  const fits = (from: number) => typed.every((t, i) => from + i < sans.length && sameMove(sans[from + i], t));
  if (at !== undefined) return fits(at);
  for (let i = 0; i + typed.length <= sans.length; i++) if (fits(i)) return true;
  return false;
}

export interface SearchContext {
  /** The game's opening, as the list shows it (your name for it, else the book's). */
  openingOf: (g: StoredGame) => string | undefined;
}

const opponentOf = (g: Pick<StoredGame, 'userColor' | 'white' | 'black'>) => (g.userColor === 'white' ? g.black : g.white);
const opponentElo = (g: Pick<StoredGame, 'userColor' | 'whiteElo' | 'blackElo'>) => (g.userColor === 'white' ? g.blackElo : g.whiteElo);

/** Whether a game is what one part of the search asks for (a position is the page's own search, so it passes here). */
export function termMatches(t: SearchTerm, g: StoredGame, ctx: SearchContext): boolean {
  switch (t.kind) {
    case 'tc':
      return g.timeClass === t.value || (t.value === 'correspondence' && g.timeClass === 'daily');
    case 'clock': {
      const c = clockOf(g);
      return !!c && c.seconds === t.seconds && (t.inc === undefined || c.inc === undefined || c.inc === t.inc);
    }
    case 'result':
      return (t.value === 'win' ? 1 : t.value === 'draw' ? 0.5 : 0) === g.userScore;
    case 'color':
      return g.userColor === t.value;
    case 'site':
      return g.source === t.value;
    case 'end':
      return endOf(g) === t.value;
    case 'rated':
      return !!g.rated === t.value;
    case 'reviewed':
      return !!g.reviewedAt === t.value;
    case 'year':
      return new Date(g.playedAt).getFullYear() === t.value;
    case 'month':
      return new Date(g.playedAt).getMonth() === t.value;
    case 'since':
      return g.playedAt >= t.from && (t.to === undefined || g.playedAt < t.to);
    case 'rating': {
      const r = opponentElo(g);
      return r !== undefined && (t.min === undefined || r >= t.min) && (t.max === undefined || r <= t.max);
    }
    case 'length': {
      const moves = Math.ceil(g.sans.length / 2);
      return (t.min === undefined || moves >= t.min) && (t.max === undefined || moves <= t.max);
    }
    case 'moves':
      return playedMoves(g.sans, t.sans, t.at);
    case 'fen':
      return true;
    case 'opponent':
      return plain(opponentOf(g)).includes(plain(t.value));
    case 'text': {
      const v = plain(t.value);
      return [opponentOf(g), ctx.openingOf(g), g.opening, g.eco, g.event].some((s) => !!s && plain(s).includes(v));
    }
  }
}

/** Every part of the search holds for the game. */
export const searchMatches = (g: StoredGame, terms: readonly SearchTerm[], ctx: SearchContext) => terms.every((t) => termMatches(t, g, ctx));

const fmtClock = (s: number, inc?: number) => `${s % 60 ? `${s}s` : s / 60}${inc !== undefined ? `+${inc}` : ' min'}`;

/** A part of the search in a few words, for its chip. */
export function termLabel(t: SearchTerm): string {
  switch (t.kind) {
    case 'tc':
      return t.value === 'correspondence' ? 'Daily' : t.value[0].toUpperCase() + t.value.slice(1);
    case 'clock':
      return fmtClock(t.seconds, t.inc);
    case 'result':
      return t.value === 'win' ? 'Won' : t.value === 'draw' ? 'Drawn' : 'Lost';
    case 'color':
      return t.value === 'white' ? 'As White' : 'As Black';
    case 'site':
      return t.value === 'lichess' ? 'Lichess' : t.value === 'chesscom' ? 'Chess.com' : 'Over the board';
    case 'end':
      return { mate: 'Checkmate', resign: 'Resignation', time: 'On time', stalemate: 'Stalemate', repetition: 'Repetition', agreed: 'Agreed draw', insufficient: 'Not enough material', abandoned: 'Abandoned' }[t.value];
    case 'rated':
      return t.value ? 'Rated' : 'Unrated';
    case 'reviewed':
      return t.value ? 'Reviewed' : 'Not reviewed';
    case 'year':
      return String(t.value);
    case 'month':
      return MONTHS[t.value][0].toUpperCase() + MONTHS[t.value].slice(1);
    case 'since':
      return t.label;
    case 'rating':
      return `Opponent ${t.min !== undefined && t.max !== undefined ? `${t.min}–${t.max}` : t.min !== undefined ? `${t.min}+` : `up to ${t.max}`}`;
    case 'length':
      return t.min !== undefined && t.max !== undefined && t.min === t.max ? `${t.min} moves` : t.max !== undefined ? `Under ${t.max + 1} moves` : `Over ${t.min! - 1} moves`;
    case 'moves':
      return t.at !== undefined ? `Moves ${numbered(t.sans, t.at)}` : t.sans.length === 1 ? `Played ${t.sans[0]}` : `Played ${t.sans.join(' ')}`;
    case 'fen':
      return 'Reached this position';
    case 'opponent':
      return `vs ${t.value}`;
    case 'text':
      return `“${t.value}”`;
  }
}

/** "1.e4 c6 2.d4" from a ply on. */
function numbered(sans: readonly string[], at: number): string {
  return sans.map((s, i) => ((at + i) % 2 === 0 ? `${(at + i) / 2 + 1}.${s}` : i === 0 ? `${Math.floor((at + i) / 2) + 1}...${s}` : s)).join(' ');
}

/** The search without one of its parts (its chip's ✕). */
export function withoutTerm(query: string, t: SearchTerm): string {
  const i = query.indexOf(t.raw);
  const out = i >= 0 ? query.slice(0, i) + query.slice(i + t.raw.length) : query;
  return out.replace(/\s{2,}/g, ' ').trim();
}
