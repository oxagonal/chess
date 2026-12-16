/**
 * Which videos talk about the line on the board: their titles, chapters, tags and descriptions
 * matched against the line's opening names (Lichess's, family by variation), its moves and its pawn
 * structure. A video about the exact variation, or a chapter that names it, ranks above a lecture on
 * the whole opening; a chapter hit gives the second to start at. Pure: no DOM, no database.
 */
import { formatTimestamp, type Chapter } from './videoText';

/** A video as the matcher needs it (what the index keeps of the YouTube Data API's answer). */
export interface VideoDoc {
  id: string;
  channelId: string;
  channelTitle?: string;
  title: string;
  /** The description as kept (see trimDescription): without links and timestamped lines. */
  description: string;
  tags?: string[];
  /** Epoch ms. */
  publishedAt: number;
  durationSec: number;
  thumb?: string;
  chapters: Chapter[];
}

/** What's on the board. */
export interface MatchContext {
  /** Opening names along the line, shallow to deep ("Sicilian Defense", "Sicilian Defense: Open", …); your own names too. */
  openingNames: readonly string[];
  /** The line's moves from the start. */
  sans: readonly string[];
  /** The pawn structure's name ("Carlsbad", "Isolated queen’s pawn"). */
  structureLabel?: string;
  now?: number;
}

export interface VideoHit {
  video: VideoDoc;
  score: number;
  /** Where to start watching: the chapter's start (seconds). */
  start?: number;
  chapter?: Chapter;
  /** Why it matched, in a line. */
  why: string;
}

// ───────────────────────── words ─────────────────────────

const SPECIAL: Record<string, string> = { ø: 'o', æ: 'ae', œ: 'oe', ł: 'l', ß: 'ss', đ: 'd', ı: 'i' };
const NUMBER_WORDS: Record<string, string> = { '2': 'two', '3': 'three', '4': 'four' };
/** British spellings and transliterations, after the plural "s" comes off. */
const SPELLING: Record<string, string> = {
  defence: 'defense',
  centre: 'center',
  gruenfeld: 'grunfeld',
  petroff: 'petrov',
  moeller: 'moller',
  nimzovich: 'nimzowitsch',
  nimzowitch: 'nimzowitsch',
  rubinstien: 'rubinstein',
  sveshnikof: 'sveshnikov',
  carokann: 'caro kann',
};

/** "Kings" and "King's" are the same word here, "openings" and "opening" too. */
const stem = (w: string) => (w.length >= 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/**
 * Text as words for matching: lowercase, without accents (Réti, Grünfeld), apostrophes (King's),
 * hyphens (Caro-Kann), plural s; British spellings made American; 2/3/4 spelled out (4 Knights).
 */
export function words(s: string): string[] {
  const t = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[øæœłßđı]/g, (c) => SPECIAL[c] ?? c)
    .replace(/['’`´]s\b/g, '')
    .replace(/['’`´]/g, '');
  const out: string[] = [];
  for (const w of t.split(/[^a-z0-9]+/)) {
    if (!w) continue;
    const x = SPELLING[stem(NUMBER_WORDS[w] ?? w)] ?? stem(NUMBER_WORDS[w] ?? w);
    for (const part of x.split(' ')) out.push(part);
  }
  return out;
}

const key = (ws: readonly string[]) => ws.join(' ');

/** Words that don't say which opening it is. */
const GENERIC = new Set(
  'defense opening game variation line system attack gambit countergambit accepted declined refused main classical modern normal old new exchange advance closed open symmetrical fianchetto one two three four knight bishop king queen pawn rook indian counter deferred reversed with the and of for white black center central accelerated hyper semi neo anti early quiet sharp formation setup structure complex mainline sideline other variations lines bind'.split(
    ' ',
  ),
);
/** One-word names that are also everyday words: alone, they count for less. */
const COMMON = new Set('english italian french dutch scotch london polish russian vienna spanish bird rat mexican hungarian american english'.split(' '));
/** Endings dropped to get a name's core ("Sicilian Defense" → sicilian). Not attack or gambit: those tell openings apart. */
const SUFFIX = new Set(['variation', 'defense', 'opening', 'game', 'line', 'system']);
/** A core followed by one of these is another opening (King's Indian Attack is no King's Indian Defense). */
const EXTENDERS = new Set(['attack', 'gambit', 'countergambit']);

/** Names that mean the same opening (in words() form). */
const ALIAS_GROUPS: string[][] = [
  ['ruy lopez', 'spanish'],
  ['petrov', 'russian game', 'russian defense'],
  ['italian', 'giuoco piano'],
  ['king indian', 'kid'],
  ['queen gambit declined', 'qgd'],
  ['queen gambit accepted', 'qga'],
  ['king indian attack', 'kia'],
  ['nimzo indian', 'nimzo'],
  ['bogo indian', 'bogo'],
  ['caro kann', 'caro'],
  ['scandinavian', 'center counter'],
  ['rapport jobava', 'jobava london', 'jobava'],
  ['benko gambit', 'volga gambit'],
  ['accelerated dragon', 'accelerated fianchetto', 'accel dragon'],
  ['lasker pelikan', 'sveshnikov', 'pelikan'],
  ['richter rauzer', 'rauzer'],
  ['maroczy bind', 'maroczy'],
  ['trompowsky', 'tromp'],
  ['smith morra gambit', 'morra gambit'],
  ['queen pawn', 'queen pawn opening'],
];
const ALIASES = new Map<string, string[][]>();
for (const g of ALIAS_GROUPS) {
  const forms = g.map(words);
  for (const f of forms) {
    const k = key(f);
    const others = forms.filter((x) => key(x) !== k);
    ALIASES.set(k, [...(ALIASES.get(k) ?? []), ...others]);
  }
}

const isDistinctive = (w: string) => w.length >= 4 && !GENERIC.has(w) && !COMMON.has(w) && !/^\d+$/.test(w);

// ───────────────────────── phrases ─────────────────────────

/** One way a name part can appear in a text, and what finding it is worth (0–1). */
interface Form {
  ws: string[];
  value: number;
  /** The words in any order (short texts only). */
  anyOrder?: boolean;
  /** Not when the text goes on with an EXTENDER. */
  guard?: boolean;
}

/** A part of an opening name ("Sicilian Defense", "Najdorf Variation"), with the forms to look for. */
export interface Phrase {
  label: string;
  core: string[];
  forms: Form[];
}

/** "Sicilian Defense" → sicilian; "Four Knights Variation" → four knight. */
export function coreOf(ws: readonly string[]): string[] {
  const out = [...ws];
  while (out.length > 1 && SUFFIX.has(out[out.length - 1])) out.pop();
  return out;
}

const phraseCache = new Map<string, Phrase>();

/**
 * The forms to look for. `family`: for a variation, its family's core, whose words alone don't make
 * a part of the variation's name ("Sicilian" isn't a part of "Old Sicilian" for a Sicilian).
 */
export function phraseOf(label: string, family: readonly string[] = []): Phrase {
  const cacheKey = `${label}|${key(family)}`;
  const had = phraseCache.get(cacheKey);
  if (had) return had;
  const full = words(label);
  const core = coreOf(full);
  const forms: Form[] = [];
  const guard = !EXTENDERS.has(core[core.length - 1]);
  const vague = (ws: string[]) => ws.length === 1 && (COMMON.has(ws[0]) || GENERIC.has(ws[0]));
  forms.push({ ws: full, value: vague(full) ? 0.6 : 1, guard: vague(full) && guard });
  if (key(core) !== key(full)) forms.push({ ws: core, value: vague(core) ? 0.6 : 1, guard });
  for (const alt of ALIASES.get(key(core)) ?? []) forms.push({ ws: alt, value: alt.length === 1 && COMMON.has(alt[0]) ? 0.6 : 1, guard: !EXTENDERS.has(alt[alt.length - 1]) });
  if (core.length >= 2) {
    forms.push({ ws: core, value: 0.7, anyOrder: true });
    // Part of a longer name, with a word that tells it apart ("Morra Gambit" for Smith-Morra Gambit).
    for (let len = core.length - 1; len >= 1; len--)
      for (let s = 0; s + len <= core.length; s++) {
        const sub = core.slice(s, s + len);
        if (sub.some((w) => isDistinctive(w) && !family.includes(w))) forms.push({ ws: sub, value: 0.4 + (0.5 * len) / core.length, guard: true });
      }
  }
  const p = { label, core, forms };
  phraseCache.set(cacheKey, p);
  return p;
}

/** Whether `ws` is in `text` as consecutive words (not followed by an EXTENDER, with `guard`). */
function hasSeq(text: readonly string[], ws: readonly string[], guard = false): boolean {
  const n = ws.length;
  outer: for (let i = 0; i + n <= text.length; i++) {
    for (let k = 0; k < n; k++) if (text[i + k] !== ws[k]) continue outer;
    if (guard && EXTENDERS.has(text[i + n])) continue;
    return true;
  }
  return false;
}

function formIn(text: readonly string[], f: Form, short: boolean): boolean {
  // In any order, but not where they're together as part of a longer name (King's Indian Attack).
  if (f.anyOrder) return short && f.ws.every((w) => text.includes(w)) && (!hasSeq(text, f.ws) || hasSeq(text, f.ws, true));
  return hasSeq(text, f.ws, f.guard);
}

/** How well a name part is in a text (0–1). */
export function phraseScore(p: Phrase, text: readonly string[], short = true): number {
  let best = 0;
  for (const f of p.forms) if (f.value > best && formIn(text, f, short)) best = f.value;
  return best;
}

// ───────────────────────── the opening book ─────────────────────────

/** What the whole book of opening names says about how telling a name is. */
export interface OpeningBook {
  /** Family core → its variations' cores. */
  variations: Map<string, Map<string, string[]>>;
  /** A variation's core → how many families have it ("four knight": several; "najdorf": one). */
  varFamilies: Map<string, number>;
  /** A sub-variation's core → under how many family + variation it comes ("english attack": several Sicilians). */
  subContexts: Map<string, number>;
  /** Every family's core. */
  families: Map<string, string[]>;
  /**
   * The ways to spot a family in a text (its whole name, and its core where that's telling), by
   * their first word; only families with a few lines in the book (not the Global Opening).
   */
  byFirst: Map<string, { family: string; ws: string[] }[]>;
}

/** "Sicilian Defense: Najdorf Variation, English Attack" → its family and variations. */
export function splitName(name: string): { family: string; vars: string[] } {
  const [family, rest] = name.split(/:\s*/, 2);
  // (A few families go on after a comma: "King's Indian Attack, with Bf5".)
  return { family: family.split(/,\s*/)[0].trim(), vars: rest ? rest.split(/,\s*/).map((v) => v.trim()).filter(Boolean) : [] };
}

export function buildBook(names: Iterable<string>): OpeningBook {
  const variations = new Map<string, Map<string, string[]>>();
  const families = new Map<string, string[]>();
  const fulls = new Map<string, string[]>();
  const lines = new Map<string, number>();
  const varFams = new Map<string, Set<string>>();
  const subCtx = new Map<string, Set<string>>();
  for (const name of names) {
    const { family, vars } = splitName(name);
    const fam = coreOf(words(family));
    const fk = key(fam);
    families.set(fk, fam);
    fulls.set(fk, words(family));
    lines.set(fk, (lines.get(fk) ?? 0) + 1);
    const vs = variations.get(fk) ?? new Map<string, string[]>();
    variations.set(fk, vs);
    vars.forEach((v, i) => {
      const c = coreOf(words(v));
      const ck = key(c);
      if (!ck) return;
      vs.set(ck, c);
      if (i === 0) {
        const s = varFams.get(ck) ?? new Set();
        s.add(fk);
        varFams.set(ck, s);
      } else {
        const s = subCtx.get(ck) ?? new Set();
        s.add(`${fk}:${key(coreOf(words(vars[0])))}`);
        subCtx.set(ck, s);
      }
    });
  }
  const byFirst = new Map<string, { family: string; ws: string[] }[]>();
  const telling = (ws: string[]) => ws.length >= 2 || isDistinctive(ws[0]);
  for (const [fk, core] of families) {
    if ((lines.get(fk) ?? 0) < 4) continue;
    const full = fulls.get(fk)!;
    for (const ws of key(full) === fk ? [full] : [full, core]) {
      if (!telling(ws)) continue;
      byFirst.set(ws[0], [...(byFirst.get(ws[0]) ?? []), { family: fk, ws }]);
    }
  }
  const count = (m: Map<string, Set<string>>) => new Map([...m].map(([k, s]) => [k, s.size]));
  return { variations, varFamilies: count(varFams), subContexts: count(subCtx), families, byFirst };
}

/** How telling a variation's name is on its own (1: only one family has it). */
function distinctiveness(p: Phrase, counts: Map<string, number> | undefined): number {
  const n = counts?.get(key(p.core));
  if (n) return 1 / n;
  return p.core.some(isDistinctive) ? 1 : 0.3;
}

/** Where a text names a family: by its whole name ("Four Knights Game") or by its core alone. */
interface FamilySpan {
  family: string;
  whole: boolean;
}

function familySpans(text: readonly string[], book: OpeningBook): FamilySpan[] {
  const spans: { family: string; whole: boolean; from: number; to: number }[] = [];
  for (let i = 0; i < text.length; i++)
    for (const { family, ws } of book.byFirst.get(text[i]) ?? []) {
      let ok = true;
      for (let k = 1; k < ws.length && ok; k++) ok = text[i + k] === ws[k];
      if (ok && (EXTENDERS.has(ws[ws.length - 1]) || !EXTENDERS.has(text[i + ws.length]))) spans.push({ family, whole: key(ws) !== family, from: i, to: i + ws.length });
    }
  // Not part of a longer name.
  return spans.filter((a) => !spans.some((b) => b !== a && b.from <= a.from && b.to >= a.to && b.to - b.from > a.to - a.from));
}

/**
 * The families a text names (by their cores), each where it's not part of a longer name: "King's
 * Indian Defense" names the King's Indian, not the Indian Defense in it.
 */
export function familiesIn(text: readonly string[], book: OpeningBook): string[] {
  return [...new Set(familySpans(text, book).map((s) => s.family))];
}

// ───────────────────────── moves in a text ─────────────────────────

const SAN_RE = /^(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?|O-O(?:-O)?|0-0(?:-0)?)[+#]?[!?]{0,2}$/;
const cleanSan = (s: string) => s.replace(/[+#!?]+$/, '').replace(/0/g, 'O').replace(/=/, '');

/** Numbered moves in a text: "1.e4 c5 2.Nf3 d6", "6.Be3", "4...Qb6" → each with its ply (0 = White's first move). */
export function movesInText(s: string): { ply: number; san: string }[] {
  const out: { ply: number; san: string }[] = [];
  let ply = -1;
  let since = 0;
  for (const tok of s.split(/[\s,;()[\]]+/)) {
    if (!tok) continue;
    const m = /^(\d{1,3})(\.\.\.|…|\.)(.*)$/.exec(tok);
    if (m) {
      const n = Number(m[1]);
      if (n < 1 || n > 150) {
        ply = -1;
        continue;
      }
      ply = 2 * (n - 1) + (m[2] === '.' ? 0 : 1);
      since = 0;
      if (m[3] && SAN_RE.test(m[3])) {
        out.push({ ply, san: cleanSan(m[3]) });
        ply++;
        since++;
      }
      continue;
    }
    // Up to two moves after a number (White's and Black's), then the next needs its number.
    if (ply >= 0 && since < 2 && SAN_RE.test(tok)) {
      out.push({ ply, san: cleanSan(tok) });
      ply++;
      since++;
    } else ply = -1;
  }
  return out;
}

interface MoveFit {
  score: number;
  /** Only moves that aren't this line's. */
  conflict: boolean;
  /** Moves of this line, the furthest one's ply. */
  furthest: number;
  reaches: boolean;
}

function moveFit(pairs: { ply: number; san: string }[], sans: readonly string[]): MoveFit | undefined {
  if (!pairs.length) return undefined;
  let matched = 0;
  let conflicts = 0;
  let furthest = -1;
  let reaches = false;
  let beyond = false;
  for (const { ply, san } of pairs) {
    if (ply >= sans.length) {
      beyond = true;
      continue;
    }
    if (cleanSan(sans[ply]) === san) {
      // The first moves say little (1.e4 is in half of all videos).
      matched += Math.min(1, (ply + 1) / 6);
      furthest = Math.max(furthest, ply);
      if (ply === sans.length - 1) reaches = true;
    } else conflicts++;
  }
  if (!matched) return conflicts ? { score: 0, conflict: true, furthest, reaches } : undefined;
  const score = Math.min(2.5, 0.35 * matched) * (conflicts ? 0.5 : 1) + (reaches && !conflicts ? 1 : 0) + (beyond && !conflicts && matched >= 1.5 ? 0.3 : 0);
  return { score, conflict: false, furthest, reaches: reaches && !conflicts };
}

// ───────────────────────── pawn structures ─────────────────────────

const STRUCTURE_ALIASES: [RegExp, string[]][] = [
  [/isolated/, ['iqp', 'isolated pawn', 'isolated queen pawn', 'isolani']],
  [/hanging/, ['hanging pawn']],
  [/carlsbad/, ['carlsbad', 'minority attack']],
  [/maroczy/, ['maroczy']],
  [/hedgehog/, ['hedgehog']],
  [/stonewall/, ['stonewall']],
  [/french chain/, ['french structure', 'pawn chain']],
  [/benoni/, ['benoni structure']],
  [/scheveningen|small center/, ['scheveningen structure', 'small center']],
  [/boleslavsky/, ['boleslavsky']],
  [/dragon/, ['dragon structure']],
  [/caro|slav/, ['caro kann structure', 'slav structure']],
  [/king.*indian|closed center/, ['king indian structure', 'closed center']],
  [/symmetrical/, ['symmetrical pawn structure']],
  [/open center/, ['open center']],
];

function structureForms(label: string): string[][] {
  const plain = words(label.replace(/\(.*?\)/g, '')).join(' ');
  const out: string[][] = [];
  for (const [re, forms] of STRUCTURE_ALIASES) if (re.test(plain)) out.push(...forms.map(words));
  for (const part of label.replace(/\(.*?\)/g, '').split('/')) {
    const ws = words(part).filter((w) => !['center', 'structure', 'type', 'small'].includes(w));
    if (ws.length && ws.some(isDistinctive) && !COMMON.has(ws.join(' '))) out.push(ws);
  }
  return out;
}

// ───────────────────────── the index ─────────────────────────

interface Prepared {
  doc: VideoDoc;
  title: string[];
  tags: string[];
  desc: string[];
  chapters: string[][];
}

/** Videos made ready to match: their words, and which videos have each word. */
export interface VideoIndex {
  videos: Prepared[];
  postings: Map<string, number[]>;
}

export function prepareVideos(docs: readonly VideoDoc[]): VideoIndex {
  const videos: Prepared[] = [];
  const postings = new Map<string, number[]>();
  docs.forEach((doc, i) => {
    const p: Prepared = {
      doc,
      title: words(doc.title),
      tags: words((doc.tags ?? []).join(' | ')),
      desc: words(doc.description ?? ''),
      chapters: doc.chapters.map((c) => words(c.title)),
    };
    videos.push(p);
    const seen = new Set<string>([...p.title, ...p.tags, ...p.desc, ...p.chapters.flat()]);
    for (const w of seen) {
      const list = postings.get(w);
      if (list) list.push(i);
      else postings.set(w, [i]);
    }
  });
  return { videos, postings };
}

// ───────────────────────── matching ─────────────────────────

/** A name along the line: its family and variations as phrases. */
interface NameParts {
  name: string;
  family: Phrase;
  vars: Phrase[];
}

type Field = { kind: 'title' } | { kind: 'tags' } | { kind: 'desc' } | { kind: 'chapter'; i: number };

interface FieldScore {
  score: number;
  /** The name it matched, and how far down it went (1 family, 2 variation, 3 sub-variation). */
  name?: string;
  depth: number;
  moves?: MoveFit;
  structure?: boolean;
  /** Why it counts for less: another variation of the family, another opening. */
  caveat?: string;
}

const FIELD_WEIGHT = { tags: 0.35, desc: 0.3 };
const PART_WEIGHT = [1, 1.6, 1.2, 0.8];
/** Below this a video isn't shown. */
export const MIN_SCORE = 0.6;

/**
 * The videos about the line, best first: the deeper the name they match (and the more of it), the
 * better; a chapter that names it better still (and gives the second to start at); moves of the line
 * in a title or chapter count, moves of another line count against. Lectures on many openings,
 * Shorts and long streams without a chapter on it rank lower.
 */
export function matchVideos(index: VideoIndex, ctx: MatchContext, book?: OpeningBook, opts: { limit?: number } = {}): VideoHit[] {
  const now = ctx.now ?? Date.now();
  const names: NameParts[] = [...new Set(ctx.openingNames)].map((name) => {
    const { family, vars } = splitName(name);
    const fam = phraseOf(family);
    return { name, family: fam, vars: vars.map((v) => phraseOf(v, fam.core)) };
  });
  const lineFamilies = new Set(names.map((n) => key(n.family.core)));
  const lineCores = new Set(names.flatMap((n) => [n.family, ...n.vars].map((p) => key(p.core))));
  const structure = ctx.structureLabel ? structureForms(ctx.structureLabel) : [];

  // Candidates: videos with a telling word of a name, the structure, or a later move of the line.
  const candidates = new Set<number>();
  const addPosting = (w: string) => {
    for (const i of index.postings.get(w) ?? []) candidates.add(i);
  };
  for (const n of names)
    for (const p of [n.family, ...n.vars])
      for (const f of p.forms) {
        const telling = f.ws.filter(isDistinctive);
        if (telling.length) telling.forEach(addPosting);
        else addPosting(f.ws[0]);
      }
  for (const f of structure) addPosting(f[0]);
  ctx.sans.forEach((san, ply) => ply >= 5 && /^[KQRBN]/.test(san) && addPosting(cleanSan(san).toLowerCase()));

  const hits: VideoHit[] = [];
  for (const i of candidates) {
    const v = index.videos[i];
    const short = (ws: string[]) => ws.length <= 40;
    const scoreField = (ws: string[], raw: string, field: Field): FieldScore => {
      let best: FieldScore = { score: 0, depth: 0 };
      const isShort = short(ws);
      for (const n of names) {
        let s = PART_WEIGHT[0] * phraseScore(n.family, ws, isShort);
        let prevOk = s > 0;
        let depth = prevOk ? 1 : 0;
        n.vars.forEach((p, k) => {
          const m = phraseScore(p, ws, isShort);
          if (!m) {
            prevOk = false;
            return;
          }
          const dist = distinctiveness(p, k === 0 ? book?.varFamilies : book?.subContexts);
          s += (PART_WEIGHT[k + 1] ?? 0.6) * m * (prevOk ? 1 : dist);
          prevOk = prevOk || dist >= 0.5;
          if (prevOk) depth = k + 2;
        });
        if (s > best.score) best = { score: s, name: n.name, depth };
      }
      const strict = field.kind === 'title' || field.kind === 'chapter';
      if (strict && best.score > 0 && book) {
        const caveat = otherOpening(ws, lineFamilies, lineCores, book, best);
        if (caveat) best = { ...best, score: best.score * caveat.factor, caveat: caveat.text };
      }
      if (structure.length && structure.some((f) => hasSeq(ws, f))) best = { ...best, score: best.score + 0.9, structure: true };
      const pairs = field.kind === 'tags' ? [] : movesInText(raw);
      const fit = moveFit(pairs, ctx.sans);
      if (fit) {
        if (fit.conflict && strict) best = { ...best, score: best.score * 0.3, moves: fit };
        else if (!fit.conflict) best = { ...best, score: best.score + fit.score, moves: fit };
      }
      return best;
    };

    const title = scoreField(v.title, v.doc.title, { kind: 'title' });
    let chapter: { s: FieldScore; i: number } | undefined;
    v.chapters.forEach((ws, ci) => {
      const s = scoreField(ws, v.doc.chapters[ci].title, { kind: 'chapter', i: ci });
      if (s.score > 0 && (!chapter || s.score > chapter.s.score)) chapter = { s, i: ci };
    });
    const tags = scoreField(v.tags, '', { kind: 'tags' });
    const desc = scoreField(v.desc, v.doc.description, { kind: 'desc' });
    const useChapter = !!chapter && chapter.s.score >= title.score && chapter.s.score > 0;
    const main = useChapter ? chapter!.s : title;
    let score = main.score + FIELD_WEIGHT.tags * tags.score + FIELD_WEIGHT.desc * desc.score;
    if (!(score > 0)) continue;

    // How specific the video is.
    if (useChapter) score *= 1.15;
    if (book && familiesIn(v.title, book).length >= 3) score *= 0.6;
    if (/\b(top \d+|best openings|every opening|all openings|openings? for beginners|opening principles)\b/i.test(v.doc.title)) score *= 0.6;
    if (v.doc.durationSec && v.doc.durationSec <= 75) score *= 0.6;
    if (v.doc.durationSec > 2 * 3600 && !useChapter) score *= 0.8;
    // Newer videos a little higher (theory moves on).
    const years = Math.max(0, (now - v.doc.publishedAt) / (365.25 * 86_400_000));
    score *= 1 + 0.12 * Math.exp(-years / 3);
    if (score < MIN_SCORE) continue;

    const ch = useChapter ? v.doc.chapters[chapter!.i] : undefined;
    // Said of the field that did most: the chapter or title, else the description or the tags.
    const [field, said]: [Field, FieldScore] = useChapter
      ? [{ kind: 'chapter', i: chapter!.i }, main]
      : main.score > 0
        ? [{ kind: 'title' }, main]
        : desc.score >= tags.score
          ? [{ kind: 'desc' }, desc]
          : [{ kind: 'tags' }, tags];
    const why = explain(field, said, ch, ctx);
    hits.push({ video: v.doc, score, why, ...(ch ? { start: ch.start, chapter: ch } : {}) });
  }
  hits.sort((a, b) => b.score - a.score || b.video.publishedAt - a.video.publishedAt);
  return hits.slice(0, opts.limit ?? 40);
}

/**
 * Whether a title or chapter that matched (only) part of the line is really about another variation
 * of the family ("Sicilian Dragon" for a Najdorf), or another opening altogether ("Four Knights Game"
 * for a Sicilian Four Knights).
 */
function otherOpening(
  ws: string[],
  lineFamilies: Set<string>,
  lineCores: Set<string>,
  book: OpeningBook,
  best: FieldScore,
): { factor: number; text: string } | undefined {
  const spans = familySpans(ws, book);
  // Another family, by its whole name, or by a core that isn't also a name along this line
  // ("Four Knights Game" for a Sicilian Four Knights; "four knights" alone could be either).
  const other = spans.filter((sp) => !lineFamilies.has(sp.family) && (sp.whole || !lineCores.has(sp.family))).map((sp) => sp.family);
  const ours = spans.filter((sp) => lineFamilies.has(sp.family));
  if (other.length && !ours.length) return { factor: 0.3, text: 'it names another opening' };
  // Our family's name is also one of the other family's lines ("Sicilian Four Knights" for the Four Knights Game).
  if (other.length && ours.every((sp) => !sp.whole && other.some((o) => book.variations.get(o)?.has(sp.family)))) return { factor: 0.3, text: 'it names another opening' };
  if (best.depth >= 2) return undefined;
  // Only the family matched: does it name another of the family's variations?
  for (const fam of lineFamilies) {
    for (const [ck, core] of book.variations.get(fam) ?? []) {
      if (lineCores.has(ck) || !core.some(isDistinctive) || (book.varFamilies.get(ck) ?? 1) > 2) continue;
      if (hasSeq(ws, core, !EXTENDERS.has(core[core.length - 1]))) return { factor: 0.25, text: `it's about another line (${core.join(' ')})` };
    }
  }
  return undefined;
}

function explain(field: Field, s: FieldScore, ch: Chapter | undefined, ctx: MatchContext): string {
  const where =
    field.kind === 'chapter' && ch
      ? `The chapter at ${formatTimestamp(ch.start)}, “${ch.title}”,`
      : field.kind === 'title'
        ? 'The title'
        : field.kind === 'tags'
          ? 'The video’s tags'
          : 'The description';
  const parts: string[] = [];
  if (s.name) parts.push(s.depth >= 2 ? `names ${s.name}` : `names the opening (${splitName(s.name).family})`);
  if (s.moves && !s.moves.conflict && s.moves.furthest >= 0) {
    const upTo = Math.floor(s.moves.furthest / 2) + 1;
    parts.push(s.moves.reaches ? `has this line's moves up to the position on the board (move ${upTo})` : `has moves of this line (to move ${upTo})`);
  }
  if (s.structure && ctx.structureLabel) parts.push(`names the pawn structure (${ctx.structureLabel})`);
  let text = parts.length ? `${where} ${parts.join(' and ')}.` : `${where} matches this line.`;
  if (s.caveat) text += ` It counts for less: ${s.caveat}.`;
  return text;
}

/** A link to the video, at a second if given. */
export function watchUrl(videoId: string, start?: number): string {
  const t = start && start > 0 ? `&t=${Math.floor(start)}s` : '';
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}${t}`;
}
