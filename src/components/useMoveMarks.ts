/**
 * ?!, ? and ?? on every move of the endgame analysis board's list, both sides', by themselves: the tablebase's word with 7
 * pieces or fewer, else Stockfish's (services/endgameTries). The line it opened with first, then your tries and what you
 * try on the board, each as it's judged.
 */
import { useEffect, useRef, useState } from 'react';
import type { Chess } from 'chessops/chess';
import { db } from '../db/db';
import type { TryMark } from '../lib/endgameTries';
import type { MoveTree, TreeNode } from '../lib/moveTree';
import { holdForReview } from '../services/backgroundReview';
import { judgeMove, knowTry, onVerdict, verdictOn } from '../services/endgameTries';

/** `tryId`: the try it opened with (judged already, or being judged). `skip`: moves judged elsewhere. */
export function useMoveMarks(tree: MoveTree, tryId: string | undefined, skip: (n: TreeNode) => boolean): (id: string) => TryMark | undefined {
  const [, tick] = useState(0);
  // (The background review of your games waits: it uses the same Stockfish.)
  useEffect(() => holdForReview(), []);
  useEffect(() => onVerdict(() => tick((n) => n + 1)), []);
  // What's kept with the try first, so none of it is judged again.
  const [ready, setReady] = useState(!tryId);
  useEffect(() => {
    if (!tryId) return;
    let off = false;
    void db.endgameTries
      .get(tryId)
      .then((t) => t && knowTry(t))
      .catch(() => undefined)
      .then(() => !off && setReady(true));
    return () => {
      off = true;
    };
  }, [tryId]);
  const before = (n: TreeNode) => tree.get(n.parent!).pos as Chess;
  // (Couldn't be judged: not asked over and over.)
  const gaveUp = useRef(new Set<string>());
  const busy = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const next = () => {
    const open = (n: TreeNode) => !!n.parent && !skip(n) && !n.tags.includes('solution') && !gaveUp.current.has(n.id) && !verdictOn(before(n), n.uci);
    return tree.mainline(tree.root).find(open) ?? [...tree.nodes.values()].find(open);
  };
  useEffect(() => {
    if (!ready || busy.current) return;
    busy.current = true;
    void (async () => {
      for (let n = next(); n && live.current; n = next()) {
        const mark = await judgeMove(before(n), n.uci).catch(() => undefined);
        // (One that isn't remembered: the tablebase didn't answer, and Stockfish's word isn't the last.)
        if (!mark || !verdictOn(before(n), n.uci)) gaveUp.current.add(n.id);
      }
      busy.current = false;
    })();
  });
  return (id) => {
    const n = tree.get(id);
    return n.parent ? verdictOn(before(n), n.uci) : undefined;
  };
}
