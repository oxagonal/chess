/** Maia's net (public/maia, src/workers/maia.wasm) in node, for the benchmarks: how many players of a rating play each move. */
import { readFileSync } from 'node:fs';
import { keyOf, legalMoves, turnOfKey } from '../../src/lib/chess';
import { maiaBoards, maiaIndex, MAIA_SCORES, maiaShares } from '../../src/lib/maia';
import type { Position } from 'chessops/chess';

export async function nodeMaia(): Promise<(pos: Position, rating: number) => Map<string, number>> {
  const { instance } = await WebAssembly.instantiate(readFileSync('src/workers/maia.wasm'), {});
  const net = instance.exports as unknown as { memory: WebAssembly.Memory; net_ptr(): number; net_bytes(): number; boards_ptr(): number; logits_ptr(): number; net_run(self: number, other: number): void };
  const file = readFileSync('public/maia/maia3-5m-q8-1.bin');
  if (file.length !== net.net_bytes()) throw new Error('not the net');
  new Uint8Array(net.memory.buffer, net.net_ptr(), file.length).set(file);
  return (pos, rating) => {
    const key = keyOf(pos);
    const boards = maiaBoards(key);
    new Uint8Array(net.memory.buffer, net.boards_ptr(), boards.length).set(boards);
    net.net_run(rating, rating);
    const scores = new Float32Array(net.memory.buffer, net.logits_ptr(), MAIA_SCORES);
    const moves = legalMoves(pos);
    const shares = maiaShares(moves.map((m) => scores[maiaIndex(m.uci, turnOfKey(key) === 'black')]));
    return new Map(moves.map((m, i) => [m.uci, shares[i]]));
  };
}
