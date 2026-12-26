import 'fake-indexeddb/auto';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MoveList, type ListMove } from '../components/MoveList';
import { VariationPicker } from '../components/VariationPicker';
import { db } from '../db/db';
import { setNickname } from '../db/nicknames';

// (The figurines setting is read from a store the server renderer can't ask.)
vi.mock('../components/PieceIcon', () => ({ San: ({ san }: { san: string }) => san }));

const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const moves = (names: Record<number, string>): ListMove[] => ['e4', 'c5', 'Nf3', 'e6'].map((san, i) => ({ san, name: names[i] }));

describe('your own names for lines', () => {
  beforeEach(() => db.nicknames.clear());

  it('a name is trimmed, replaced and taken away', async () => {
    await setNickname('k', '  The Heist ');
    expect((await db.nicknames.get('k'))?.name).toBe('The Heist');
    await setNickname('k', 'The Vault');
    expect((await db.nicknames.get('k'))?.name).toBe('The Vault');
    await setNickname('k', ' ');
    expect(await db.nicknames.get('k')).toBeUndefined();
  });

  it('is beside the move that reaches the position, whole in its tooltip', () => {
    const html = renderToStaticMarkup(h(MoveList, { moves: moves({ 2: 'Open season' }), current: 0, onSelect: () => {} }));
    expect(html).toContain('<span class="move-name" title="Open season">Open season</span>');
    expect(html.match(/move-name/g)).toHaveLength(1);
    expect(text(html)).toContain('Nf3 Open season');
  });

  it('is in front of a side line when its first move has it, else beside its move', () => {
    const side = (names: Record<number, string>) =>
      text(renderToStaticMarkup(h(MoveList, { moves: moves({}), current: 0, onSelect: () => {}, sideLines: (i: number) => (i === 2 ? [{ key: 's', moves: ['Nc3', 'Nc6'].map((san, j) => ({ san, name: names[j] })), onSelect: () => {} }] : []) })));
    expect(side({ 0: 'Closed doors' })).toMatch(/Closed doors 2\. ?Nc3 Nc6/);
    expect(side({ 1: 'Closed doors' })).toMatch(/Nc3 Nc6 Closed doors/);
  });

  it('is under its move in the variation picker', () => {
    const rows = [
      { san: 'Nf3', uci: 'g1f3', mine: false, name: 'Open season', plies: 4, lines: 1 },
      { san: 'Nc3', uci: 'b1c3', mine: false, plies: 2, lines: 1 },
    ];
    const html = renderToStaticMarkup(h(VariationPicker, { rows, selected: 0, ply: 2, onSelect: () => {}, onPlay: () => {}, onClose: () => {} } as unknown as Parameters<typeof VariationPicker>[0]));
    expect(html.match(/move-name/g)).toHaveLength(1);
    expect(text(html)).toContain('Nf3 Open season');
  });
});
