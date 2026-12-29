import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PageProps } from '../App';
import { db } from '../db/db';
import { addEdges, addMoveNotes, chapterForNewLine, deleteMove, deleteRepertoire, deleteUnionMove, moveLinesTo, renameRepertoire, setDeeper, setMoveAnnotation, setNoTrain, setOnPurpose, setShare, splitOff } from '../db/repertoire';
import { loadOpeningIndex, nameParts } from '../lib/openingNames';
import { setFold, useFolded } from '../db/folds';
import { useNicknames } from '../db/nicknames';
import { afterMove, linesFoldId } from '../lib/folds';
import { OpeningName } from '../components/OpeningName';
import { catchAllName, catchAllOf, chapterHoles, chapterOfMoveId, chapterPosition, chapterTerritory, entersOtherChapter, entersOtherOpening, holds, keysFrom, misfiledLines, nextHole, outranks, scopeAt, sourcesOf, trainable, type ChapterGap, type ChapterPart, type ChapterScope, type ClaimRules } from '../lib/chapters';
import { useOpeningIndex } from '../components/ChapterTree';
import { ChaptersPanel, ChapterSwitcher } from '../components/ChaptersPanel';
import { repTarget, useSettings, updateSettings } from '../db/settings';
import { PHONE_QUERY, useActivityClock, useCards, useChapterGraphs, useCoverage, useMediaQuery, useRepGraph, useReplyRates } from '../hooks';
import { byName, cardIdOf, cardsOf } from '../lib/chapters';
import { ALL_SCOPE, colorName, scopeOf, useChaptersAndSets, useScopeGraph } from '../db/scopes';
import type { StudioPanelDef } from '../components/Studio';
// The studio (dockview) loads only when the desktop builder opens it — phones never download it.

const Studio = lazy(() => import('../components/Studio').then((m) => ({ default: m.Studio })));
import type { DockviewApi, DockviewPanelApi } from 'dockview-react';
import { Board, type Arrow, type SquareLabel } from '../components/Board';
import { MaterialBalance } from '../components/MaterialBalance';
import { MoveStrip, StripButton } from '../components/MoveStrip';
import { MoveIconsChoice } from '../components/PieceIcon';
import { choosePhoneTab, chosenPhoneTab, PhoneStudio } from '../components/PhoneStudio';
import { PANE_ICONS } from '../components/paneIcons';
import { PositionVideos } from '../components/PositionVideos';
import { SimilarGames } from '../components/SimilarGames';
import { NoteText } from '../components/NoteText';
import { addWrittenLine } from '../db/noteLines';
import { NoteLineList, NoteLineMenu, type NoteLineActions, type NoteLineAsk } from '../components/NoteLineMenu';
import { lineMoveContext, noteSegments, writtenLines, type WrittenLine } from '../lib/noteMoves';
import type { NoteContext } from '../lib/noteMoves';
import { EvalBar } from '../components/EvalBar';
import { PLAY_TITLE, ChessableMenuItem, FenButton, PositionButtons, PositionMenuItems } from '../components/PositionTools';
import { BoardControls, PaneButton, StepButtons, TOUCH_QUERY, useBoardWidth } from '../components/BoardControls';
import { BoardBar, SlimButtons, useBoardLayout, withCount, type BoardAction } from '../components/BoardButtons';
import { RepertoireHub } from './MapPage';
import { OpeningsOverview, OverviewPane, OverviewPull, OVERVIEW_ICON, type OverviewRequest } from '../components/OpeningsOverview';
import { GAP_ICON } from '../components/icons';
import { defaultScope } from '../components/ScopeSelect';
import { ExplorerPanel } from '../components/ExplorerPanel';
import { InlineMoves } from '../components/InlineMoves';
import { PlanBox } from '../components/PlanBox';
import { annotateProps } from '../components/NotePopover';
import { AnnotationMenu, type AnnotationTarget } from '../components/AnnotationMenu';
import { glyphClass, glyphName, moveGlyph, sanWithGlyphs } from '../lib/annotations';
import { formatEvalShort, JUDGEMENT_GLYPH } from '../lib/review';
import { judgeLine } from '../lib/judgeLine';
import { useLineEvals } from '../services/lineEvals';
import { beforePaint, MoveList, revealInBox, type SideLine } from '../components/MoveList';
import { EnginePanel } from '../components/EnginePanel';
import { ColorPill, Empty, LineView, MenuGroup, MoreMenu } from '../components/ui';
import { ThumbChoice } from '../components/ThumbChoice';
import { BAR_ICONS, NAV_ICONS, STEP_ICONS } from '../components/icons';
import { usePrepGames } from './PrepPayoff';
import { useInboxRows } from './FromYourGames';
import { backTarget, href, navigate, openScope, pageName, pageOf, replaceHash, scopeHref } from '../router';
import { nextMemoryTarget, type MemoryStep } from '../lib/fromMemory';
import { compactLine, formatLine, moveNumberPrefix, opposite, playSan, playUci, posFromFen, START_KEY, turnOfKey, type Color } from '../lib/chess';
import { sideArrow, sideArrows, sideTag, trailStep } from '../lib/lineTrail';
import { atOf, keptLine, lastBuilder, rememberBuilder, type BuilderPlace } from '../lib/builderPlace';
import { deeperFactor, myShareOf, myShares, oneIn, oneInShort, pct } from '../lib/coverage';
import { coverageMatchesSettings, isCoverageFresh, reachOf, runCoverageForGraph, sourceLabel, statsProvider } from '../services/coverage';
import { sharpProvider } from '../services/sharpness';
import type { AppSettings } from '../db/settings';
import { type Chapter, type Collection, type CoverageResult, type PositionStats, type RepMove, type Repertoire } from '../lib/types';
import { isDue, isNew } from '../lib/srs';
import { movesForLine } from '../lib/insights';
import { ChoicesReview } from '../components/ChoicesReview';
import { PastePanel } from '../components/PastePanel';
import type { PastedLine } from '../lib/pasteLine';
import { choicePositions, evenSplit, shareChange } from '../lib/choices';
import { countBelow, RepGraph } from '../lib/graph';
import { moveShares, opensPicker, orderedChoices, pickerPlace, pickerRows, siblingMove } from '../lib/variationPicker';
import { VariationPicker } from '../components/VariationPicker';
import { confetti } from '../components/Confetti';
import { useStepPause } from '../components/useStepPause';
import { builderKey } from '../lib/boardKeys';
import { typingIn } from '../lib/typing';
import { friendlyError } from '../lib/friendlyError';

export function RepertoirePage({ route }: PageProps) {
  const id = route.path[1];
  const phone = useMediaQuery(PHONE_QUERY);
  const { chapters, collections } = useChaptersAndSets();
  const settings = useSettings();
  // Keyed by chapter: switching chapters starts the builder afresh at the line it was opened with. Opened from
  // the overview (`?keep`, no line): where you were, in this builder, else at the position you were on in the
  // last one, if this one has it.
  if (id) {
    const last = route.query.has('keep') && !route.query.get('line') ? lastBuilder() : undefined;
    const same = last?.id === id;
    return (
      <Builder
        key={id}
        repId={id}
        initialLine={(same ? last.line : route.query.get('line')) ?? ''}
        initialAt={(same ? last.at : route.query.get('at')) ?? undefined}
        keep={same ? undefined : last}
        choices={route.query.get('choices') ?? undefined}
      />
    );
  }
  // A phone: the Openings tab is the builder, with the overview pulled down over it. The address's scope (a
  // chapter's or a color's builder; a set's color, all chapters the last builder) opens it.
  if (phone) {
    if (!chapters || !collections || !settings.loaded) return null;
    const open = phoneBuilder(route, chapters, collections, settings);
    if (open)
      return <Builder key={open.id} repId={open.id} initialLine={open.line ?? ''} initialAt={open.at} keep={open.keep} sheet={open.sheet} />;
  }
  return <RepertoireHub route={route} />;
}

/**
 * Which builder #/repertoire opens on a phone, and whether it opens its overview: `?scope=` (a chapter: its
 * builder; a color or a set: that color's; all chapters: the last builder) or `?view=` opens the overview, for
 * that scope (on that view); without them, the last builder, where you were. Another builder than the last
 * keeps the position you were on, if it has it (`keep`). Undefined: no chapters yet (the overview's page says
 * how to start).
 */
function phoneBuilder(
  route: PageProps['route'],
  chapters: readonly Chapter[],
  collections: readonly Collection[],
  settings: Parameters<typeof scopeOf>[3],
): { id: string; line?: string; at?: string; keep?: BuilderPlace; sheet?: OverviewRequest } | undefined {
  const fallback = defaultScope(chapters);
  if (!fallback) return undefined;
  const last = lastBuilder();
  const valid = (b?: string) => !!b && (b === 'white' || b === 'black' ? chapters.some((c) => c.color === b) : chapters.some((c) => c.id === b));
  const home = valid(last?.id) ? last!.id : fallback;
  const asked = route.query.get('scope');
  const view = route.query.get('view') ?? undefined;
  const part = route.query.get('sheet');
  let id = home;
  if (asked && asked !== ALL_SCOPE) {
    const scope = scopeOf(asked, chapters, collections, settings);
    if (scope) id = scope.kind === 'chapter' ? scope.id : scope.color;
  }
  const where = last && last.id === id ? { line: last.line, at: last.at } : { keep: last };
  if (!asked && !part && !view) return { id, ...where };
  const sheet: OverviewRequest = { scope: asked ?? undefined, view, token: route.query.toString() };
  return { id, ...where, sheet };
}

/* --------------------------------------------------------------- builder */

interface LineMove {
  san: string;
  uci: string;
  fromKey: string;
  key: string;
}

function lineFromSans(sans: string[]): LineMove[] {
  let pos = posFromFen(START_KEY)!;
  let key = START_KEY;
  const out: LineMove[] = [];
  for (const s of sans) {
    const r = playSan(pos, s);
    if (!r) break;
    out.push({ san: r.san, uci: r.uci, fromKey: key, key: r.key });
    pos = r.pos;
    key = r.key;
  }
  return out;
}

const NOTHING_SAVING: ReadonlySet<string> = new Set();

const toEdges = (l: LineMove[]) => l.map((m) => ({ fromKey: m.fromKey, toKey: m.key, san: m.san, uci: m.uci }));

/** Another chapter's own part of the tree (chapterTerritory), with the chapter and its graph. */
type Territory = { chapter: Repertoire; graph: RepGraph; key: string; moves: RepMove[]; keys: Set<string> };
const partOf = (t: Territory): ChapterPart => ({ id: t.chapter.id, name: t.chapter.name, graph: t.graph, key: t.key, moves: t.moves, keys: t.keys });

/** Where this chapter's lines that belong in another chapter start (misfiledLines). */
type Misfiled = { territory: Territory; entries: { key: string; path: RepMove[]; after: Set<string> }[] };

/** One of today's openings to fix, in the builder: the exercise's bar over it, and a way on that is Skip until it has an answer. */
export interface BuilderFix {
  /** The bar, in place of the builder's header: given what of the header it keeps (⋯'s menu on a phone, the chapter's name and the buttons on a computer). */
  bar: (own: { menu: ReactNode; name: ReactNode; tools: ReactNode }) => ReactNode;
  /** It has your answer. */
  done: boolean;
  /** What the way on says then: "Next: 2 of 3", "Done". */
  next: string;
}

/**
 * The repertoire builder. `onDone`: opened from a training session (Edit line) — shows "Continue
 * training" instead of the links that would leave the session. `choices` (all of a color's chapters):
 * go through your choices (ChoicesReview), a chapter's (its id) or all of them ('all').
 */
export function Builder({
  repId,
  initialLine,
  initialAt,
  onDone,
  doneLabel,
  fix,
  choices,
  sheet,
  keep,
}: {
  repId: string;
  initialLine: string;
  initialAt?: string;
  /** Opened without a line from another builder's place: start at the position you were on there, if this tree has it. */
  keep?: BuilderPlace;
  onDone?: () => void;
  /** The way back (`onDone`), when it isn't to a training session. */
  doneLabel?: string;
  /** Opened on one of today's openings to fix (pages/FixOpenings; `onDone`: on to the next). */
  fix?: BuilderFix;
  choices?: string;
  /** On a phone: the Openings overview's sheet, asked for open (on a part, for a scope) by the address. */
  sheet?: OverviewRequest;
}) {
  // Building your repertoire: the study third (the Plan tab) — not when opened from a training session, which counts already.
  useActivityClock(onDone ? undefined : { third: 'study', topic: 'openings', what: 'builder' });
  // `repId` is a chapter — or 'white' / 'black': all of that color's chapters as one tree, like a
  // repertoire from before chapters. Then new moves are filed in the chapter the line continues (or
  // a new chapter named after its opening), and deletes and notes apply to every chapter with the move.
  const colorMode = repId === 'white' || repId === 'black';
  const chapterData = useRepGraph(colorMode ? undefined : repId);
  // (Every move, those marked not to train too: they're shown, struck through.)
  const colorData = useScopeGraph(colorMode ? repId : undefined, { all: true });
  const rep: Repertoire | undefined = colorMode
    ? colorData.scope && { id: repId, name: `All ${colorName(repId as Color)} chapters`, color: repId as Color, createdAt: 0, updatedAt: colorData.scope.updatedAt }
    : chapterData.rep;
  const graph = colorMode ? colorData.graph : chapterData.graph;
  const loading = colorMode ? colorData.loading : chapterData.loading;
  /** Browsing a color: when two chapters fit a new line equally well, you pick (undefined: cancelled). */
  const [asking, setAsking] = useState<{ ids: string[]; resolve: (id?: string) => void } | null>(null);
  /** Going through your choices (all of a color's chapters): those touching a chapter, or all of them. */
  const [reviewing, setReviewing] = useState<{ chapter?: string } | null>(() => (colorMode && choices ? { chapter: choices === 'all' ? undefined : choices } : null));
  /** Pasting a line from your course (PastePanel), over the moves. */
  const [pasting, setPasting] = useState(false);
  const askChapter = (ids: string[]) => new Promise<string | undefined>((resolve) => setAsking({ ids, resolve }));
  /** A line about to go into another chapter's own part (see territories): where it goes instead. */
  const [entering, setEntering] = useState<{
    san: string;
    /** The position where the line joins the other chapter: after the move, or before it (`before`). */
    key: string;
    before: boolean;
    /** Carrying on there, this chapter keeps the line up to the move. */
    keeps: boolean;
    other: Territory;
    resolve: (choice: 'there' | 'here' | 'cancel') => void;
  } | null>(null);
  /**
   * Moves being saved (Add line, the explorer's +): shown as in the chapter straight away, not once the chapter's
   * lines have been read again and everything worked out from them is redrawn (a quarter of a second and more with a
   * big repertoire). Dropped once the chapter has them (or the save failed).
   */
  const [saving, setSaving] = useState<ReadonlySet<string>>(NOTHING_SAVING);
  /** Chapters you said to add into this one anyway (this visit): not asked about again. */
  const addHereAnyway = useRef(new Set<string>());
  const territoriesRef = useRef<Territory[]>([]);
  const ownOpeningRef = useRef<string | undefined>(undefined);
  /** How this chapter weighs another's claim to a position (see entersOtherChapter). */
  const claimRef = useRef<{ self?: ChapterPart; rules?: ClaimRules<Territory> }>({});
  /** This chapter's opening by name, and the more specific chapters' (for lines that get there another way). */
  const scopesRef = useRef<{ own?: ChapterScope; others: { id: string; scope: ChapterScope }[] }>({ others: [] });
  /**
   * Save a line (from the start): into this chapter, or — browsing a color — the chapter it belongs in.
   * In a chapter, a line going into another chapter's own part of the tree (a transposition, or the
   * wrong chapter) asks first: carry on there, add it here too, or not at all.
   */
  const saveLine = async (path: LineMove[], opts?: { known?: boolean }): Promise<{ added: number; mineAdded: number; undo?: () => Promise<void> }> => {
    if (!colorMode && graph) {
      const others = territoriesRef.current.filter((t) => !addHereAnyway.current.has(t.chapter.id));
      const has = (fromKey: string, san: string) => !!graph.edge(fromKey, san);
      // Into a position another chapter has; else into one named for another chapter's opening.
      const byName = () => {
        const { own, others: named } = scopesRef.current;
        const h = entersOtherOpening(path, has, openingNames, own, named.filter((o) => !addHereAnyway.current.has(o.id)), ownOpeningRef.current);
        const other = h && others.find((t) => t.chapter.id === h.id);
        return h && other ? { index: h.index, other } : undefined;
      };
      const { self, rules } = claimRef.current;
      const hit = entersOtherChapter(path, has, others, ownOpeningRef.current, rules) ?? byName();
      if (hit) {
        const at = path[hit.index];
        // Where the line joins that chapter: the position after the move, or the one before it when
        // this chapter only has the move into a position whose lines are there.
        const other = hit.other.graph;
        const joinAt = other.has(at.key) ? hit.index : other.has(at.fromKey) && !graph.childrenOf(at.fromKey).length ? hit.index - 1 : undefined;
        // Carrying on there, this chapter keeps the line up to the transposition (the move into the
        // other chapter's position is its answer or its reply there, so the gap it was is filled) when
        // the line has come through this chapter's own part.
        const upTo = joinAt ?? hit.index;
        const own = ownOpeningRef.current;
        const keeps = upTo === hit.index && (!own || path.slice(0, upTo).some((m) => m.key === own || !!self?.keys.has(m.key)));
        const choice = await new Promise<'there' | 'here' | 'cancel'>((resolve) =>
          setEntering({ san: at.san, key: joinAt === undefined || joinAt < 0 ? at.key : path[joinAt].key, before: upTo < hit.index, keeps, other: hit.other, resolve }),
        );
        setEntering(null);
        if (choice === 'cancel') return { added: 0, mineAdded: 0 };
        if (choice === 'there') {
          if (keeps) await addEdges(repId, toEdges(path.slice(0, upTo + 1)), opts);
          // The rest goes on in that chapter, from the same position (with the moves to it, if that
          // chapter doesn't have it yet).
          const theirs = joinAt === undefined ? undefined : joinAt < 0 ? [] : other.pathTo(path[joinAt].key)?.map((m) => m.san);
          const rest = path.slice(theirs ? (joinAt as number) + 1 : 0);
          if (rest.length) await addEdges(hit.other.chapter.id, toEdges(rest), opts);
          navigate(`repertoire/${hit.other.chapter.id}`, { line: [...(theirs ?? []), ...rest.map((m) => m.san)].join(' ') });
          return { added: 0, mineAdded: 0 };
        }
        addHereAnyway.current.add(hit.other.chapter.id);
      }
    }
    const target = colorMode ? await chapterForNewLine(repId as Color, path.map((m) => m.san), askChapter) : repId;
    if (!target) return { added: 0, mineAdded: 0 };
    setSaving(new Set(path.map((m) => `${m.fromKey}|${m.san}`)));
    try {
      return await addEdges(target, toEdges(path), opts);
    } catch (e) {
      setSaving(NOTHING_SAVING);
      throw e;
    }
  };
  const allCards = useCards();
  // The cards you train here: moves marked not to train (and what only they lead to) don't count.
  const cards = useMemo(() => (graph && allCards ? cardsOf(new RepGraph(graph.color, trainable(graph.color, [...graph.byId.values()])), allCards) : undefined), [graph, allCards]);
  // Moves left out of training: those marked not to train and the lines after them (what only they lead to).
  const untrained = useMemo(() => {
    const all = graph ? [...graph.byId.values()] : [];
    if (!graph || !all.some((m) => m.noTrain)) return new Set<string>();
    const kept = new Set(trainable(graph.color, all).map((m) => m.id));
    return new Set(all.filter((m) => !kept.has(m.id)).map((m) => m.id));
  }, [graph]);
  // Coverage is of all this color's chapters together: an Italian chapter isn't "missing" 1...c5 if
  // your Sicilian chapter answers it. The run is kept live as you edit.
  const { scope: colorScope, graph: colorGraph } = useScopeGraph(rep?.color);
  const coverage = useCoverage(rep?.color);
  const settings = useSettings();
  const live = useLiveCoverage(rep?.color ?? '', colorScope, colorGraph, settings, coverage);
  const [line, setLine] = useState<LineMove[]>(() => lineFromSans(initialLine.split(/\s+/).filter(Boolean)));
  // (`initialAt`: a move back along the line, as the address keeps it — see below.)
  const [cursor, setCursor] = useState(() => atOf(initialAt, line.length));
  // Only trust a coverage run that matches the current repertoire and settings.
  const goalN = repTarget(colorScope, settings);
  const freshCoverage = colorScope && settings.loaded && isCoverageFresh(coverage, colorScope, settings) ? coverage : undefined;
  const reach = useLineReach(line.slice(0, cursor), rep?.color, colorGraph, settings, freshCoverage);
  // How often this position comes up if the chapter's opening came up every game: the figure above
  // divided by how often the opening's position (e.g. 1.e4 d6 for a Pirc chapter) comes up.
  const openingNames = useOpeningIndex();
  // Your other chapters of this color, each with its own part of the tree (chapterTerritory): a line
  // added here that goes into one of them is caught (saveLine), and being there says so.
  const chapterGraphs = useChapterGraphs();
  const { chapters: allChapters } = useChaptersAndSets();
  const territories = useMemo<Territory[]>(() => {
    if (colorMode || !rep || !chapterGraphs || !allChapters || !openingNames) return [];
    return allChapters
      .filter((c) => c.color === rep.color && c.id !== rep.id)
      .flatMap((c) => {
        const g = chapterGraphs.get(c.id);
        const t = g && chapterTerritory(g, openingNames, c.name);
        return g && t ? [{ chapter: c, graph: g, ...t }] : [];
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorMode, rep?.id, rep?.color, chapterGraphs, allChapters, openingNames]);
  territoriesRef.current = territories;
  const chapterOpening = useMemo(() => (graph && rep && !colorMode ? chapterPosition(graph, openingNames, rep.name) : undefined), [graph, openingNames, rep, colorMode]);
  // (Its key, for saveLine: a line that goes on to it belongs here, whatever it passes on the way.)
  ownOpeningRef.current = chapterOpening && chapterOpening.key !== graph?.root ? chapterOpening.key : undefined;
  // This chapter as transpositions see it, with the others: whose lines a position's are (holds), and
  // which chapter is the more specific there (outranks). A Zukertort chapter that gets to a Slav position
  // by 1.Nf3 doesn't take the Slav chapter's lines; a chapter with only the move into another's
  // position doesn't keep that position's lines.
  const selfPart = useMemo<ChapterPart | undefined>(() => {
    if (!graph || !rep || colorMode || !chapterOpening) return undefined;
    const atStart = chapterOpening.key === graph.root;
    return { id: rep.id, name: rep.name, graph, key: chapterOpening.key, moves: atStart ? [] : chapterOpening.moves, keys: atStart ? graph.reachableKeys() : keysFrom(graph, chapterOpening.key) };
  }, [graph, rep, colorMode, chapterOpening]);
  const otherParts = useMemo(() => territories.map(partOf), [territories]);
  const allParts = useMemo(() => (selfPart ? [selfPart, ...otherParts] : otherParts), [selfPart, otherParts]);
  const theirsHere = (t: Territory, key: string) => holds(partOf(t), key, allParts) && !(selfPart && outranks(selfPart, partOf(t), key, openingNames));
  claimRef.current = {
    self: selfPart,
    rules: graph && {
      goesOn: (k) => graph.childrenOf(k).length > 0,
      goesOnThere: (t, k) => t.graph.childrenOf(k).length > 0,
      holds: (t, k) => holds(partOf(t), k, allParts),
      outranks: (t, k) => !!selfPart && outranks(selfPart, partOf(t), k, openingNames),
    },
  };
  // Chapters more specific than this one, by their opening's name: a line saved here that gets to one
  // of their openings another way is asked about (saveLine).
  const ownDepth = rep && catchAllOf(rep.name) === undefined ? (chapterOpening?.moves.length ?? 0) : 0;
  scopesRef.current = {
    own: ownOpeningRef.current ? scopeAt(openingNames, ownOpeningRef.current, rep?.name) : undefined,
    others: territories.flatMap((t) => {
      const scope = catchAllOf(t.chapter.name) === undefined && t.moves.length > ownDepth ? scopeAt(openingNames, t.key, t.chapter.name) : undefined;
      return scope ? [{ id: t.chapter.id, scope }] : [];
    }),
  };
  // This chapter's lines that belong in another chapter (misfiledLines): through its opening (Semi-Slav
  // lines in "Queen's Pawn Game: Other lines"), or into its opening another way (1.Nf3 d5 2.d4 Nf6
  // 3.c4 c6 in a Zukertort chapter is the Slav's 3.Nf3 Nf6).
  // (After an edit, with the lines as they were for a moment: worked out once the board and the moves show it.)
  const laterGraph = useDeferredValue(graph);
  const misfiled = useMemo<Misfiled[]>(() => {
    const g = laterGraph;
    if (!g || !rep || colorMode) return [];
    const byId = new Map(territories.map((t) => [t.chapter.id, t]));
    const others = territories.map((t) => ({ id: t.chapter.id, name: t.chapter.name, key: t.key, moves: t.moves, keys: t.keys }));
    const groups = new Map<string, Misfiled>();
    for (const { id, key } of misfiledLines(g, openingNames, rep.name, others)) {
      const m = groups.get(id) ?? { territory: byId.get(id)!, entries: [] };
      m.entries.push({ key, path: g.pathTo(key) ?? [], after: keysFrom(g, key) });
      groups.set(id, m);
    }
    return [...groups.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laterGraph, rep?.name, colorMode, openingNames, territories]);
  // Positions a line that reaches this chapter's opening passes on the way (1.d4 for a Semi-Slav):
  // shared with the chapter that starts there, not "part of" it.
  const headsHome = (key: string) => {
    const own = ownOpeningRef.current;
    if (!own || !graph) return false;
    if (line.slice(cursor).some((m) => m.key === own)) return true;
    const seen = new Set([key]);
    const stack = [key];
    while (stack.length) {
      for (const m of graph.childrenOf(stack.pop()!)) {
        if (m.toKey === own) return true;
        if (!seen.has(m.toKey)) {
          seen.add(m.toKey);
          stack.push(m.toKey);
        }
      }
    }
    return false;
  };
  const openingPath = (chapterOpening?.moves ?? []).map((m) => ({ fromKey: m.fromKey, san: m.san, key: m.toKey }));
  const openingReach = useLineReach(openingPath, rep?.color, colorGraph, settings, freshCoverage);
  const here = line.slice(0, cursor);
  // Past the chapter's opening: on this line, or by the chapter's own move order to here (a line from
  // training can come another way).
  const hereKey = here.length ? here[here.length - 1].key : undefined;
  const pastOpening =
    !!chapterOpening &&
    chapterOpening.moves.length > 0 &&
    hereKey !== chapterOpening.key &&
    ((here.length > chapterOpening.moves.length && here.some((m) => m.key === chapterOpening.key)) ||
      (!!hereKey && !!graph?.pathTo(hereKey)?.some((m) => m.toKey === chapterOpening.key)));
  // (Its place is kept while it loads — "…" — so the coverage box doesn't change size from move to move.)
  const within = pastOpening
    ? { prob: reach.prob !== undefined && openingReach.prob ? Math.min(1, reach.prob / openingReach.prob) : undefined, loading: reach.loading || openingReach.loading }
    : undefined;
  const [flipped, setFlipped] = useState(false);
  // Bumped by ‹ on a phone: the Openings overview slides in.
  const [overviewSignal, setOverviewSignal] = useState(0);
  // Your games (by the wheel, a phone): the overview at its top, From your games, for this chapter or color. (A
  // request from the address after it wins again.)
  const [askedOverview, setAskedOverview] = useState<OverviewRequest>();
  useEffect(() => setAskedOverview(undefined), [sheet?.token]);
  // How many places your recent games left these lines that you haven't dealt with yet (counted while Your games
  // could show: see OpenFromGames), the last count kept meanwhile.
  const [openInGames, setOpenInGames] = useState(() => openFromGamesSeen.get(repId) ?? 0);
  // The move whose annotation menu (symbols and note) is open, from a right-click.
  const [noteTarget, setNoteTarget] = useState<RepAnnotationTarget | null>(null);
  // A move right-clicked in a note, and the move the note is on: its line, to add.
  const [noteLine, setNoteLine] = useState<{ ask: NoteLineAsk; sources: string[] } | null>(null);
  const closeNoteLine = useCallback(() => setNoteLine(null), []);
  /** Takes back the line just added from a note, or by Next gap (offered beside what was added, while that's said). */
  const [undoAdd, setUndoAdd] = useState<(() => Promise<void>) | undefined>();
  // Computers and tablets: a dockable "studio" (tabs, rows and columns you arrange; remembered per
  // device, with a layout of its own for a narrow window).
  // Phones: the board, its buttons and the moves fit on the first screen (see .builder-phone).
  const phone = useMediaQuery(PHONE_QUERY);
  // The buttons around the board (Settings → Board): on a phone, at the strip's end (compact) or in a bar at the foot.
  const layout = useBoardLayout();
  const bars = phone && layout !== 'compact';
  // A touch screen bigger than a phone (an iPad): the move strip under the board instead of the arrows (compact).
  const touch = useMediaQuery(TOUCH_QUERY) && !phone && layout === 'compact';
  const boardWidth = useBoardWidth();
  const [layoutVersion, setLayoutVersion] = useState(0);
  // What Add line just did, in its place for a moment (see `message`, below).
  const [said, setMessage] = useState<string | null>(null);

  // Re-sync when navigated with a different ?line= (or ?at=)
  const lastInitial = useRef(`${initialLine}@${initialAt ?? ''}`);
  useEffect(() => {
    const here = `${initialLine}@${initialAt ?? ''}`;
    if (here !== lastInitial.current) {
      lastInitial.current = here;
      const l = lineFromSans(initialLine.split(/\s+/).filter(Boolean));
      setLine(l);
      setCursor(atOf(initialAt, l.length));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLine, initialAt]);
  // Where you are, kept in the address (in place, not as a step for Back): the Openings tab brings
  // you back here from another tab, as the Games tab does, and so does reopening the page. Not when
  // opened from a training session, which has an address of its own. Written a moment after you stop
  // moving: Safari refuses more than 100 address changes in 30 seconds (holding an arrow key).
  useEffect(() => {
    if (onDone) return;
    const sans = line.map((m) => m.san).join(' ');
    const at = cursor < line.length ? String(cursor) : undefined;
    lastInitial.current = `${sans}@${at ?? ''}`; // (already there: no re-sync)
    const t = setTimeout(() => {
      replaceHash(href(`repertoire/${repId}`, { line: sans || undefined, at, choices: reviewing ? (reviewing.chapter ?? 'all') : undefined }));
      rememberBuilder({ id: repId, line: sans, at, color: rep?.color });
    }, 300);
    return () => clearTimeout(t);
  }, [line, cursor, repId, onDone, reviewing, rep?.color]);

  const key = cursor === 0 ? START_KEY : line[cursor - 1].key;
  const pos = useMemo(() => posFromFen(key)!, [key]);
  const lastMove = cursor > 0 ? line[cursor - 1].uci : undefined;

  const children = graph?.childrenOf(key) ?? [];
  const inRep = graph?.has(key) ?? false;
  // Coverage is of all this color's chapters: a position another chapter has is prepared there.
  const inColor = inRep || (colorGraph?.has(key) ?? false);
  const myTurn = rep ? pos.turn === rep.color : false;
  // Another chapter whose lines from here are there (not one this chapter is more specific than, nor
  // one with just the move into it): said under the board, instead of "End of line".
  const elsewhere = territories.filter((t) => theirsHere(t, key) && !misfiled.some((m) => m.territory === t) && !headsHome(key));
  const cardById = useMemo(() => new Map((cards ?? []).map((c) => [c.id, c])), [cards]);
  /** In the chapter, or being saved to it. */
  const inChapter = (fromKey: string, san: string) => !!graph?.edge(fromKey, san) || saving.has(`${fromKey}|${san}`);
  // The moves being saved are in the chapter now: shown as it has them.
  useEffect(() => {
    if (saving.size && graph && [...saving].every((k) => !!graph.edge(k.slice(0, k.lastIndexOf('|')), k.slice(k.lastIndexOf('|') + 1)))) setSaving(NOTHING_SAVING);
  }, [graph, saving]);
  const lineInRep = line.map((m) => inChapter(m.fromKey, m.san));
  const missingUpToCursor = line.slice(0, cursor).some((_, i) => !lineInRep[i]);
  // (A gap's own line ends in their move, which the chapter doesn't have either: nothing of yours to lose yet.)
  const yoursMissing = line.slice(0, cursor).some((_, i) => !lineInRep[i] && (i % 2 === 0) === (rep?.color === 'white'));
  const hereLine = line
    .slice(0, cursor)
    .map((m) => m.san)
    .join(' ');
  /** The gap Next gap went on to after adding your moves: what it added is said there, until you play on. */
  const [saidAtGap, setSaidAtGap] = useState<string>();
  // Play the next move and Add line is back at once: what it said gives way (it kept the button away for 2.5 s,
  // so adding a line move by move meant waiting after each).
  const sayAdded = (text: string | null) =>
    (missingUpToCursor && hereLine !== saidAtGap) || !text ? null : (
      <>
        {text}
        {undoAdd && (
          <button className="linklike undo-add" onClick={() => void undoAdd()}>
            Undo
          </button>
        )}
      </>
    );
  const message = sayAdded(said);

  const play = async (san: string, add = false) => {
    const r = playSan(pos, san);
    if (!r) return;
    const item: LineMove = { san: r.san, uci: r.uci, fromKey: key, key: r.key };
    if (line[cursor]?.san === r.san) setCursor(cursor + 1);
    else {
      setLine([...line.slice(0, cursor), item]);
      setCursor(cursor + 1);
    }
    if (add && graph) {
      // Adding requires the whole path to be in the repertoire, so add any missing earlier moves too.
      const path = [...line.slice(0, cursor), item];
      await saveLine(path);
    }
  };

  /**
   * Several moves at once (a move further along a Stockfish line): the board goes to the position after
   * them. Not added to the chapter even with auto-add on — it's a look ahead, and Add line keeps it.
   */
  const playMoves = (sans: string[]) => {
    let p = pos;
    let from = key;
    const items: LineMove[] = [];
    for (const san of sans) {
      const r = playSan(p, san);
      if (!r) break;
      items.push({ san: r.san, uci: r.uci, fromKey: from, key: r.key });
      p = r.pos;
      from = r.key;
    }
    if (!items.length) return;
    // The line already carries on this way: just step along it (keeping what comes after).
    if (!items.every((m, i) => line[cursor + i]?.san === m.san)) setLine([...line.slice(0, cursor), ...items]);
    setCursor(cursor + items.length);
  };

  /* ---- The board's corner, folded on a position to come back to it (Home lists them) ---- */
  const folded = useFolded();
  /** Your own names for positions, beside the moves that reach them (✎ above the moves gives one). */
  const names = useNicknames();
  const foldOf = (k: string) => linesFoldId(rep?.color ?? 'white', k);

  /* ---- Play from memory: it plays popular opponent moves, you answer, your moves save as known ---- */
  const [memory, setMemory] = useState<{ startKey: string; startPath: MemoryStep[]; startProb: number } | null>(null);
  // Replies most common first once coverage knows how often they're played.
  const navProbs = coverage?.probs;
  // How often each saved move here is played, for its arrow's weight (a rare position's replies are asked for on their own).
  const counted = moveShares(children, key, navProbs);
  const uncounted = children.length > 1 && !children[0].mine && counted.every((x) => x === undefined);
  const replyRates = useReplyRates(uncounted ? key : undefined, rep?.color);
  const childShares = uncounted ? children.map((m) => replyRates?.[m.san]) : counted;
  const orderKids = useCallback((kids: RepMove[]) => orderedChoices(kids, navProbs), [navProbs]);
  // The scoresheet shows your line and then carries on down the repertoire's main continuation to the
  // end of the line, like a game score. Not in Play from memory: that would give the answers away.
  const display = useMemo(() => {
    const out: LineMove[] = [...line];
    if (memory || !graph) return out;
    const last = out[out.length - 1];
    if (last && !graph.edge(last.fromKey, last.san)) return out; // you've left the repertoire
    const seen = new Set([START_KEY, ...out.map((m) => m.key)]);
    let k = last ? last.key : START_KEY;
    for (let guard = 0; guard < 120; guard++) {
      const m = orderKids(graph.childrenOf(k))[0];
      if (!m || seen.has(m.toKey)) break;
      out.push({ san: m.san, uci: m.uci, fromKey: m.fromKey, key: m.toKey });
      seen.add(m.toKey);
      k = m.toKey;
    }
    return out;
  }, [line, graph, memory, orderKids]);
  // Stockfish's marks on the line (?!, ?, ??): how much of the mover's chances each move gives up against
  // the best move, from Lichess's cloud analysis of each position along it (not while playing from memory).
  const judgeOn = settings.builderJudge && !memory;
  const lineKeys = useMemo(() => (display.length ? [display[0].fromKey, ...display.map((m) => m.key)] : []), [display]);
  const lineEvals = useLineEvals(lineKeys, cursor, judgeOn);
  const judged = judgeOn ? judgeLine(lineEvals, display.map((m) => m.uci), (posFromFen(lineKeys[0] ?? START_KEY)?.turn ?? 'white') === 'white') : [];
  const autoMark = (i: number, edge?: RepMove) => {
    const j = judged[i];
    if (!j || (edge && (moveGlyph(edge) || edge.onPurpose))) return undefined;
    const from = display[i] && posFromFen(display[i].fromKey);
    const bestSan = j.before.best && from ? playUci(from, j.before.best)?.san : undefined;
    const glyph = JUDGEMENT_GLYPH[j.judgement];
    const label = j.judgement === 'inaccuracy' ? 'An inaccuracy' : j.judgement === 'mistake' ? 'A mistake' : 'A blunder';
    return { glyph, title: `${label}, by Lichess's cloud analysis (${formatEvalShort(j.before)} → ${formatEvalShort(j.after)}${bestSan ? `; best was ${bestSan}` : ''})` };
  };
  const goTo = (plies: number) => {
    if (plies > line.length) setLine(display.slice(0, plies));
    setCursor(plies);
  };
  /* ---- The variation picker: at a branch you haven't gone down, → lists the moves instead of picking one ---- */
  // Where it's open (it closes by itself once the board shows another position), and the row chosen.
  const [picker, setPicker] = useState<{ key: string; at: number; selected: number } | null>(null);
  const pickerOpen = !!picker && !memory && picker.key === key && picker.at === cursor;
  const branch = useMemo(() => (graph ? orderKids(graph.childrenOf(key)) : []), [graph, key, orderKids]);
  const pickerRowsHere = useMemo(() => (pickerOpen && graph ? pickerRows(graph, key, navProbs, cursor) : []), [pickerOpen, graph, key, navProbs, cursor]);
  const closePicker = () => setPicker(null);
  const choosePick = (i: number) => setPicker((p) => (p ? { ...p, selected: Math.max(0, Math.min(branch.length - 1, i)) } : p));
  const playPick = (i: number) => {
    const m = branch[i];
    setPicker(null);
    if (m) void play(m.san);
  };
  /**
   * → (▶): plays the choice when the picker is open; at a branch you haven't gone down (the line you're on ends
   * here, and the chapter has two or more moves) it opens the picker, and says so (false: a held ▶ stops there);
   * else on along the line, then down the chapter's commonest continuation.
   */
  const forward = (): boolean | void => {
    if (pickerOpen) return playPick(picker.selected);
    if (opensPicker({ cursor, lineLength: line.length, choices: branch.length, memory: !!memory })) {
      setPicker({ key, at: cursor, selected: 0 });
      return false;
    }
    if (cursor < display.length) goTo(cursor + 1);
    else if (!memory && children[0]) void play(children[0].san);
  };
  /** ← (◀): closes the picker when it's open, else a move back. */
  const back = () => (pickerOpen ? closePicker() : setCursor((c) => Math.max(0, c - 1)));
  /** ↑↓ (the picker closed): the move before or after the one you're on, from the same position, without stepping back. */
  const sibling = (dir: 1 | -1) => {
    if (memory || !graph || cursor === 0) return false;
    const m = siblingMove(graph, navProbs, line[cursor - 1], dir);
    if (!m) return false;
    setLine([...line.slice(0, cursor - 1), { san: m.san, uci: m.uci, fromKey: m.fromKey, key: m.toKey }]);
    return true;
  };
  const [memSkip, setMemSkip] = useState<Set<string>>(new Set());
  const [memState, setMemState] = useState<{ status: 'searching' | 'waiting' | 'done' | 'error'; targetKey?: string; prob?: number; error?: string }>({
    status: 'searching',
  });
  const [memAdded, setMemAdded] = useState(0);
  const memStats = useRef(new Map<string, PositionStats | undefined>());
  const graphRef = useRef(graph);
  graphRef.current = graph;

  useEffect(() => {
    if (!memory || !rep || !settings.loaded) return;
    const ctrl = new AbortController();
    const starting = !memStats.current.size;
    setMemState({ status: 'searching' });
    let animate: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      try {
        const base = await statsProvider(settings, rep.color, ctrl.signal);
        const provider = async (k: string) => {
          if (memStats.current.has(k)) return memStats.current.get(k);
          const s = await base(k);
          memStats.current.set(k, s);
          return s;
        };
        const g = graphRef.current;
        if (!g) return;
        const target = await nextMemoryTarget({
          graph: g,
          color: rep.color,
          startKey: memory.startKey,
          startPath: memory.startPath,
          startProb: memory.startProb,
          threshold: 1 / goalN,
          provider,
          skip: memSkip,
          // Sharp lines go deeper here too (Lichess's cloud analysis only: the Stockfish box is in use).
          sharp: sharpProvider({ local: false, signal: ctrl.signal }),
          deeper: settings.deeperFactor,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        if (!target) {
          setMemState({ status: 'done' });
          return;
        }
        const l = target.path as LineMove[];
        setLine(l);
        // Show the opponent's move being played, then wait for yours. (At once when you've just started: the position
        // before it is the one on the board.)
        if (l.length > memory.startPath.length) {
          setCursor(l.length - 1);
          animate = setTimeout(() => setCursor(l.length), starting && l.length === memory.startPath.length + 1 ? 0 : 350);
        } else setCursor(l.length);
        setMemState({ status: 'waiting', targetKey: l.length ? l[l.length - 1].key : START_KEY, prob: target.prob });
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setMemState({ status: 'error', error: friendlyError(e, 'the opening explorer') });
      }
    })();
    return () => {
      ctrl.abort();
      clearTimeout(animate);
    };
    // Re-run when the repertoire changes (your answer was saved), when you skip, or settings change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memory, rep?.updatedAt, memSkip, settings.loaded, goalN, sourceLabel(settings), settings.deeperFactor]);

  const startMemory = () => {
    memStats.current = new Map();
    setMemSkip(new Set());
    setMemAdded(0);
    setMemory({ startKey: key, startPath: line.slice(0, cursor), startProb: cursor === 0 ? 1 : (reach.prob ?? 1) });
  };
  const stopMemory = () => setMemory(null);
  const skipMemory = () => memState.targetKey && setMemSkip((s) => new Set([...s, memState.targetKey!]));

  const onBoardMove = async (uci: string) => {
    const r = playUci(pos, uci);
    if (!r) return;
    if (memory && memState.status === 'waiting' && key === memState.targetKey && cursor === line.length) {
      const item: LineMove = { san: r.san, uci: r.uci, fromKey: key, key: r.key };
      const path = [...line.slice(0, cursor), item];
      setLine(path);
      setCursor(path.length);
      setMemState({ status: 'searching' });
      const { mineAdded } = await saveLine(path, { known: true });
      setMemAdded((n) => n + mineAdded);
      return;
    }
    play(r.san);
  };

  // The most common hole: an opponent reply you don't answer, or your move with nothing prepared.
  // Only this chapter's: a gap in another chapter is fixed there.
  // (Rarer than the target too: the real biggest hole, not "none".)
  // Right after an edit, while the new run works it out, the last run's holes minus those you've just
  // filled — so the next gap is a tap away, not a wait.
  const lastCoverage = !freshCoverage && colorScope && settings.loaded && coverageMatchesSettings(coverage, colorScope, settings) ? coverage : undefined;
  // Every hole, those to answer down to your goal first ("Next gap" goes through them), then the rarer
  // ones ("Go deeper"). (All of a color's chapters: the whole repertoire's holes, not one opening's.)
  // (Worked out after an edit shows: see laterGraph.)
  const laterColorGraph = useDeferredValue(colorGraph);
  const holes = useMemo(() => {
    const g = laterGraph;
    const cov = freshCoverage ?? (lastCoverage && g ? withoutFilled(lastCoverage, laterColorGraph ?? g) : undefined);
    if (!cov || !g) return undefined;
    return { list: chapterHoles(g, cov, openingNames, rep?.name, colorMode, otherParts), provisional: !freshCoverage };
  }, [freshCoverage, lastCoverage, laterGraph, laterColorGraph, openingNames, rep?.name, colorMode, otherParts]);
  const biggestGap = holes?.list[0];
  /** Holes left to answer down to your goal. */
  const gapsLeft = holes?.list.filter((h) => !h.beyondTarget).length;

  // Done: nothing left to answer down to your goal in this chapter (holes rarer than it don't count) —
  // once the live coverage has caught up with your last edit.
  // (Only once the lines and the opening names have loaded: before, there are no gaps to see.)
  const settled = !!freshCoverage && !live.running && !live.stale && !loading && !!graph && graph.size > 0 && !!openingNames;
  const chapterDone = settled && !gapsLeft;
  const goalText = `1 in ${goalN.toLocaleString()} games${settings.chapterOneInN > 0 && !colorMode ? ` (and 1 in ${settings.chapterOneInN} of the chapter's own)` : ''}`;
  const [cheer, setCheer] = useState<string>();
  useEffect(() => {
    if (!rep || !settled) return;
    // Once per chapter and goal on this device: done again after it wasn't (a goal raised, lines
    // removed) celebrates again.
    const k = `chess-prep:doneCheer:${repId}`;
    const goal = `${goalN}|${settings.chapterOneInN}`;
    const read = () => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    };
    const write = (v: string | null) => {
      try {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      } catch {
        /* not remembered: may cheer again */
      }
    };
    if (!chapterDone) {
      if (read() !== null) write(null);
      return;
    }
    if (read() === goal) return;
    // Done for a moment and it holds (not a passing state while things load or recalculate).
    const t = setTimeout(() => {
      write(goal);
      confetti();
      setCheer(`${colorMode ? `All your ${rep.color === 'white' ? 'White' : 'Black'} chapters are` : `${rep.name} is`} done. You have an answer for everything that comes up in at least 1 in ${goalN.toLocaleString()} games.`);
      setTimeout(() => setCheer(undefined), 8000);
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, chapterDone, repId, goalN, settings.chapterOneInN, biggestGap?.sans.join(' ')]);

  /* ---- Next gap: from hole to hole, without leaving the tab you're answering them in ---- */
  // The hole you last went to (its line and its position), to see when you've answered it.
  const [gapAt, setGapAt] = useState<{ line: string; key: string }>();
  // The holes you've gone past without answering: Next gap tries the others first.
  const passedGaps = useRef(new Set<string>());
  const goToHole = (h: ChapterGap) => {
    const l = lineFromSans(h.sans);
    setLine(l);
    setCursor(l.length);
    setGapAt({ line: h.sans.join(' '), key: l.length ? l[l.length - 1].key : START_KEY });
  };
  /**
   * On to another hole. If you've played moves the chapter doesn't have yet, the line is added first (it was lost), and
   * Undo, for a moment, takes them out and brings you back to them. Called off, or carried on in another chapter: you stay.
   */
  const jumping = useRef(false);
  const jump = async (pick: (list: ChapterGap[]) => ChapterGap | undefined) => {
    if (jumping.current || !holes) return;
    let list = holes.list;
    if (yoursMissing) {
      const from = { line, cursor, gapAt };
      const path = line.slice(0, cursor);
      jumping.current = true;
      try {
        const { added, undo } = await saveLine(path);
        if (!added || !undo) return;
        sayAddedWithUndo(added, async () => {
          await undo();
          if (from.gapAt) passedGaps.current.delete(from.gapAt.line);
          setLine(from.line);
          setCursor(from.cursor);
          setGapAt(from.gapAt);
        });
      } finally {
        jumping.current = false;
      }
      // (The holes are the ones from before these moves: the one they answer isn't one anymore.)
      const left = new Set(path.map((m) => m.fromKey));
      list = list.filter((h) => !left.has(lineFromSans(h.sans).at(-1)?.key ?? START_KEY));
    }
    const h = pick(list);
    if (!h) return;
    goToHole(h);
    setSaidAtGap(h.sans.join(' '));
  };
  const nextGap = () => {
    if (gapAt) passedGaps.current.add(gapAt.line);
    void jump((list) => nextHole(list, hereLine ? hereLine.split(' ') : [], passedGaps.current));
  };
  // On from one of today's openings to fix: with moves of yours on the board that the chapter doesn't have, they're
  // added first, as Next gap does (called off, you stay).
  const leaveFix = async () => {
    if (!onDone || jumping.current) return;
    if (yoursMissing) {
      jumping.current = true;
      try {
        if (!(await saveLine(line.slice(0, cursor))).added) return;
      } finally {
        jumping.current = false;
      }
    }
    onDone();
  };
  // Past your goal: the likeliest rarer hole, when you ask for it.
  const goDeeper = () => void jump((list) => list.find((x) => x.beyondTarget && x.sans.join(' ') !== hereLine));
  // You've answered the hole you went to: Next gap offers the next one (one tap).
  const answered = !!gapAt && !!graph?.childrenOf(gapAt.key).some((m) => m.mine);
  // One green per screen: Add line while there's something to add, then Next gap, else Play from memory.
  const gapNext = answered && !missingUpToCursor;
  // The hole you're on, if you're on one (what the explorer and the moves say about it).
  const holeHere = holes?.list.find((h) => h.sans.join(' ') === hereLine);
  // On a phone the paste panel is over the moves: that tab, when you open it.
  // (And back to the one you were on once it's closed, unless you've gone to another since.)
  useEffect(() => {
    if (!pasting || !phone) return;
    const from = chosenPhoneTab('builder');
    choosePhoneTab('builder', 'moves');
    return () => {
      if (from && chosenPhoneTab('builder') === 'moves') choosePhoneTab('builder', from);
    };
  }, [pasting, phone]);
  // A line pasted from your course: its moves (from the start), then its notes and symbols on them.
  // (`before`: the board's line when you pasted, whose first `p.start` moves come before it.)
  const addPasted = async (p: PastedLine, before: string[]) => {
    if (!rep || !graph) return '';
    const moves = p.moves.map(({ san, uci, fromKey, key: k }) => ({ san, uci, fromKey, key: k }));
    const path = [...lineFromSans(before.slice(0, p.start)), ...moves];
    const { added } = await saveLine(path);
    const noted = await addMoveNotes(
      rep.color,
      p.moves.map((m) => ({ fromKey: m.fromKey, san: m.san, glyphs: m.glyphs, note: m.note })),
    );
    // The board keeps its line when the pasted one is part of it; else it shows the pasted line, where
    // you are if that's on it, else at its end.
    if (!path.every((m, i) => line[i]?.san === m.san)) {
      setLine(path);
      if (!(cursor <= path.length && (cursor === 0 || path[cursor - 1].key === key))) setCursor(path.length);
    }
    return added || noted ? `Added ${plural(added, 'move')}${noted ? `, with notes or symbols on ${noted}` : ''}.` : 'Nothing new: you have all of it.';
  };

  const saidUntil = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(saidUntil.current), []);
  /** What was added, with Undo beside it for a while. */
  const sayAddedWithUndo = (added: number, undo: () => Promise<void>) => {
    clearTimeout(saidUntil.current);
    setMessage(`Added ${plural(added, 'move')}.`);
    setUndoAdd(() => async () => {
      clearTimeout(saidUntil.current);
      setMessage(null);
      await undo();
    });
    saidUntil.current = setTimeout(() => setMessage(null), 8000);
  };
  const addLineToRep = async () => {
    const { added } = await saveLine(line.slice(0, cursor));
    // (None: you called it off, or it went into another chapter, which opens. Nothing was added here to speak of.)
    if (!added) return;
    clearTimeout(saidUntil.current); // (the last one's time isn't this one's)
    setUndoAdd(undefined);
    setMessage(`Added ${plural(added, 'move')}.`);
    saidUntil.current = setTimeout(() => setMessage(null), 2500);
  };

  // A line written in a note: into the chapter the note is in (`sources`: the chapters' moves it's on; with more than
  // one, where Add line would put it), the board staying where it is.
  const addNoteLine = async (sources: string[], l: WrittenLine, train: boolean) => {
    if (!graph || !l.edges.length) return undefined;
    const from = l.edges[0].fromKey;
    const i = from === START_KEY ? 0 : display.findIndex((m) => m.key === from) + 1;
    const way = i || from === START_KEY ? toEdges(display.slice(0, i)) : (graph.pathTo(from) ?? []).map(({ fromKey, toKey, san, uci }) => ({ fromKey, toKey, san, uci }));
    const target = sources.length === 1 || !colorMode ? (colorMode ? chapterOfMoveId(sources[0]) : repId) : await chapterForNewLine(repId as Color, [...way, ...l.edges].map((e) => e.san), askChapter);
    if (!target) return undefined;
    const r = await addWrittenLine(target, l, { train, way });
    if (r.added) sayAddedWithUndo(r.added, r.undo);
    return r;
  };

  const removeMove = async (moveId: string, san: string) => {
    const n = graph ? countBelow(graph, moveId) : 1;
    if (n > 1 && !confirm(`Delete ${san} and the ${n - 1} move(s) that follow it?`)) return;
    const m = graph?.byId.get(moveId);
    if (colorMode) {
      if (m) await deleteUnionMove(m);
    } else await deleteMove(repId, moveId);
  };

  // Play from memory on a phone shows the line as text in a small box: keep the current move in it.
  const lineBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    return beforePaint(() => revealInBox(lineBox.current?.querySelector('.mv.current')));
  }, [cursor, line.length, memory, phone]);
  // On a gap, a phone's Moves tab shows its note, under the current move.
  const holeKey = holeHere?.sans.join(' ');
  useEffect(() => {
    if (phone && holeKey !== undefined) revealInBox(lineBox.current?.querySelector('.gap-note'));
  }, [phone, holeKey, cursor]);

  // keyboard navigation (not with Ctrl / ⌘ / Alt: those are the browser's — Ctrl+F finds, Alt+← goes back)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (pickerOpen && picker) {
        // The picker's keys: ↑↓ choose, → or Enter play, ← or Esc close, 1–9 play that row.
        const n = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
        if (e.key === 'ArrowUp') choosePick(picker.selected - 1);
        else if (e.key === 'ArrowDown') choosePick(picker.selected + 1);
        else if (e.key === 'ArrowRight' || e.key === 'Enter') playPick(picker.selected);
        else if (e.key === 'ArrowLeft' || e.key === 'Escape') closePicker();
        else if (n >= 0 && n < branch.length) playPick(n);
        else if (e.key === 'Home' || e.key === 'End') {
          closePicker();
          if (e.key === 'Home') setCursor(0);
          else goTo(display.length);
        } else if (e.key === 'x' || e.key === 'X') setFlipped((f) => !f);
        else return;
        e.preventDefault();
        return;
      }
      if (e.key === 'ArrowLeft') back();
      else if (e.key === 'ArrowRight') forward();
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // (Nothing to switch to: the page scrolls as it would.)
        if (!sibling(e.key === 'ArrowUp' ? -1 : 1)) return;
      } else if (e.key === 'Home') setCursor(0);
      else if (e.key === 'End') goTo(display.length);
      else if (e.key === 'x' || e.key === 'X') setFlipped((f) => !f);
      else {
        // a: Add line, g: Next gap (its button stops at your goal, and so does its key).
        const does = builderKey(e, { closed: !!memory || !!asking || !!entering || !!noteTarget, unsaved: missingUpToCursor, gapsLeft: fix ? 1 : onDone ? 0 : (gapsLeft ?? 0) });
        if (does === 'add') void addLineToRep();
        else if (does === 'gap') {
          if (fix) void leaveFix();
          else nextGap();
        }
        else return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Your choices (ChoicesReview): positions where you play more than one move and haven't said how
  // often you play each — all of the color's here, or (in a chapter) those touching the chapter.
  const choicesLeft = useMemo(() => {
    const g = colorMode ? laterGraph : laterColorGraph;
    if (!g || !rep || onDone) return 0;
    return choicePositions(g, { chapter: colorMode ? undefined : rep.id }).filter((c) => !c.settled).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorMode, laterGraph, laterColorGraph, rep?.id, onDone]);

  // Opened from another builder's place (`keep`): once the tree is loaded, at the position you were on there if
  // it has it (before anything is drawn: React redraws at once, nothing shows the start first).
  const [keepPending, setKeepPending] = useState(!!keep);
  if (keepPending && !loading && graph && rep) {
    setKeepPending(false);
    const k = keptLine(graph, rep.color, keep);
    if (k) {
      const l = lineFromSans(k.sans);
      setLine(l);
      setCursor(Math.min(k.at, l.length));
    }
  }

  // What to train here, and how big the chapter is: worked out when the cards, the lines or the position change, not
  // at every redraw (the chapter's lines took a few milliseconds a move with hundreds of them).
  const { dueCount, newCount } = useMemo(() => ({ dueCount: (cards ?? []).filter((c) => isDue(c)).length, newCount: (cards ?? []).filter(isNew).length }), [cards]);
  // The same, from this position on (the line to it and everything after it): Train from here.
  const branchCounts = useMemo(() => {
    if (!cards || !graph) return { learn: 0, review: 0, all: 0 };
    const ids = new Set<string>();
    for (const id of movesForLine(graph, key)) {
      const m = graph.byId.get(id);
      if (m) ids.add(cardIdOf(m));
    }
    const here = cards.filter((c) => ids.has(c.id));
    return { learn: here.filter(isNew).length, review: here.filter((c) => isDue(c)).length, all: here.length };
  }, [cards, graph, key]);
  const sizes = useMemo(() => ({ moves: graph?.myMoves().length ?? 0, lines: graph?.leaves().length ?? 0 }), [graph]);

  if (loading) return <div className="muted">Loading…</div>;
  if (!rep || !graph) return <Empty>Chapter not found. <a href={href('repertoire')}>Back to Openings</a></Empty>;

  const orientation: Color = flipped ? (rep.color === 'white' ? 'black' : 'white') : rep.color;
  // The position on the board, played out against Maia or Stockfish. (Not from a session's own small builder: it'd leave the session.)
  const playHere = onDone || memory || pos.isEnd() ? undefined : href('playout', { rep: rep.id, line: line.slice(0, cursor).map((m) => m.san).join(' ') });
  /** A move's note with its moves as links (point at one for its position, tap to keep it open). */
  // (The line to the move: on the line shown, else the chapter's way to it, for the note's move numbers.)
  const lineTo = (m: { fromKey: string }, i?: number): string[] | undefined => {
    if (i !== undefined && display[i]?.fromKey === m.fromKey) return [display[0]?.fromKey ?? START_KEY, ...display.slice(0, i).map((x) => x.key)];
    const path = graph?.pathTo(m.fromKey);
    return path ? [START_KEY, ...path.map((x) => x.toKey)] : undefined;
  };
  const noteOf = (text: string, m: RepMove, i?: number) => {
    const ctx = lineMoveContext(m, lineTo(m, i));
    return ctx ? <NoteText text={text} ctx={ctx} orientation={orientation} onLine={(ask) => setNoteLine({ ask, sources: sourcesOf(m) })} /> : text;
  };
  // A line written in a note, on its own (the plans it mentions aren't lines): into the chapter the note is in.
  const noteLineActions = (sources: string[]): NoteLineActions => ({
    color: rep.color,
    isNew: (fromKey, san) => !graph.edge(fromKey, san),
    add: (l, train) => addNoteLine(sources, l, train),
  });
  const prob = coverage?.probs[key];
  // Play from memory is "zen mode": just the board and the line — no explorer, arrows, notes,
  // engine or stats. If you can't find the move without the explorer, you don't really know it.
  const zen = !!memory;
  const nav = settings.builderNav === 'inline' ? 'inline' : 'scoresheet';
  // Right-click (long-press on touch) a saved move to annotate it: symbols and a note, like a Lichess
  // study. Not in Play from memory. `ply` is the move's place from the start (for its move number).
  const annotate = (m: RepMove | undefined, ply: number) =>
    m && !zen ? annotateProps((x, y) => setNoteTarget({ id: sourcesOf(m)[0], sources: sourcesOf(m), moveId: m.id, san: m.san, ply, x, y })) : {};
  // A saved move as written in the notation: its symbols after it, colored like Lichess.
  // (A move left out of training — and the line after it — is grayed out, symbols' colors and all.)
  // (A move you play less often than your others there — a surprise weapon — is underlined dotted.)
  const sometimes = (m: RepMove) => {
    if (m.share === undefined || !m.mine) return undefined;
    const others = (colorGraph ?? graph)?.childrenOf(m.fromKey).filter((x) => x.mine && !x.noTrain).length ?? 0;
    const p = myShareOf(colorGraph ?? graph!, m.fromKey, m.san);
    return others > 1 && p < 1 / others - 1e-6 ? p : undefined;
  };
  const shown = (m: RepMove) => ({
    san: sanWithGlyphs(m.san, m.glyphs),
    className: `${glyphClass(moveGlyph(m))} ${untrained.has(m.id) ? 'no-train' : ''} ${m.deeper ? 'deeper' : ''} ${sometimes(m) ? 'sometimes' : ''} ${m.plan?.trim() ? 'has-plan' : ''}`,
    title:
      [
        m.noTrain ? 'Not trained, nor the line after it' : untrained.has(m.id) ? 'Not trained: it comes after a move you don’t train' : '',
        m.deeper ? `Sharp line: prepared ${deeperFactor(settings.deeperFactor)}× deeper than your coverage goal from here` : '',
        sometimes(m) ? `You play it in about 1 of ${Math.round(1 / sometimes(m)!)} games here` : '',
        m.plan?.trim() ? `Plan: ${m.plan.trim()}` : '',
        ...(m.glyphs ?? []).map(glyphName),
        m.comment ?? '',
      ]
        .filter(Boolean)
        .join(' · ') || undefined,
  });
  // Back to the default studio layout (the Studio forgets the saved one).
  const resetLayout = () => setLayoutVersion((v) => v + 1);

  // Side lines: the repertoire's other moves where the displayed line could have gone differently,
  // each run ahead to its next choice.
  const sideLines = (i: number): SideLine[] => {
    const m = display[i];
    if (!graph.has(m.fromKey)) return [];
    return orderKids(graph.childrenOf(m.fromKey))
      .filter((c) => c.san !== m.san)
      .map((alt) => {
        const run = [alt];
        const seen = new Set([m.fromKey, alt.toKey]);
        let k = alt.toKey;
        for (let kids = graph.childrenOf(k); kids.length === 1 && run.length < 8 && !seen.has(kids[0].toKey); kids = graph.childrenOf(k)) {
          run.push(kids[0]);
          k = kids[0].toKey;
          seen.add(k);
        }
        const more = graph.childrenOf(k).length;
        return {
          key: alt.id,
          moves: run.map((x, j) => ({ ...shown(x), name: names?.get(x.toKey), note: !!x.comment, menu: annotate(x, i + j) })),
          onSelect: (j: number) => {
            const l = [...display.slice(0, i), ...run.slice(0, j + 1).map((x) => ({ san: x.san, uci: x.uci, fromKey: x.fromKey, key: x.toKey }))];
            setLine(l);
            setCursor(l.length);
          },
          tail: more > 0 ? <span className="ml-more" title={`${more} choice${more === 1 ? '' : 's'} follow — click the line to see them`}>…</span> : undefined,
        };
      });
  };

  const counts = `${plural(sizes.moves, 'move')} · ${plural(sizes.lines, 'line')}`;
  // The chapter itself (not when browsing all of a color's chapters).
  const chapterActions = !colorMode && (
    <>
      <button
        onClick={() => {
          const n = prompt('Rename chapter', rep.name);
          if (n?.trim()) void renameRepertoire(rep.id, n.trim());
        }}
      >
        Rename chapter…
      </button>
      <button
        className="danger"
        onClick={async () => {
          if (!confirm(`Delete “${rep.name}”? Its lines go with it, and the training progress on moves no other chapter has.`)) return;
          await deleteRepertoire(rep.id);
          navigate('repertoire');
        }}
      >
        Delete chapter…
      </button>
    </>
  );
  // In a chapter, the review opens in the builder of all the color's chapters (where the other
  // chapters' moves are on the board too), starting with this chapter's positions.
  const choicesTitle = `Positions where you play more than one move${colorMode ? '' : ' (here, or this chapter and another)'}: keep the ones you'll play, drop the rest, or say how often you play each`;
  const reviewChoices = () => {
    if (colorMode) setReviewing({});
    else navigate(`repertoire/${rep.color}`, { choices: rep.id });
  };
  const choicesPanel = reviewing && colorMode && (
    <ChoicesReview
      graph={graph}
      chapterName={(id) => allChapters?.find((c) => c.id === id)?.name ?? 'another chapter'}
      chapter={reviewing.chapter}
      probs={navProbs}
      threshold={1 / goalN}
      cardOf={(m) => cardById.get(cardIdOf(m))}
      boardKey={key}
      show={(sans) => {
        const l = lineFromSans(sans);
        setLine(l);
        setCursor(l.length);
      }}
      onClose={() => setReviewing(null)}
    />
  );
  const pasteTitle = 'Paste a line copied from your course, with its notes: they go on its moves (from Chessable, copy from the Learn tab)';
  const pastePanel = pasting && !zen && (
    <PastePanel
      ply={cursor}
      line={line.map((m) => m.san)}
      color={rep.color}
      isNew={(fromKey, san) => !(colorGraph ?? graph).edge(fromKey, san)}
      show={(sans) => {
        const l = lineFromSans(sans);
        setLine(l);
        setCursor(l.length);
      }}
      onPaste={addPasted}
      onClose={() => setPasting(false)}
    />
  );
  // On a phone the builder is full screen (no tab bar, like the Lichess app's analysis board): ‹ opens the
  // Openings overview beside it (as swiping left to right does), which has the way back to the page you came from
  // (not another chapter of the builder, nor the Openings tab, which is the builder here) and the app's tabs.
  // Opened from a training session or playing from memory: ‹ goes back to that page, else Home.
  const isBuilder = (h: string) => /^repertoire(\/|$)/.test(pageOf(h));
  const backTo = phone ? backTarget(isBuilder) : undefined;
  const withOverview = phone && !zen && !onDone;
  const backButton = phone && !onDone && (
    <button
      className="small ghost back-btn"
      onClick={() => (withOverview ? setOverviewSignal((n) => n + 1) : backTo ? (window.location.hash = backTo) : navigate(''))}
      title={withOverview ? 'Overview (or pull down from the top)' : `Back to ${backTo ? pageName(backTo) : 'Home'}`}
      aria-label={withOverview ? 'Overview' : `Back to ${backTo ? pageName(backTo) : 'Home'}`}
    >
      ‹
    </button>
  );
  // On a computer, opened from a game's review (its prep's end sends you here): back to that game, where the review
  // has its own way back. (A phone's is in the overview; from training, Continue is.)
  const cameFrom = phone || onDone ? undefined : backTarget((h) => pageOf(h).startsWith('repertoire/'));
  const backToGame = cameFrom && /^games\/(?!new$)./.test(pageOf(cameFrom)) ? cameFrom : undefined;
  // Next gap: the hole after this one, from any tab; it stops at your goal (going deeper is a choice).
  // Not opened from a training session (Continue takes its place).
  const goalLabel = `1 in ${goalN.toLocaleString()}`;
  const gapControl =
    !zen && !onDone && graph.size > 0 ? (
      gapsLeft === undefined ? (
        live.error ? null : (
          <button className="small gap-btn" disabled title="Working out how often each position comes up">
            <span>Next gap</span>
            <span className="gap-sub">finding…</span>
          </button>
        )
      ) : gapsLeft > 0 ? (
        <button
          className={`small gap-btn ${gapNext ? 'primary next-step' : ''}`}
          onClick={nextGap}
          title={`${yoursMissing ? 'Adds the moves on the board, then goes to the' : 'The'} next position you'll meet at least ${goalText} and have no answer for (g)${holes?.provisional ? ' (from the last run while the new one finishes)' : ''}`}
        >
          <span>{answered ? 'Next gap →' : 'Next gap'}</span>
          <span className="gap-sub">{gapsLeft} left</span>
        </button>
      ) : (
        <span className="gap-done">
          <span className="gap-done-text" title={`Done: every position you'll meet at least ${goalText} has an answer`}>
            <span className="good-text">✓ Done</span>
            <span className="gap-sub">to {goalLabel}</span>
          </span>
          {holes?.list.some((h) => h.beyondTarget) && (
            <button
              className="small ghost"
              onClick={goDeeper}
              title={`The likeliest position past your goal you have no answer for (${biggestGap ? `${oneIn(biggestGap.prob)} games` : ''})`}
            >
              Go deeper
            </button>
          )}
        </span>
      )
    ) : null;
  // Compact (a phone, the buttons beside the wheel): Next gap with them, above the wheel, its count on it.
  const gapStrip =
    phone && !bars && !zen && !onDone && graph.size > 0 ? (
      gapsLeft === undefined ? (
        live.error ? null : (
          <button type="button" className="strip-btn gap-strip" disabled title="Next gap: working out how often each position comes up" aria-label="Next gap (working it out)">
            {GAP_ICON}
            <span className="gap-strip-n">…</span>
          </button>
        )
      ) : gapsLeft > 0 ? (
        <button
          type="button"
          className={`strip-btn gap-strip ${gapNext ? 'primary' : ''}`}
          onClick={nextGap}
          title={`Next gap: the next position you'll meet at least ${goalText} and have no answer for (${gapsLeft} left)`}
          aria-label={`Next gap, ${gapsLeft} left`}
        >
          {GAP_ICON}
          <span className="gap-strip-n">{gapsLeft > 999 ? `${Math.floor(gapsLeft / 1000)}k` : gapsLeft}</span>
        </button>
      ) : (
        <button
          type="button"
          className="strip-btn gap-strip done"
          onClick={holes?.list.some((h) => h.beyondTarget) ? goDeeper : undefined}
          disabled={!holes?.list.some((h) => h.beyondTarget)}
          title={`Done: every position you'll meet at least ${goalText} has an answer${holes?.list.some((h) => h.beyondTarget) ? '. Tap to go deeper: the likeliest position past your goal without an answer' : ''}`}
          aria-label="Done to your goal: go deeper"
        >
          <span className="good-text">✓</span>
          <span className="gap-strip-n">{holes?.list.some((h) => h.beyondTarget) ? 'deeper' : 'done'}</span>
        </button>
      )
    ) : null;
  // Once the line on the board is all in the chapter, + Add line has nothing to do: Train takes its place (from
  // here: the due moves, else the new ones, else from memory), with Your games beside it while your recent games
  // left these lines somewhere you haven't dealt with yet (the overview's From your games). Add line is back as
  // soon as a move that isn't in the chapter is played.
  const builtHere = phone && !zen && !onDone && !message && !missingUpToCursor && branchCounts.all > 0;
  const fromHere = cursor > 0 ? ' from here' : colorMode ? ' in these chapters' : ' in this chapter';
  const trainAction: BoardAction | undefined = !builtHere
    ? undefined
    : branchCounts.review
      ? {
          id: 'train',
          label: `Train: review the ${plural(branchCounts.review, 'due move')}${fromHere}`,
          short: 'Train',
          icon: withCount(NAV_ICONS.train, branchCounts.review, 'due'),
          onClick: () => navigate('train', { rep: rep.id, mode: 'review', at: key, t: String(Date.now()) }),
        }
      : branchCounts.learn
        ? {
            id: 'train',
            label: `Train: learn the ${plural(branchCounts.learn, 'new move')}${fromHere}`,
            short: 'Train',
            icon: withCount(NAV_ICONS.train, branchCounts.learn, 'new'),
            onClick: () => navigate('train', { rep: rep.id, mode: 'learn', at: key, t: String(Date.now()) }),
          }
        : {
            id: 'train',
            label: `Train: play from memory${cursor > 0 ? ' from here' : ''} (nothing is due: it plays your opponents' most popular moves and you answer)`,
            short: 'Train',
            icon: NAV_ICONS.train,
            disabled: reach.loading && cursor > 0,
            onClick: startMemory,
          };
  const gamesAction: BoardAction | undefined =
    builtHere && openInGames > 0
      ? {
          id: 'yourgames',
          label: `Your games: ${plural(openInGames, 'place')} your recent games left ${colorMode ? 'these chapters' : 'this chapter'} that you haven't dealt with yet`,
          short: 'Your games',
          icon: withCount(NAV_ICONS.games, openInGames, 'games'),
          onClick: () => setAskedOverview({ scope: repId, view: 'overview', top: true, token: `games:${Date.now()}` }),
        }
      : undefined;
  // On a phone, + Add line sits in the bottom row (where Next gap was; Next gap is at the top): lit when the
  // line on the board isn't all in the chapter yet, with what it said after.
  const addControl =
    phone && !zen && !onDone ? (
      message ? (
        <span className="badge good add-msg">{message}</span>
      ) : builtHere ? (
        <SlimButtons actions={[trainAction, gamesAction]} />
      ) : (
        <StripButton
          className="add-btn"
          icon={BAR_ICONS.add}
          label={missingUpToCursor ? 'Add line: the moves on the board, to the chapter' : 'The line on the board is in the chapter'}
          primary={!!missingUpToCursor}
          onClick={addLineToRep}
          disabled={!missingUpToCursor}
        />
      )
    ) : null;
  // The phone's ⋯: what you do here first, the rest in groups that open in place.
  const phoneMenu = (
    <>
      {/* Short enough for a phone's screen: what you do here first, the rest in groups that open in place. */}
      {!onDone && (
        <button
          onClick={startMemory}
          disabled={reach.loading && cursor > 0}
          title="It plays your opponents' most popular moves and you answer. Your moves are saved as already known (no need to learn them), until everything from here is filled in down to your 1-in-N goal."
        >
          ▶ Play from memory{cursor > 0 ? ' from here' : ''}
        </button>
      )}
      {playHere && (
        <button onClick={() => (window.location.hash = playHere)} title={PLAY_TITLE}>
          Play it out
        </button>
      )}
      {!onDone && !zen && inRep && !(cursor === 0 && graph.size === 0) && (
        <MenuGroup label={cursor === 0 ? (colorMode ? 'Train these chapters' : 'Train this chapter') : 'Train from here'}>
          <button disabled={!branchCounts.learn} onClick={() => navigate('train', { rep: rep.id, mode: 'learn', at: key, t: String(Date.now()) })}>
            Learn the new moves <span className="badge new">{branchCounts.learn}</span>
          </button>
          <button disabled={!branchCounts.review} onClick={() => navigate('train', { rep: rep.id, mode: 'review', at: key, t: String(Date.now()) })}>
            Review the due ones <span className="badge due">{branchCounts.review}</span>
          </button>
          <button disabled={!branchCounts.all} onClick={() => navigate('train', { rep: rep.id, mode: 'drill', at: key, t: String(Date.now()) })}>
            Go over every move <span className="badge">{branchCounts.all}</span>
          </button>
          {cursor > 0 && (
            <>
              <div className="menu-note muted small">{colorMode ? 'All of them' : 'The whole chapter'}</div>
              <button onClick={() => navigate('train', { rep: rep.id, mode: 'learn' })}>
                Learn <span className="badge new">{newCount}</span>
              </button>
              <button onClick={() => navigate('train', { rep: rep.id, mode: 'review' })}>
                Review <span className="badge due">{dueCount}</span>
              </button>
            </>
          )}
        </MenuGroup>
      )}
      {!onDone && choicesLeft > 0 && !reviewing && (
        <button onClick={reviewChoices} title={choicesTitle}>
          Your choices <span className="badge choices">{choicesLeft}</span>
        </button>
      )}
      {(!onDone || fix) && !pasting && !zen && (
        <button onClick={() => setPasting(true)} title={pasteTitle}>
          Paste from your course
        </button>
      )}
      {/* (Compact: its button by the wheel gives way to Train and Your games.) */}
      {builtHere && !bars && <ChessableMenuItem pos={pos} ply={cursor} />}
      <div className="menu-sep" />
      {!onDone && (
        <MenuGroup label={colorMode ? 'These chapters' : 'This chapter'}>
          <button onClick={() => openScope(rep.id)}>Its overview: gaps, weak moves, model games</button>
          <button onClick={() => navigate('linesmap', { scope: colorMode ? rep.color : rep.id, at: line.slice(0, cursor).map((m) => m.san).join(' ') })}>Map of your lines</button>
          {chapterActions}
        </MenuGroup>
      )}
      <MenuGroup label="View">
        <button onClick={() => updateSettings({ builderNav: nav === 'inline' ? 'scoresheet' : 'inline' })}>
          {nav === 'inline' ? 'Show moves as a scoresheet' : 'Show moves inline'}
        </button>
        <button onClick={() => updateSettings({ builderJudge: !settings.builderJudge })} title="Inaccuracies, mistakes and blunders on the line's moves, from Lichess's cloud analysis">
          ?! ? ?? marks: <b>{settings.builderJudge ? 'on' : 'off'}</b>
        </button>
        <button onClick={() => setFlipped(!flipped)}>Flip the board</button>
        <MoveIconsChoice className="menu-thumb" />
        <ThumbChoice className="menu-thumb" />
      </MenuGroup>
      <MenuGroup label="This position">
        <PositionMenuItems pos={pos} ply={cursor} orientation={orientation} chessable={!(builtHere && !bars)} />
      </MenuGroup>
      <div className="menu-note muted small">{counts}</div>
    </>
  );
  // …and in the bottom-bar layouts, named.
  const addAction: BoardAction | undefined =
    phone && !zen && !onDone
      ? {
          id: 'add',
          label: missingUpToCursor ? 'Add line: the moves on the board, to the chapter' : 'The line on the board is in the chapter',
          short: 'Add line',
          icon: BAR_ICONS.add,
          primary: !!missingUpToCursor,
          disabled: !missingUpToCursor,
          onClick: addLineToRep,
          render: message ? () => <span className="badge good add-msg">{message}</span> : undefined,
        }
      : undefined;
  const header = (
    <div className="builder-head">
      {cheer && <CheerToast text={cheer} onClose={() => setCheer(undefined)} />}
      {backButton}
      {backToGame && (
        <a className="btn small" href={backToGame} title="Back to the game's review, where you left it">
          ← The game
        </a>
      )}
      <ChapterSwitcher chapter={rep} line={line.slice(0, cursor).map((m) => m.san)} />
      {/* (On a phone the board's side says it.) */}
      {!phone && <ColorPill color={rep.color} />}
      {/* (Under the board, Next gap's place says so too, when it's there.) */}
      {chapterDone && (zen || !!onDone) && (
        <span className="badge good" title={`Done: every position you'll meet at least ${goalText} has an answer. The biggest gap now is beyond your goal.`}>
          ✓ Done
        </span>
      )}
      {/* (Also at the foot of ⋯: on a smaller screen they make room for the buttons.) */}
      {!phone && <span className="muted small head-counts">{counts}</span>}
      {phone && <span className="spacer" />}
      {/* The Openings overview, in the middle (also ‹, or pull down from here). */}
      {withOverview && (
        <button type="button" className="ov-icon-btn" onClick={() => setOverviewSignal((n) => n + 1)} title="Overview (or pull down from the top)" aria-label="Overview">
          {OVERVIEW_ICON}
          <span className="ov-icon-arrow" aria-hidden="true">
            ⌄
          </span>
        </button>
      )}
      {phone && withOverview && <span className="spacer" />}
      {/* On a phone, Next gap (Play from memory is in ⋯): in the bottom-bar layouts; in the compact one it's with the
          buttons by the wheel. (Not in a training session's Edit line: you're already training, and Continue is
          the way on.) */}
      {phone ? (bars ? gapControl : null) : !onDone && (
        <button
          className={`small ${missingUpToCursor || (gapNext && !!gapsLeft) ? '' : 'primary'}`}
          onClick={startMemory}
          disabled={reach.loading && cursor > 0}
          title="It plays your opponents' most popular moves and you answer. Your moves are saved as already known (no need to learn them), until everything from here is filled in down to your 1-in-N goal."
        >
          ▶{phone ? ' From memory' : ` Play from memory${cursor > 0 ? ' from here' : ''}`}
        </button>
      )}
      {!phone && <span className="spacer" />}
      {!phone && (
        <button className="small ghost" onClick={resetLayout} title="Put the panes back to their original sizes">
          Reset layout
        </button>
      )}
      {/* (Opened from a training session, Continue sits under the board: in the bottom row on a phone.) */}
      {phone ? (
        // One row on a phone: the links and the notation choice wait in a menu (in the bar at the foot, in the
        // bottom-bar layouts).
        !bars && <MoreMenu label="More">{phoneMenu}</MoreMenu>
      ) : onDone ? null : (
        <>
          <a className="btn small" href={href('train', { rep: rep.id, mode: 'learn' })}>
            Learn <span className="badge new">{newCount}</span>
          </a>
          <a className="btn small" href={href('train', { rep: rep.id, mode: 'review' })}>
            Review <span className="badge due">{dueCount}</span>
          </a>
          <a className="btn small" href={scopeHref(rep.id)} title="The overview: how well you know this, its gaps and your weakest moves">
            Overview
          </a>
          {!pasting && !zen && (
            <button className="small" onClick={() => setPasting(true)} title={pasteTitle}>
              Paste
            </button>
          )}
          {choicesLeft > 0 && !reviewing && (
            <button className="small" onClick={reviewChoices} title={choicesTitle}>
              Your choices <span className="badge choices">{choicesLeft}</span>
            </button>
          )}
          <a className="btn small" href={href('linesmap', { scope: colorMode ? rep.color : rep.id })} title="Your lines as a map: where your games go most, where move orders meet, weak patches">
            Map
          </a>
          <a className="btn small" href={href('repertoire')} title="All your chapters, in the Openings overview">
            All
          </a>
          {chapterActions && (
            <MoreMenu label="Chapter">
              {chapterActions}
              {/* (As at the foot of the phone's ⋯: in the header too only where there's room.) */}
              <div className="menu-note muted small">{counts}</div>
            </MoreMenu>
          )}
        </>
      )}
    </div>
  );

  const memoryPanel = memory && (
    <div className="panel memory-panel">
      <div className="row">
        <h3 style={{ margin: 0 }}>{phone ? 'Play from memory' : `Play from memory · ${rep.name}`}</h3>
        <span className="spacer" />
        {memAdded > 0 && !phone && <span className="badge good">{plural(memAdded, 'move')} added</span>}
        {memState.status === 'waiting' && (
          <button className="small" onClick={skipMemory} title="Skip this position for now">
            I don't know this
          </button>
        )}
        <button className="small" onClick={stopMemory}>
          Stop
        </button>
      </div>
      <div className="memory-status">
        {memAdded > 0 && phone && <span className="badge good">{plural(memAdded, 'move')} added</span>}{' '}
        {memState.status === 'searching' && <span className="muted">Finding the next position…</span>}
        {memState.status === 'waiting' && (
          <>
            <b>Your move.</b>{' '}
            <span className="muted">
              {myTurn ? '' : 'Go to the end of the line to answer. '}
              {memState.prob === undefined || memState.prob >= 1 / 1.05
                ? 'This position comes up in every game.'
                : `This position comes up in ${oneIn(memState.prob)} games.`}{' '}
              It saves as known — no need to learn it.
            </span>
          </>
        )}
        {memState.status === 'done' && (
          <span>
            <b>All done.</b> <span className="muted">Everything from here is filled in down to 1 in {goalN} games{memSkip.size ? ` (except ${plural(memSkip.size, 'position')} you skipped)` : ''}.</span>
          </span>
        )}
        {memState.status === 'error' && <div className="error">{memState.error}</div>}
      </div>
    </div>
  );

  // On a hole: how often it comes up, against your goal — so its 1 in N reads as what it is.
  const gapNote = (where: 'moves' | 'explorer') => holeHere && (
    <div className="note gap-note">
      {holeHere.beyondTarget ? (
        <>
          <b>Past your goal:</b> {oneIn(holeHere.prob)} games reach here (your goal is 1 in {goalN.toLocaleString()}), and you have no answer.
        </>
      ) : (
        <>
          <b>A gap:</b> {oneIn(holeHere.prob)} games reach here, and you have no answer yet.
        </>
      )}{' '}
      {/* (A hole is always your move: an opponent's reply you don't answer, or nothing prepared.) */}
      {where === 'explorer' ? 'Press + on your move below, or play it on the board.' : phone ? 'Press + on your move in the Explorer.' : 'Press + on your move in the explorer, or play it on the board.'}
    </div>
  );
  // Opened from a training session: back to it, under the board (in the bottom row on a phone).
  // (One of today's openings to fix: plain Skip until it has an answer, then the green way on to the next.)
  const fixLabel = fix && (yoursMissing ? 'Add it and go on' : fix.done ? fix.next : 'Skip');
  const onGreen = !missingUpToCursor && (!fix || fix.done);
  const goOn = fix ? () => void leaveFix() : onDone;
  const goOnTitle = fix && (yoursMissing ? 'Adds the moves on the board, then goes on (g)' : fix.done ? `${fix.next} (g)` : 'Leave this one: it won’t come back for a week (g)');
  const continueButton = onDone && (
    <button className={`continue-btn ${onGreen ? 'primary next-step' : ''}`} onClick={goOn} title={goOnTitle}>
      {fixLabel ? `${fixLabel}${fix!.done || yoursMissing ? ' →' : ''}` : (doneLabel ?? (phone ? 'Continue →' : 'Continue training →'))}
    </button>
  );
  // What the bar over it keeps of the header.
  const fixBar = fix?.bar({
    menu: phoneMenu,
    name: <span className="keep-case">{rep.name}</span>,
    tools: (
      <>
        {!pasting && (
          <button className="small" onClick={() => setPasting(true)} title={pasteTitle}>
            Paste
          </button>
        )}
        <button className="small ghost" onClick={resetLayout} title="Put the panes back to their original sizes">
          Reset layout
        </button>
      </>
    ),
  });

  // The plan for where you are: the line's moves so far, as saved (none once you've left the repertoire).
  const planPath = (() => {
    const out: RepMove[] = [];
    for (const m of display.slice(0, cursor)) {
      const e = graph.edge(m.fromKey, m.san);
      if (!e) return undefined;
      out.push(e);
    }
    return out.length ? out : undefined;
  })();
  const planEnd = planPath?.[planPath.length - 1];
  const untrainedHere = !!planEnd && untrained.has(planEnd.id);
  // A line's end: your move, with nothing trained after it.
  const lineEndHere = !!planEnd && planEnd.mine && !graph.childrenOf(planEnd.toKey).some((m) => !untrained.has(m.id));
  const movesPanel = (
    <div className="panel moves-panel">
      {/* (On a phone + Add line is in the bottom row; opened from a training session it stays here.) */}
      {(!phone || zen || (!!onDone && (!!message || missingUpToCursor))) && (
      <div className="row moves-head">
        <h3 style={{ margin: 0 }}>Moves</h3>
        {/* The opening's name shares the row with the buttons (on a phone it has a line of its own). */}
        {!zen && !phone ? <OpeningName keys={[START_KEY, ...line.slice(0, cursor).map((m) => m.key)]} after={cursor ? afterMove(line.slice(0, cursor).map((m) => m.san)) : undefined} /> : <span className="spacer" />}
        {!zen && (
          <>
            {/* One place for Add line, what it said, and Train this line: the row doesn't shift as they take turns. */}
            <span className="moves-slot">
              {message ? (
                <span className="badge good">{message}</span>
              ) : missingUpToCursor ? (
                <button className={`primary small ${onDone ? 'next-step' : ''}`} onClick={addLineToRep} title="Add the moves on the board to the chapter (a)">
                  + Add line
                </button>
              ) : (
                // Not from a training session: it would leave the session.
                !onDone &&
                (!inRep || (cursor === 0 && graph.size === 0) ? (
                  <button className="small blue" disabled title="Add this line to your repertoire first">
                    Train from here
                  </button>
                ) : (
                  !phone && (
                    <TrainFromHere
                      whole={cursor === 0}
                      counts={branchCounts}
                      go={(mode) => navigate('train', { rep: rep.id, mode, at: key, t: String(Date.now()) })}
                    />
                  )
                ))
              )}
            </span>
            {!phone && (
              <>
              <button
                className={`small ghost judge-toggle ${settings.builderJudge ? 'on' : ''}`}
                aria-pressed={settings.builderJudge}
                onClick={() => updateSettings({ builderJudge: !settings.builderJudge })}
                title={settings.builderJudge ? 'Inaccuracies, mistakes and blunders marked from Lichess’s cloud analysis (click to hide)' : 'Mark inaccuracies, mistakes and blunders from Lichess’s cloud analysis'}
              >
                ?!
              </button>
              <span className="seg" title="How to show the moves · right-click a move to annotate it (symbols and a note)">
                <button className={`small ${nav === 'scoresheet' ? 'active' : ''}`} onClick={() => updateSettings({ builderNav: 'scoresheet' })}>
                  Scoresheet
                </button>
                <button className={`small ${nav === 'inline' ? 'active' : ''}`} onClick={() => updateSettings({ builderNav: 'inline' })}>
                  Inline
                </button>
              </span>
              </>
            )}
          </>
        )}
      </div>
      )}
      {!zen && phone && <OpeningName keys={[START_KEY, ...line.slice(0, cursor).map((m) => m.key)]} after={cursor ? afterMove(line.slice(0, cursor).map((m) => m.san)) : undefined} />}
      {/* (On a phone the tab scrolls to the current move, so there the note goes under the moves, by it.) */}
      {!zen && !phone && gapNote('moves')}
      {!zen &&
        // Lines of another chapter filed here: which, and a button to move them there.
        misfiled
          .filter(({ territory: t, entries }) => key === graph.root || t.keys.has(key) || entries.some((e) => e.after.has(key) || e.path.some((m) => m.fromKey === key)))
          .map(({ territory: t, entries }) => {
            const ats = entries.map(({ path }) => (path.length ? `${moveNumberPrefix(path.length - 1, true)}${path[path.length - 1].san}` : ''));
            const at = ats.length > 3 ? `${ats.slice(0, 3).join(', ')} and ${ats.length - 3} more` : ats.length > 1 ? `${ats.slice(0, -1).join(', ')} and ${ats[ats.length - 1]}` : ats[0];
            // Through its opening: the lines go there whole. Into it another way: what this chapter has
            // after that position goes there, and this chapter keeps its own way to it.
            const whole = entries.every((e) => e.key === t.key);
            return (
              <div key={t.chapter.id} className="note" style={{ margin: '6px 0' }}>
                This chapter has lines that belong in your “{t.chapter.name}” chapter (from {at}
                {whole ? '' : ', by another move order'}).{' '}
                <button
                  className="linklike"
                  onClick={async () => {
                    const ask = whole
                      ? `Move this chapter's lines from ${at} to “${t.chapter.name}”? They leave this chapter; your training progress stays.`
                      : `Move this chapter's moves after ${at} to “${t.chapter.name}”? This chapter keeps its moves up to there; your training progress stays.`;
                    if (!confirm(ask)) return;
                    for (const e of entries) {
                      if (e.key === t.key) await moveLinesTo(rep.id, t.chapter.id, e.key, chapterOpening?.moves.map((m) => m.id));
                      else await splitOff(rep.id, graph.childrenOf(e.key).map((m) => m.id), { chapterId: t.chapter.id }, { withoutPath: t.keys.has(e.key) });
                    }
                    const first = entries[0];
                    const theirs = first.key === t.key ? undefined : t.graph.pathTo(first.key);
                    navigate(`repertoire/${t.chapter.id}`, { line: (theirs ?? first.path).map((m) => m.san).join(' ') });
                  }}
                >
                  Move them there
                </button>
              </div>
            );
          })}
      <div className="moves-body" ref={lineBox}>
        {zen && phone ? (
          // Play from memory on a phone: the line as a few lines of text, not a tall scoresheet.
          <LineView
            items={display.map((m) => ({ san: m.san, className: inChapter(m.fromKey, m.san) ? undefined : 'out' }))}
            current={cursor}
            onSelect={goTo}
          />
        ) : nav === 'scoresheet' || zen ? (
          <MoveList
            moves={display.map((m, i) => {
              const e = graph.edge(m.fromKey, m.san);
              // The line you're on shows its symbols and notes (not in Play from memory: they'd give it away).
              const s = e && !zen ? shown(e) : undefined;
              const auto = zen ? undefined : autoMark(i, e);
              return {
                san: (s?.san ?? m.san) + (auto?.glyph ?? ''),
                // Only moves you've played that aren't saved stand out (gray, italic).
                folded: folded.has(foldOf(m.key)),
                name: zen ? undefined : names?.get(m.key),
                className: `${e ? (s?.className ?? '') : inChapter(m.fromKey, m.san) ? '' : 'out'} ${auto ? `${glyphClass(auto.glyph)} auto-judged` : ''}`,
                title: [e ? s?.title : inChapter(m.fromKey, m.san) ? undefined : 'Not in your repertoire yet', auto?.title].filter(Boolean).join(' · ') || undefined,
                comment: zen || !e?.comment ? undefined : noteOf(e.comment, e, i),
                menu: annotate(e, i),
              };
            })}
            current={cursor}
            onSelect={goTo}
            sideLines={zen ? undefined : sideLines}
          />
        ) : (
          <InlineMoves
            graph={graph}
            line={display}
            current={cursor}
            order={orderKids}
            onSelect={(path) => {
              setLine(path);
              setCursor(path.length);
            }}
            menuFor={annotate}
            renderNote={noteOf}
            untrained={untrained}
            folded={{ has: (k) => folded.has(foldOf(k)) }}
            names={names}
            autoMark={(edge) => {
              const i = display.findIndex((m) => m.fromKey === edge.fromKey && m.san === edge.san);
              return i < 0 ? undefined : autoMark(i, edge);
            }}
          />
        )}
        {!zen && phone && gapNote('moves')}
        {!zen && rep && planPath && !untrainedHere && <PlanBox color={rep.color} path={planPath} lineEnd={lineEndHere} fenKey={key} />}
      </div>
    </div>
  );

  // The menus and questions the moves and the explorer open (a note on a move, a line going into another chapter, which
  // chapter a line goes in): at the page's own level, over everything, so they show whichever tab or pane is in front
  // (inside the moves pane they were out of sight behind the phone's Explorer tab, and + waited for an answer
  // there was no way to give). On the page's body, so no box around them (a phone tab's size containment) holds
  // them in.
  const dialogs = (
    <>
      {noteTarget && (
        <RepAnnotationMenu
          target={noteTarget}
          ctxOf={(m) => lineMoveContext(m, lineTo(m, noteTarget.ply))}
          orientation={orientation}
          lineActions={noteLineActions(noteTarget.sources ?? [noteTarget.id])}
          onLine={(ask) => setNoteLine({ ask, sources: noteTarget.sources ?? [noteTarget.id] })}
          onClose={() => setNoteTarget(null)}
          onDelete={noteTarget.moveId ? () => void removeMove(noteTarget.moveId!, noteTarget.san) : undefined}
        />
      )}
      {noteLine && <NoteLineMenu key={`${noteLine.ask.x},${noteLine.ask.y}`} ask={noteLine.ask} actions={noteLineActions(noteLine.sources)} onClose={closeNoteLine} />}
      {entering && rep && (
        <EntersChapter
          san={entering.san}
          other={entering.other}
          theirs={(entering.other.graph.pathTo(entering.key) ?? []).map((m) => m.san)}
          opening={openingNames?.get(entering.key)}
          before={entering.before}
          keeps={entering.keeps}
          here={rep.name}
          onChoose={(c) => entering.resolve(c)}
        />
      )}
      {asking && (
        <ChooseChapter
          ids={asking.ids}
          onPick={(id) => {
            asking.resolve(id);
            setAsking(null);
          }}
        />
      )}
    </>
  );

  const engine = <EnginePanel fenKey={key} path={lineKeys.slice(Math.max(0, cursor - 7), cursor)} ply={cursor} onPlay={(san) => play(san)} onJump={playMoves} orientation={orientation} />;
  const coverageBox = (
    <CoverageBox
      reach={reach}
      within={within}
      openingLabel={formatLine((chapterOpening?.moves ?? []).map((m) => m.san))}
      colorLabel={rep ? `${rep.color === 'white' ? 'White' : 'Black'} chapters` : ''}
      inRep={inColor}
      score={coverage?.coverage?.[key]}
      prob={prob}
      oneInN={goalN}
      source={sourceLabel(settings)}
      running={live.running || live.stale}
      error={live.error}
    />
  );
  const reachMark = !reach.error && (reach.prob !== undefined || reach.loading) && (
    <span className="ps-reach" style={{ opacity: reach.loading ? 0.5 : 1 }} title="How often games reach this position">
      {/* Said what it is: beside Next gap's count and your goal, a bare "1 in N" could be either. */}
      {/* (On a narrow phone, just the figure: "reached" makes the tabs' names give way.) */}
      {reach.prob === undefined ? '…' : reach.prob === 0 ? <>never<span className="ps-reach-word"> reached</span></> : <><span className="ps-reach-word">reached </span>1 in {oneInShort(reach.prob)}</>}
      {inColor && doneFrom(coverage?.coverage?.[key]) && !(live.running || live.stale) && <span className="good-text"> ✓</span>}
    </span>
  );
  // With the variation picker open: every choice as an arrow, the chosen one bold, and each row's number on the square
  // its move goes to (the keys 1–9).
  const chosen = pickerOpen ? picker.selected : -1;
  const arrows: Arrow[] = zen
    ? []
    : pickerOpen
      ? branch.map((c, i) => ({ uci: c.uci, paint: { ...sideArrow(c.mine), opacity: i === chosen ? 0.6 : 0.32, lineWidth: i === chosen ? 12 : 6 } }))
      : sideArrows(children, childShares);
  const pickerLabels = pickerOpen ? numberLabels(branch.slice(0, 9).map((c) => c.uci), chosen, !!branch[0]?.mine) : undefined;
  // (Not on the starting position: there's nothing to come back to.)
  const foldHere = foldOf(key);
  const fold =
    cursor > 0 && rep
      ? {
          on: folded.has(foldHere),
          toggle: () => {
            const sans = line.slice(0, cursor).map((m) => m.san);
            void setFold(foldHere, folded.has(foldHere) ? undefined : { fen: key, orientation, lastMove, after: afterMove(sans), lines: { color: rep.color, chapterId: colorMode ? undefined : repId, sans } });
          },
        }
      : undefined;
  const board = <Board pos={pos} orientation={orientation} you={rep.color} interactive lastMove={lastMove} onMove={onBoardMove} arrows={arrows} squareLabels={pickerLabels} fold={fold} />;
  const pickerShown = pickerOpen && (
    <VariationPicker
      rows={pickerRowsHere.map((r) => ({ ...r, name: names?.get(graph.edge(key, r.san)?.toKey ?? '') }))}
      selected={chosen}
      ply={cursor}
      sheet={phone}
      place={pickerPlace(branch.map((c) => c.uci), orientation)}
      onChoose={choosePick}
      onPlay={playPick}
      onClose={closePicker}
    />
  );
  // Like Lichess beside the players: the pieces each side is up, and +points for the side ahead.
  const materialStrip = (color: Color) => (
    <div className={`player-strip mat-strip ${pos.turn === color ? 'to-move' : ''}`}>
      <span className={`strip-dot ${color}`} />
      <span className="muted">{color === 'white' ? 'White' : 'Black'}</span>
      <MaterialBalance pos={pos} color={color} />
    </div>
  );
  // Under the board: the move buttons (a strip to flick on a touch screen), then Flip, Fit, Next gap and
  // the position in Lichess / Chessable / as a FEN.
  const boardPane = (
    <>
      <div className="board-fit" ref={boardWidth}>
        <div className="board-stack">
          {materialStrip(opposite(orientation))}
          {/* (Always this box, so the board isn't drawn anew when the picker opens over it.) */}
          <div className="vp-anchor">
            {board}
            {!phone && pickerShown}
          </div>
          {materialStrip(orientation)}
        </div>
      </div>
      <BoardControls
        moves={
          touch ? (
            <MoveStrip
              className="bp-strip"
              moves={display.map((m) => ({ san: m.san, className: inChapter(m.fromKey, m.san) ? undefined : 'out' }))}
              current={cursor}
              onSelect={goTo}
              onBack={back}
              onForward={forward}
              canForward={cursor < display.length || (!memory && !!children[0])}
            />
          ) : (
            <StepButtons
              first={() => setCursor(0)}
              back={back}
              forward={forward}
              last={() => goTo(display.length)}
              atStart={cursor === 0}
              atEnd={cursor >= display.length && (!!memory || !children[0])}
            />
          )
        }
      >
        <PaneButton icon={BAR_ICONS.flip} title="Flip the board (x)" onClick={() => setFlipped(!flipped)} />
        <PaneButton icon={STEP_ICONS.fit} title="Fit: snap this pane to the board, no spare space around it" onClick={(e) => fitBoard(e.currentTarget)} />
        {gapControl}
        {/* + Add line under the board too, whichever tab is in front (in the moves' head it was out of reach with the
            explorer in front), with what it said after. (A phone has its own, in the bottom row.) */}
        {!phone && !zen && !onDone &&
          (message ? (
            // (With Undo, just that: the row has no room for both, and Undo ended up under the next button. The moves' head says both.)
            undoAdd ? (
              <button className="small" onClick={() => void undoAdd()} title={`${said} Takes ${said === 'Added 1 move.' ? 'it' : 'them'} back.`}>
                Undo add
              </button>
            ) : (
              <span className="badge good add-msg">{message}</span>
            )
          ) : missingUpToCursor ? (
            <button className="primary small next-step add-line-btn" onClick={addLineToRep} title="Add the moves on the board to the chapter (a)">
              + Add line
            </button>
          ) : null)}
        <span className="spacer" />
        {!zen && <PositionButtons pos={pos} ply={cursor} orientation={orientation} play={playHere} />}
        {continueButton}
      </BoardControls>
    </>
  );
  // Each explorer pane remembers its tab (Lichess, Masters, My games, Players).
  const explorerIn = (remember: string) => !zen && (
    <ExplorerPanel
      remember={remember}
      fenKey={key}
      color={rep.color}
      lastSan={cursor > 0 ? line[cursor - 1].san : undefined}
      ply={cursor}
      title={myTurn ? 'Your move' : "Opponent's replies"}
      saved={children.map((c) => {
        const card = cardById.get(cardIdOf(c));
        const childProb = coverage?.probs[c.toKey];
        const prepared = coverage?.coverage?.[c.toKey];
        return {
          id: c.id,
          san: c.san,
          uci: c.uci,
          mine: c.mine,
          onPurpose: c.onPurpose,
          prepared:
            prepared !== undefined && childProb !== undefined && childProb >= 1 / goalN ? (
              <span className="small" style={{ color: coverColor(prepared) }} title="Prepared from the position after this move">
                {Math.round(prepared * 100)}%
              </span>
            ) : undefined,
          // Due or when it's next due — not "new" for a move you haven't learned yet (most of a fresh line).
          extras: card && card.state !== 0 && <CardBadge state={card.state} due={card.due} />,
        };
      })}
      notes={
        // One slim line each, only when there's something to act on: a gap here, or this position's lines kept in another chapter.
        <>
          {holeHere && (
            <div className="ex-flag gap" title={holeHere.beyondTarget ? `Your goal is 1 in ${goalN.toLocaleString()}` : undefined}>
              <b>{holeHere.beyondTarget ? 'Past your goal' : 'A gap'}</b> · {oneIn(holeHere.prob)} games reach here, no answer yet
            </div>
          )}
          {elsewhere.map((t) => (
            <div key={t.chapter.id} className="ex-flag">
              ↪ Kept in “{t.chapter.name}”{' '}
              <button
                className="linklike"
                onClick={() => navigate(`repertoire/${t.chapter.id}`, { line: (t.graph.pathTo(key) ?? []).map((m) => m.san).join(' ') })}
              >
                Open it there
              </button>
            </div>
          ))}
        </>
      }
      onPlay={(san) => play(san)}
      onAdd={(san) => play(san, true)}
      onDelete={(id, san) => removeMove(id, san)}
      reachHere={reach.loading ? undefined : reach.prob}
      weigh={
        colorGraph && {
          graph: colorGraph,
          threshold: 1 / goalN,
          isLearned: (m) => {
            const c = cardById.get(cardIdOf(m));
            return !!c && c.state !== 0;
          },
        }
      }
    />
  );

  // Phones: the board stays on screen; the moves, explorer, Stockfish and coverage are tabs under it
  // (Play from memory: just the status and the line), and the move buttons sit at the bottom.
  if (phone)
    return (
      <>
      {createPortal(dialogs, document.body)}
      <PhoneStudio
        page="builder"
        className={`builder-phone ${zen ? 'zen' : ''} ${withOverview ? 'with-overview' : ''}`}
        // (The top is the Openings overview's handle: pull it down.)
        head={fixBar ?? (!zen && (withOverview ? <OverviewPull>{header}</OverviewPull> : header))}
        board={board}
        // The line's moves, like Chess.com's: a wheel the board follows, upright beside a smaller board, else
        // sideways under it.
        // The material each side is up: at the ends of the evaluation bar's column with Stockfish on, else in a
        // row under the board that folds away when it's even.
        material={(where) =>
          where === 'bar'
            ? { top: <MaterialBalance compact vertical pos={pos} color={opposite(orientation)} />, bottom: <MaterialBalance compact vertical pos={pos} color={orientation} /> }
            : { top: <MaterialBalance pos={pos} color={opposite(orientation)} />, bottom: <MaterialBalance pos={pos} color={orientation} /> }
        }
        strip={(vertical) => (
          <MoveStrip
            vertical={vertical}
            moves={display.map((m) => ({ san: m.san, className: inChapter(m.fromKey, m.san) ? undefined : 'out' }))}
            current={cursor}
            onSelect={goTo}
            onBack={back}
            onForward={forward}
            canForward={cursor < display.length || (!memory && !!children[0])}
          />
        )}
        evalBar={!zen && <EvalBar fenKey={key} orientation={orientation} />}
        // Stockfish at the top, like Chess.com (not while playing from memory)
        engine={!zen && <EnginePanel top fenKey={key} path={lineKeys.slice(Math.max(0, cursor - 7), cursor)} ply={cursor} onPlay={(san) => play(san)} onJump={playMoves} orientation={orientation} />}
        tabs={
          zen
            ? [{ id: 'memory', label: 'Play from memory', kind: 'moves', icon: PANE_ICONS.moves, content: <>{memoryPanel}{movesPanel}</> }]
            : [
                {
                  id: 'moves',
                  label: 'Moves',
                  kind: 'moves',
                  icon: PANE_ICONS.moves,
                  content: (
                    <>
                      {pastePanel}
                      {choicesPanel}
                      {movesPanel}
                    </>
                  ),
                },
                { id: 'explorer', label: 'Explorer', kind: 'explorer', icon: PANE_ICONS.explorer, content: explorerIn('builder') },
                // (Chapters: the switcher on the chapter's name, at the top.)
                // How often games reach this position, on the tab itself: no need to open it to see.
                { id: 'coverage', label: 'Coverage', kind: 'coverage', icon: PANE_ICONS.coverage, mark: reachMark, content: coverageBox },
                // YouTube videos about the position (and Danya's speedrun games): only worked out while it's open.
                {
                  id: 'videos',
                  label: 'Videos',
                  kind: 'videos',
                  icon: PANE_ICONS.videos,
                  lazy: true,
                  content: (
                    <div className="videos-pane">
                      <PositionVideos fenKey={key} sans={line.slice(0, cursor).map((m) => m.san)} onStep={goTo} />
                    </div>
                  ),
                },
              ]
        }
        // Slim icon buttons beside the strip: + Add line (Next gap is at the top), or Continue when opened from a
        // training session, then Chessable / Copy FEN in one tap. (The strip steps through the line; Flip is in ⋯.)
        controls={
          !bars && (
            <>
              {addControl}
              {fix ? (
                // (Said in words under its arrow, as Next gap's count is: Skip and Next are two things.)
                <button type="button" className={`strip-btn gap-strip continue-btn ${onGreen ? 'primary' : ''}`} onClick={goOn} title={goOnTitle} aria-label={fixLabel}>
                  {BAR_ICONS.next}
                  <span className="gap-strip-n">{yoursMissing ? 'Add' : fix.done ? fix.next.replace(/:.*/, '') : 'Skip'}</span>
                </button>
              ) : (
                onDone && <StripButton className="continue-btn" icon={BAR_ICONS.next} label={doneLabel ?? 'Continue'} primary={!missingUpToCursor} onClick={onDone} />
              )}
            </>
          )
        }
        // (Used less often: above the strip, out of the thumb's way.)
        extras={
          !bars && (
            <>
              {!zen && !builtHere && <FenButton slim pos={pos} ply={cursor} />}
              {gapStrip}
              {zen && <StripButton icon={BAR_ICONS.flip} label="Flip the board" onClick={() => setFlipped(!flipped)} />}
            </>
          )
        }
        // The bottom-bar layouts: + Add line (or Continue) named, then ⋯ (the header's menu; Flip while playing
        // from memory) and the arrows.
        bar={
          bars && (
            <BoardBar
              layout={layout as 'bar' | 'named'}
              steps={{
                first: () => setCursor(0),
                back,
                forward,
                last: () => goTo(display.length),
                canBack: cursor > 0,
                canForward: cursor < display.length || (!memory && !!children[0]),
              }}
              // (Stockfish has its own switch at the top, and Flip is in ⋯.)
              actions={[
                builtHere ? trainAction : addAction,
                gamesAction,
                onDone && { id: 'continue', label: fixLabel ?? doneLabel ?? 'Continue', short: fix ? (yoursMissing ? 'Add' : fix.done ? fix.next.replace(/:.*/, '') : 'Skip') : (doneLabel ?? 'Continue').replace(/\s*→$/, ''), icon: BAR_ICONS.next, primary: onGreen, onClick: goOn! },
              ]}
              menu={zen ? <button onClick={() => setFlipped(!flipped)}>Flip the board</button> : phoneMenu}
            />
          )
        }
      />
      {/* The Openings overview beside it (not while playing from memory, or opened from a training session). */}
      {withOverview && (
        <OpeningsOverview
          scope={repId}
          request={askedOverview ?? sheet}
          open={overviewSignal}
          back={backTo ? { label: pageName(backTo), go: () => (window.location.hash = backTo) } : undefined}
        />
      )}
      {builtHere && allChapters && <OpenFromGames scope={repId} color={rep.color} chapters={allChapters} onCount={setOpenInGames} />}
      {/* The variation picker: a sheet from the bottom, under the board. */}
      {pickerShown}
      </>
    );

  const hidden = <div className="muted small studio-hidden">Hidden while you play from memory.</div>;
  const studioPanels: StudioPanelDef[] = [
    { type: 'board', title: 'Board', render: () => <div className="board-pane">{boardPane}</div> },
    { type: 'stockfish', title: 'Engine', fitHeight: true, render: () => (zen ? hidden : engine) },
    {
      type: 'moves',
      title: 'Moves',
      render: () => (
        <>
          {pastePanel}
          {choicesPanel}
          {memoryPanel}
          {movesPanel}
        </>
      ),
    },
    { type: 'explorer', title: 'Explorer', multiple: true, render: (api) => (zen ? hidden : explorerIn(`builder:${api.id}`)) },
    // The videos on your list that show the position (Settings → Videos), added from the + menu.
    { type: 'videos', title: 'Videos', whileVisible: true, render: () => (zen ? hidden : <div className="videos-pane"><PositionVideos fenKey={key} sans={line.slice(0, cursor).map((m) => m.san)} onStep={goTo} /></div>) },
    // Strong games with the pawn structure on the board, from any opening (position search), added from the + menu.
    { type: 'similar', title: 'Similar games', whileVisible: true, render: () => (zen ? hidden : <div className="videos-pane"><SimilarGames fenKey={key} you={rep.color} /></div>) },
    {
      type: 'chapters',
      title: 'Chapters',
      whileVisible: true,
      render: () => (zen ? hidden : <ChaptersPanel color={rep.color} line={line.slice(0, cursor).map((m) => m.san)} current={colorMode ? undefined : rep.id} />),
    },
    {
      type: 'coverage',
      title: 'Coverage',
      fitHeight: true,
      render: () => (zen ? hidden : coverageBox),
    },
    // The Openings overview of this chapter or color (the phone's pull-down overview): a tab beside Chapters (in
    // layouts saved before it, added there once, else beside the explorer or the moves).
    // (Behind its tab it isn't drawn: it's a whole page, and it was drawn again at every move and edit.)
    { type: 'overview', title: 'Overview', joins: ['chapters', 'explorer', 'moves'], whileVisible: true, render: () => (zen ? hidden : <OverviewPane builder={repId} />) },
  ];

  return (
    <div className="builder studio">
      {createPortal(dialogs, document.body)}
      {fixBar ?? (!zen && header)}
      {zen && <div className="builder-head" />}
      <div className="studio-wrap">
        <Suspense fallback={<div className="muted small">Loading the builder…</div>}>
          <Studio storageKey="builder-studio-v1" panels={studioPanels} defaultLayout={defaultBuilderLayout} resetSignal={layoutVersion} />
        </Suspense>
      </div>
    </div>
  );
}

/**
 * Board on the left (coverage under it); Stockfish, moves and the explorer stacked on the right (Chapters and
 * the Overview as tabs beside the explorer). In a
 * narrow window the board is as big as fits beside a 320px column (coverage goes in with the explorer);
 * when there's room under it (a window taller than wide), the explorer runs along the bottom instead.
 */
function defaultBuilderLayout(api: DockviewApi, narrow: boolean) {
  const add = (type: string, title: string, position?: Parameters<DockviewApi['addPanel']>[0]['position'], size?: { initialWidth?: number; initialHeight?: number }) =>
    api.addPanel({ id: type, component: 'panel', title, params: { type }, ...(position ? { position } : {}), ...size });
  if (narrow) {
    // The board's pane: the material strips, the buttons, the position tools and the tab bar (~200px).
    // Coverage is a tab beside the explorer, so the board has the column's height.
    const board = Math.max(280, Math.min(api.height - 200, api.width - 320 - 16));
    const top = board + 200;
    const under = api.height - top >= 260;
    add('board', 'Board');
    add('stockfish', 'Engine', { referencePanel: 'board', direction: 'right' });
    add('moves', 'Moves', { referencePanel: 'stockfish', direction: 'below' });
    add('explorer', 'Explorer', under ? { direction: 'below' } : { referencePanel: 'moves', direction: 'below' });
    add('chapters', 'Chapters', { referencePanel: 'explorer', direction: 'within' });
    add('overview', 'Overview', { referencePanel: 'explorer', direction: 'within' });
    add('coverage', 'Coverage', { referencePanel: 'explorer', direction: 'within' });
    api.getPanel('explorer')?.api.setActive();
    api.getPanel('board')?.group.api.setSize({ width: board + 16 });
    if (under) api.getPanel('explorer')?.group.api.setSize({ height: api.height - top });
    api.getPanel('stockfish')?.group.api.setSize({ height: 160 });
    if (!under) api.getPanel('moves')?.group.api.setSize({ height: Math.round((api.height - 160) * 0.5) });
    return;
  }
  add('board', 'Board');
  add('stockfish', 'Engine', { referencePanel: 'board', direction: 'right' }, { initialWidth: Math.round(api.width * 0.56) });
  add('moves', 'Moves', { referencePanel: 'stockfish', direction: 'below' });
  add('explorer', 'Explorer', { referencePanel: 'moves', direction: 'below' });
  add('chapters', 'Chapters', { referencePanel: 'explorer', direction: 'within' });
  add('overview', 'Overview', { referencePanel: 'explorer', direction: 'within' });
  api.getPanel('explorer')?.api.setActive();
  add('coverage', 'Coverage', { referencePanel: 'board', direction: 'below' }, { initialHeight: 96 });
  // Stockfish starts at the height of a header and three lines (it snaps to its content anyway).
  api.getPanel('stockfish')?.group.api.setSize({ height: 160 });
  api.getPanel('moves')?.group.api.setSize({ height: Math.round((api.height - 160) * 0.5) });
}

/**
 * Snap the board's pane to the board: make its width match the board's height, so the board is as
 * big as the pane's height allows with no spare space beside it (or the pane narrows if too wide).
 */
function fitBoard(from: HTMLElement) {
  const fit = from.closest('.studio-body')?.querySelector('.board-fit') as HTMLElement | null;
  const api = (from.closest('.studio-body') as (HTMLElement & { __dvPanelApi?: DockviewPanelApi }) | null)?.__dvPanelApi;
  if (!fit || !api) return;
  const { clientWidth: w, clientHeight: h } = fit;
  // The players' strips above and below the board take some of the height.
  const stack = fit.querySelector('.board-stack')?.getBoundingClientRect().height ?? 0;
  const square = fit.querySelector('.board-wrap')?.getBoundingClientRect().height ?? 0;
  const want = h - (stack && square ? stack - square : 0);
  if (Math.abs(w - want) > 2) api.group.api.setSize({ width: api.group.api.width + (want - w) });
}

/** A learned move's training state in the explorer: due, or how long until it is. */
function CardBadge({ state, due }: { state: number; due: number }) {
  if (state === 0) return null;
  if (due <= Date.now()) return <span className="badge due">due</span>;
  const days = Math.round((due - Date.now()) / 86_400_000);
  return <span className="badge" title={`Next review ${new Date(due).toLocaleString()}`}>{days < 1 ? '<1d' : `${days}d`}</span>;
}

/** The picker's row numbers on the squares their moves go to (two moves to one square share it: "1·3"), in their side's color; the chosen one lit. */
function numberLabels(ucis: string[], chosen: number, mine: boolean): SquareLabel[] {
  const by = new Map<string, number[]>();
  ucis.forEach((u, i) => by.set(u.slice(2, 4), [...(by.get(u.slice(2, 4)) ?? []), i]));
  return [...by].map(([square, rows]) => ({ square, text: rows.map((i) => i + 1).join('·'), color: rows.includes(chosen) ? sideTag(mine) : trailStep(0, 1, mine ? 'mine' : 'theirs').label }));
}

/** The last count of OpenFromGames for each chapter or color, while it's worked out again. */
const openFromGamesSeen = new Map<string, number>();

/**
 * The places your recent games left a chapter's lines (or a color's) that you haven't dealt with yet: the
 * overview's From your games, counted for the phone builder's Your games. Only mounted while that button could
 * show (it reads every chapter and your games, worked out again as they change).
 */
function OpenFromGames({ scope, color, chapters, onCount }: { scope: string; color: Color; chapters: Chapter[]; onCount: (n: number) => void }) {
  const games = usePrepGames(chapters);
  const rows = useInboxRows(games);
  const n = rows?.filter((x) => (scope === color ? x.color === color : x.chapterId === scope)).length;
  useEffect(() => {
    if (n === undefined) return;
    openFromGamesSeen.set(scope, n);
    onCount(n);
  }, [n, scope, onCount]);
  return null;
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/* ---------------------------------------------------- live coverage score */

function useLiveCoverage(
  repId: string,
  rep: Pick<Repertoire, 'updatedAt' | 'oneInN'> | undefined,
  graph: RepGraph | undefined,
  settings: AppSettings & { loaded: boolean },
  stored: CoverageResult | undefined,
) {
  const [state, setState] = useState<{ running: boolean; queried: number; error?: string }>({ running: false, queried: 0 });
  const fresh = !!rep && isCoverageFresh(stored, rep, settings);
  const sig = `${rep?.updatedAt}|${graph?.size}|${repTarget(rep, settings)}|${settings.probabilitySource}|${settings.speeds.join()}|${settings.rating}|${settings.ratingPool}|${settings.bandsMode}|${settings.manualBands.join()}`;
  useEffect(() => {
    if (!rep || !graph || !graph.size || !settings.loaded || fresh) return;
    const ctrl = new AbortController();
    // Debounce so a burst of edits triggers one recalculation; explorer lookups are cached.
    const t = setTimeout(async () => {
      setState({ running: true, queried: 0 });
      try {
        await runCoverageForGraph(repId, graph, { signal: ctrl.signal, onProgress: (q) => setState({ running: true, queried: q }) });
        setState({ running: false, queried: 0 });
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setState({ running: false, queried: 0, error: friendlyError(e, 'the opening explorer') });
      }
    }, 600);
    return () => {
      clearTimeout(t);
      ctrl.abort();
      setState((s) => (s.running ? { running: false, queried: 0 } : s));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, fresh, settings.loaded]);
  return { ...state, stale: !fresh && !!graph?.size && !state.error };
}

function coverColor(c: number): string {
  if (c >= 0.9) return 'var(--good)';
  if (c >= 0.7) return 'var(--warn)';
  return 'var(--bad)';
}

/* ------------------------------------------------- how often you reach it */

interface LineReach {
  prob?: number;
  /** Explorer stats for the current position (to split the probability over replies). */
  here?: PositionStats;
  /** True when the figure includes other move orders from your repertoire. */
  viaRepertoire?: boolean;
  loading: boolean;
  error?: string;
  /** The position the figure is for. */
  key?: string;
}

function useLineReach(
  path: { fromKey: string; san: string; key: string }[],
  color: Color | undefined,
  graph: RepGraph | undefined,
  settings: AppSettings & { loaded: boolean },
  /** Repertoire-wide reach per position from an up-to-date coverage run (all move orders summed). */
  known?: CoverageResult,
): LineReach {
  const [state, setState] = useState<LineReach>({ loading: true });
  const lineSig = path.map((m) => m.san).join(' ');
  const key = path.length ? path[path.length - 1].key : START_KEY;
  const sig = `${lineSig}|${color}|${graph?.size}|${sourceLabel(settings)}|${known?.computedAt ?? 0}`;
  const pause = useStepPause(120);
  // (Before the frame is painted: with the positions on the way read already, the figure is there with the move.)
  useLayoutEffect(() => {
    if (!color || !settings.loaded) return;
    const ctrl = new AbortController();
    // Drop the previous position's figure at once — showing it while the new one loads is misleading.
    setState({ loading: true });
    const look = async () => {
      try {
        const provider = await statsProvider(settings, color, ctrl.signal);
        const { prob, viaRepertoire } = await reachOf(path, color, provider, graph, known);
        const here = turnOfKey(key) !== color ? await provider(key) : undefined;
        if (!ctrl.signal.aborted) setState({ prob, here, loading: false, viaRepertoire, key });
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setState({ loading: false, error: friendlyError(e, 'the opening explorer') });
      }
    };
    const wait = pause();
    const t = wait ? setTimeout(() => void look(), wait) : void look();
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, settings.loaded]);
  return state;
}

/**
 * How often you reach this position, and how much of what follows is prepared — two numbers; the
 * explanations live in the tooltips.
 */
/** A run's holes without those your lines now fill (an opponent move you've added, a position you've answered). */
function withoutFilled(cov: CoverageResult, graph: RepGraph): CoverageResult {
  const open = <G extends { fromKey: string; san: string }>(gs: G[] | undefined) => gs?.filter((g) => !graph.edge(g.fromKey, g.san));
  const unanswered = <U extends { key: string }>(us: U[] | undefined) => us?.filter((u) => !graph.childrenOf(u.key).length);
  return { ...cov, gaps: open(cov.gaps)!, minorGaps: open(cov.minorGaps), unfinished: unanswered(cov.unfinished)!, minorUnfinished: unanswered(cov.minorUnfinished) };
}

/** "Prepared from here" this high is all of it (a rounding hair short of 1). */
const ALL_PREPARED = 0.9999;
/** Everything from this position is prepared down to your goal. */
const doneFrom = (score: number | undefined) => score !== undefined && score >= ALL_PREPARED;

function CoverageBox({
  reach,
  within,
  openingLabel,
  colorLabel,
  inRep,
  score,
  prob,
  oneInN,
  source,
  running,
  error,
}: {
  reach: LineReach;
  /** If the chapter's opening came up every game (only past the opening's position). */
  within?: { prob?: number; loading: boolean };
  openingLabel: string;
  colorLabel: string;
  inRep: boolean;
  score?: number;
  prob?: number;
  oneInN: number;
  source: string;
  running: boolean;
  error?: string;
}) {
  const p = reach.prob;
  const rare = prob === undefined || prob < 1 / oneInN;
  const err = reach.error ?? error;
  const done = inRep && doneFrom(score) && !running;
  return (
    // (`data-at`: the position the figure is for, as the builder's benchmark checks it: scripts/bench-builder.cjs.)
    <div className={`panel coverage-box ${done ? 'done' : ''}`} data-at={reach.loading ? undefined : reach.key}>
      {/* One row, short labels: the box keeps its height from move to move (the board beside it doesn't jump). */}
      <div className="cov-stats">
      <div
        className="cov-stat"
        title={`How often this position appears in your games, if you play your moves and opponents answer like ${source}. Every move order in all your ${colorLabel} counts.`}
      >
        <b style={{ opacity: reach.loading ? 0.5 : 1 }}>{reach.error ? '—' : p === undefined ? '…' : p === 0 ? 'never' : oneIn(p)}</b>
        <span>{p !== undefined && p >= 1 / 1.05 ? 'reaches here' : 'games reach here'}</span>
      </div>
      {within && (
        <div className="cov-stat" title={`How often this position comes up if this chapter's opening (${openingLabel}) came up in every game.`}>
          <b style={{ opacity: within.loading ? 0.5 : 1 }}>{within.prob === undefined ? '…' : within.prob === 0 ? 'never' : oneIn(within.prob)}</b>
          <span>within this opening</span>
        </div>
      )}
      {!inRep && (
        <div className="cov-stat" title={`This position isn't in any of your ${colorLabel}: add a line to it to see how much of what follows is prepared.`}>
          <b style={{ color: 'var(--faint)' }}>—</b>
          <span>not in your lines</span>
        </div>
      )}
      {inRep && (
        <div
          className="cov-stat"
          title={
            done
              ? rare
                ? `Rarer than your goal (1 in ${oneInN} games): nothing more to prepare from here.`
                : `Every line from here is prepared down to your goal: the games that reach this position stay in your prep until positions get rarer than 1 in ${oneInN} games.`
              : `Of the games that reach this position, the share that stays in your prep until positions get rarer than 1 in ${oneInN} games.`
          }
        >
          <b style={{ color: done ? 'var(--good)' : score !== undefined ? coverColor(score) : undefined, opacity: running ? 0.5 : 1 }}>
            {/* Rounded down: 100% only when it's all of it. */}
            {score === undefined ? (running ? '…' : '—') : done ? '✓ Done' : `${Math.floor(score * 100)}%`}
          </b>
          <span>{done ? (rare ? 'rarer than your goal' : 'prepared from here') : 'prepared from here'}</span>
        </div>
      )}
      </div>
      <span className="spacer" />
      {running && <span className="muted small">updating…</span>}
      {err && (
        <span className="cov-error small" title={err}>
          ⚠ {err.length > 60 ? `${err.slice(0, 57)}…` : err}
        </span>
      )}
    </div>
  );
}

/**
 * A move you're adding goes into another chapter's own part of the tree: carry on there (the rest of
 * the line goes with it), add it to this chapter as well, or not at all.
 */
function EntersChapter({
  san,
  other,
  theirs,
  opening,
  before,
  keeps,
  here,
  onChoose,
}: {
  san: string;
  other: Territory;
  /** That chapter's own way to the position (none: it doesn't have it, the position is named for its opening). */
  theirs: string[];
  /** The position's opening name. */
  opening?: string;
  /** The position is the one before the move (this chapter only has the move into it). */
  before: boolean;
  /** Carrying on there, this chapter keeps the line up to the move. */
  keeps: boolean;
  here: string;
  onChoose: (choice: 'there' | 'here' | 'cancel') => void;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onChoose('cancel');
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onChoose]);
  const where = before ? 'The position before it' : 'The position after it';
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onChoose('cancel')}>
      <div className="panel col choose-chapter" role="dialog" aria-label={`${san} goes into ${other.chapter.name}`} style={{ gap: 10 }}>
        {/* Not an h3: those are capitalized, and d3 mustn't read as D3. */}
        <div className="enters-title">
          {san} goes into “{other.chapter.name}”
        </div>
        {theirs.length || !opening ? (
          <div className="muted small">
            {where} is in your “{other.chapter.name}” chapter, which has its lines from there (it gets there by{' '}
            <span className="mono">{formatLine(theirs)}</span>). Keep them in one place?
          </div>
        ) : (
          <div className="muted small">
            {where} is the {opening}, which your “{other.chapter.name}” chapter is for. Keep it in one place?
          </div>
        )}
        {keeps && (
          <div className="muted small">
            If you continue there, “{here}” keeps the line up to {san}, as its way into “{other.chapter.name}”.
          </div>
        )}
        <button className="primary" onClick={() => onChoose('there')}>
          Continue in “{other.chapter.name}”
        </button>
        <button onClick={() => onChoose('here')} title="Fine for a transposition you want in both. A move in two chapters is still trained once.">
          Add it to “{here}” too
        </button>
        <div className="row choose-chapter-foot">
          <span className="muted small">Adding it here too won't ask again about “{other.chapter.name}” until you leave this chapter.</span>
          <button className="small ghost" onClick={() => onChoose('cancel')}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** `id`: the chapter move to read; `sources`: every chapter move it stands for (all get the change). */
/** Train from here: learn the new moves, review the due ones, or go over all of it, from this position on. */
function TrainFromHere({ whole, counts, go }: { whole: boolean; counts: { learn: number; review: number; all: number }; go: (mode: 'learn' | 'review' | 'drill') => void }) {
  const what = whole ? 'in this chapter' : 'from here';
  return (
    <MoreMenu label={whole ? 'Train this chapter' : 'Train this line and everything after it'} triggerClass="blue train-here" trigger={`Train ${whole ? 'chapter' : 'from here'} ▾`}>
      <button disabled={!counts.learn} onClick={() => go('learn')}>
        Learn the new moves {what} <span className="badge new">{counts.learn}</span>
      </button>
      <button disabled={!counts.review} onClick={() => go('review')}>
        Review the due ones {what} <span className="badge due">{counts.review}</span>
      </button>
      <button disabled={!counts.all} onClick={() => go('drill')} title="Learned and new moves, ignoring due dates">
        Go over every move {what} <span className="badge">{counts.all}</span>
      </button>
    </MoreMenu>
  );
}

/** Two chapters fit a new line equally well: which one it goes in. */
function ChooseChapter({ ids, onPick }: { ids: string[]; onPick: (id?: string) => void }) {
  const chapters = useLiveQuery(async () => (await db.repertoires.bulkGet(ids)).filter((c): c is Repertoire => !!c), [ids.join()]);
  const names = useOpeningIndex();
  const graphs = useLiveQuery(async () => {
    const moves = await db.moves.where('repId').anyOf(ids).toArray();
    return new Map(ids.map((id) => [id, moves.filter((m) => m.repId === id)]));
  }, [ids.join()]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onPick(undefined);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onPick]);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onPick(undefined)}>
      <div className="panel col choose-chapter" role="dialog" aria-label="Which chapter does this line go in?" style={{ gap: 8 }}>
        <h3 style={{ margin: 0 }}>Which chapter does this line go in?</h3>
        <div className="muted small">It fits these equally well.</div>
        {(chapters ?? []).map((c) => {
          const g = graphs?.get(c.id);
          const opening = g ? compactLine(chapterPosition(new RepGraph(c.color, g), names, c.name).moves.map((m) => m.san)) : '';
          return (
            <button key={c.id} className="cp-item" onClick={() => onPick(c.id)}>
              <span className="cp-name">{c.name}</span>
              {opening && <span className="cp-line">{opening}</span>}
            </button>
          );
        })}
        <div className="row">
          <span className="spacer" />
          <button className="small ghost" onClick={() => onPick(undefined)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

type RepAnnotationTarget = AnnotationTarget & { id: string; sources?: string[]; /** The move in the builder's graph (to delete it). */ moveId?: string };

/** The annotation menu for a saved repertoire move: reads the move's latest symbols and note, saves as you go. */
function RepAnnotationMenu({
  target,
  ctxOf,
  orientation,
  lineActions,
  onLine,
  onClose,
  onDelete,
}: {
  target: RepAnnotationTarget;
  ctxOf: (m: RepMove) => NoteContext | undefined;
  orientation: Color;
  /** Adding a line written in the note. */
  lineActions: NoteLineActions;
  onLine: (ask: NoteLineAsk) => void;
  onClose: () => void;
  onDelete?: () => void;
}) {
  const deep = deeperFactor(useSettings().deeperFactor);
  const move = useLiveQuery(() => db.moves.get(target.id), [target.id]);
  if (!move) return null;
  const ctx = ctxOf(move);
  const lines = ctx && move.comment?.trim() ? writtenLines(noteSegments(move.comment, ctx)) : [];
  return (
    <AnnotationMenu
      target={target}
      ctx={ctx}
      orientation={orientation}
      onLine={onLine}
      annotation={{ glyphs: move.glyphs, comment: move.comment }}
      onChange={(a) => void Promise.all((target.sources ?? [target.id]).map((id) => setMoveAnnotation(id, a)))}
      onClose={onClose}
      extra={
        <>
          {move.mine && (
            <button
              className="small ghost no-train-toggle"
              title={
                move.noTrain
                  ? 'Train this move and the line after it again (your progress is kept)'
                  : 'Keep it in the chapter, for reference, but leave it and the line after it (what only it leads to) out of training'
              }
              onClick={() => {
                void setNoTrain(move, !move.noTrain);
                onClose();
              }}
            >
              {move.noTrain ? '↺ Train this move again' : '⊘ Don\'t train this move or the line after it'}
            </button>
          )}
          {move.mine && !move.noTrain && <ShareChoice move={move} />}
          {move.mine && (
            <button
              className="small ghost no-train-toggle"
              title={
                move.onPurpose
                  ? 'Point it out again when the engine prefers another move'
                  : 'You play it knowing the engine prefers another move (practical chances, a line you know better, a gambit that scores at your level): the evaluation it gives up stops being pointed out'
              }
              onClick={() => {
                void setOnPurpose(move, !move.onPurpose);
                onClose();
              }}
            >
              {move.onPurpose ? '↺ Not on purpose after all' : '◎ I play this on purpose (the engine prefers another move)'}
            </button>
          )}
          <button
            className="small ghost no-train-toggle"
            title={
              move.deeper
                ? 'Prepare this line to your usual coverage goal again'
                : `A sharp line, where not knowing a rare move loses at once: from here on, positions need an answer when they come up ${deep} times less often than your goal (1 in 800 → 1 in ${(800 * deep).toLocaleString()}). You can change how much deeper in the overview's Coverage, under Goal → change.`
            }
            onClick={() => {
              void setDeeper(move, !move.deeper);
              onClose();
            }}
          >
            {move.deeper ? '↺ Prepare to the usual goal again' : '⚡ Sharp line: prepare deeper from here'}
          </button>
          {lines.length > 0 && <NoteLineList lines={lines} actions={lineActions} />}
          <SplitOffForm move={move} onDone={onClose} />
          {onDelete && (
            <button
              className="small ghost danger"
              title="Delete this move — and the moves only it leads to — from the repertoire"
              onClick={() => {
                onClose();
                onDelete();
              }}
            >
              🗑 Delete this move
            </button>
          )}
        </>
      }
    />
  );
}

/** The choices for how often you play a move (1 in N of your games where you have others). */
const SHARE_CHOICES = [3, 5, 10, 20];

/**
 * How often you play a move of yours, where you have other moves too (every chapter's): evenly, or 1
 * in N of your games there (a surprise weapon) — with the split that makes.
 */
function ShareChoice({ move }: { move: RepMove }) {
  const yours = useLiveQuery(async () => {
    const all = await db.moves.where('fromKey').equals(move.fromKey).filter((m) => m.mine && !m.noTrain).toArray();
    // Each move once (it's in every chapter that has it).
    const by = new Map<string, RepMove>();
    for (const m of all) if (!by.has(m.san) || (by.get(m.san)!.share === undefined && m.share !== undefined)) by.set(m.san, m);
    return [...by.values()].sort((a, b) => a.createdAt - b.createdAt);
  }, [move.fromKey, move.san, move.share]);
  if (!yours || yours.length < 2) return null;
  const shares = myShares(yours);
  const even = evenSplit(shares);
  const i = Math.max(0, yours.findIndex((m) => m.san === move.san));
  const n = move.share && !even ? Math.round(1 / move.share) : undefined;
  // (The others at the position change with it: see shareChange.)
  const choose = async (share: number | 'even') => {
    const next = shareChange(yours, i, share);
    for (let j = 0; j < yours.length; j++) if (next[j] !== yours[j].share) await setShare(yours[j], next[j]);
  };
  return (
    <div
      className="share-choice col"
      title="Coverage splits your games between your moves in a position: evenly, unless you say otherwise. A surprise weapon you play now and then counts that much less, and so do the lines it transposes into, while your main moves count for more. Its chapter is still prepared to the chapter’s own goal (1 in N of the games reaching its opening)."
    >
      <span className="small">How often you play {move.san} here</span>
      <div className="segmented" role="group" aria-label={`How often you play ${move.san} here`}>
        <button className={`small ${even ? 'active' : ''}`} onClick={() => void choose('even')}>
          Evenly
        </button>
        {SHARE_CHOICES.map((c) => (
          <button key={c} className={`small ${n === c ? 'active' : ''}`} onClick={() => void choose(1 / c)}>
            1 in {c}
          </button>
        ))}
      </div>
      <span className="muted small">
        Your games here: {yours.map((m, i) => `${m.san} ${pct(shares[i], shares[i] < 0.1 ? 1 : 0)}`).join(' · ')}
      </span>
    </div>
  );
}

/**
 * Split a chapter by hand: this move — and, checked, other moves from the same position (a few rare
 * replies, say, to keep together) — and everything after them go to a new chapter (named after the
 * opening) or an existing one; the moves leading there come along so it starts from move 1.
 */
function SplitOffForm({ move, onDone }: { move: RepMove; onDone: () => void }) {
  const chapterId = chapterOfMoveId(move.id);
  const [open, setOpen] = useState(false);
  const chapter = useLiveQuery(() => db.repertoires.get(chapterId), [chapterId]);
  const others = useLiveQuery(async () => (chapter ? (await db.repertoires.where('color').equals(chapter.color).toArray()).filter((c) => c.id !== chapterId) : []), [chapter]);
  // null until you type one: the suggested name, which follows the moves checked.
  const [name, setName] = useState<string | null>(null);
  const [into, setInto] = useState('new');
  const [keepCopy, setKeepCopy] = useState(false);
  const [info, setInfo] = useState<{ path: string[]; ply: number; siblings: RepMove[]; oneName: string; branchName: string }>();
  const [also, setAlso] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || !chapter) return;
    let off = false;
    void (async () => {
      const moves = await db.moves.where('repId').equals(chapterId).toArray();
      const g = new RepGraph(chapter.color, moves);
      const before = g.pathTo(move.fromKey) ?? [];
      const line = [...before, move];
      const names = await loadOpeningIndex();
      const deepestName = (keys: string[]) => {
        for (let i = keys.length - 1; i >= 0; i--) {
          const n = names.get(keys[i]);
          if (n) {
            const p = nameParts(n);
            return p.variation ? `${p.family}: ${p.variation}` : p.family;
          }
        }
      };
      // One line: named after the deepest named position on the way, or just after (its first branch).
      const keys = [...line.map((m) => m.toKey)];
      for (let k = move.toKey, i = 0; i < 6; i++) {
        const next = g.childrenOf(k)[0];
        if (!next) break;
        keys.push(next.toKey);
        k = next.toKey;
      }
      if (!off)
        setInfo({
          path: line.map((m) => m.san),
          ply: before.length,
          siblings: g.childrenOf(move.fromKey).filter((m) => m.id !== move.id),
          oneName: deepestName(keys) ?? `${chapter.name}${chapter.name.includes(':') ? ', ' : ': '}${move.san}`,
          // Several moves: after the position they're played from.
          branchName: deepestName(before.map((m) => m.toKey)) ?? chapter.name,
        });
    })();
    return () => {
      off = true;
    };
  }, [open, chapter, chapterId, move]);

  if (!open)
    return (
      <button className="small ghost split-off-toggle" onClick={() => setOpen(true)} title="Move this move and everything after it to another chapter (or a new one)">
        ✂ Move to another chapter…
      </button>
    );
  const label = (m: RepMove) => `${moveNumberPrefix(info?.ply ?? 0, true)}${m.san}`;
  const chosen = [move, ...(info?.siblings ?? []).filter((m) => also.includes(m.id))];
  // Several replies: a catch-all for the opening's other lines ("Italian Game: Other lines").
  const suggested = !info ? '' : chosen.length > 1 ? catchAllName(info.branchName) : info.oneName;
  const newName = name ?? suggested;
  const go = async () => {
    setError(null);
    try {
      const id = await splitOff(
        chapterId,
        chosen.map((m) => m.id),
        into === 'new' ? { name: newName } : { chapterId: into },
        { keepCopy },
      );
      onDone();
      navigate(`repertoire/${id}`, { line: (info?.path ?? []).join(' ') });
    } catch (e) {
      setError(friendlyError(e, 'your openings'));
    }
  };
  return (
    <div className="split-off col" style={{ gap: 6 }}>
      {/* Not the uppercase label: "3...h6" mustn't read "3...H6". */}
      <div className="split-off-title">
        Move {chosen.map(label).join(', ')} and everything after {chosen.length > 1 ? 'them' : 'it'}
      </div>
      {!!info?.siblings.length && (
        <div className="split-off-also">
          <span className="muted small">Together with (other moves from this position):</span>
          {info.siblings.map((m) => (
            <label key={m.id} className="check small">
              <input
                type="checkbox"
                checked={also.includes(m.id)}
                onChange={(e) => setAlso((a) => (e.target.checked ? [...a, m.id] : a.filter((x) => x !== m.id)))}
              />
              {label(m)}
            </label>
          ))}
        </div>
      )}
      <select value={into} onChange={(e) => setInto(e.target.value)} aria-label="To">
        <option value="new">to a new chapter</option>
        {[...(others ?? [])].sort(byName).map((c) => (
          <option key={c.id} value={c.id}>
            to “{c.name}”
          </option>
        ))}
      </select>
      {into === 'new' && <input value={newName} onChange={(e) => setName(e.target.value)} placeholder="New chapter's name" onKeyDown={(e) => e.stopPropagation()} />}
      {into === 'new' && catchAllOf(newName) !== undefined && (
        <div className="muted small">
          Catch-all: when you add from All {chapter ? colorName(chapter.color) : ''} chapters, {catchAllOf(newName) ? `${catchAllOf(newName)} lines` : 'lines'} that no other
          chapter has go here.
        </div>
      )}
      <label className="check small">
        <input type="checkbox" checked={keepCopy} onChange={(e) => setKeepCopy(e.target.checked)} /> Keep a copy in “{chapter?.name}”
      </label>
      {error && <div className="error small">{error}</div>}
      <div className="row">
        <button className="small ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <span className="spacer" />
        <button className="small primary" onClick={go} disabled={into === 'new' && !newName.trim()}>
          {keepCopy ? 'Copy' : 'Move'}
        </button>
      </div>
    </div>
  );
}

/** Swiped up this far (px), the toast goes. */
const SWIPE_AWAY = 30;

/** "🎉 … is done": closes with ✕, a tap, swiping it up, or by itself after a few seconds. */
function CheerToast({ text, onClose }: { text: string; onClose: () => void }) {
  const start = useRef<number | null>(null);
  const [dy, setDy] = useState(0);
  const up = Math.min(0, dy);
  return (
    <div
      className="cheer-toast"
      role="status"
      style={up ? { transform: `translate(-50%, ${up}px)`, opacity: Math.max(0.2, 1 + up / 120), animation: 'none' } : undefined}
      onClick={onClose}
      onTouchStart={(e) => {
        start.current = e.touches[0].clientY;
      }}
      onTouchMove={(e) => {
        if (start.current !== null) setDy(e.touches[0].clientY - start.current);
      }}
      onTouchEnd={() => {
        if (dy < -SWIPE_AWAY) onClose();
        start.current = null;
        setDy(0);
      }}
    >
      <span className="cheer-text">
        <span aria-hidden>🎉</span> {text}
      </span>
      <button
        className="cheer-close ghost"
        aria-label="Close"
        title="Close"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        ✕
      </button>
    </div>
  );
}
