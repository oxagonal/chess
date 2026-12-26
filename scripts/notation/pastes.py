#!/usr/bin/env python3
"""
Checks how the app reads a line pasted from a course (src/lib/pasteLine.ts), on real annotated lines: the games of
Capablanca's and Lasker's books and the openings of Wikibooks (notation.py fetch gets them), each written out the
ways a copy can look:

 - moves        "4. d4 c6", then the note on its own lines, with the piece letters (a course set to letters, not figures)
 - no letters   the same as Chessable's Learn tab copies it: the pieces are pictures, so "9...Bd6 10.Qe2" is "9... d610. e2"
 - run on       the same without line breaks, as some browsers copy it
 - numbers      Chessable's Explorer tab: the move numbers and the notes, no moves at all
 - book         "4.d4 c6 The note. 5.Bd2", all in one paragraph

each with the line on the board, half of it, a different one, and nothing.

    pip install chess
    python3 scripts/notation/pastes.py            how many lines and notes it reads right
    python3 scripts/notation/pastes.py --show     and what it reads wrong
"""
import argparse, collections, concurrent.futures, json, random, re, subprocess, sys

import chess

from notation import CORPUS, HERE, ROOT, clean, title_moves

# ---------------------------------------------------------------- the lines, and their notes

PARTS = 3
PIECES = {'K': chess.KING, 'Q': chess.QUEEN, 'R': chess.ROOK, 'B': chess.BISHOP, 'N': chess.KNIGHT, 'P': chess.PAWN}
FILE_NAMES = {0: ['QR', 'R'], 1: ['QN', 'N'], 2: ['QB', 'B'], 3: ['Q'], 4: ['K'], 5: ['KB', 'B'], 6: ['KN', 'N'], 7: ['KR', 'R']}


def old_move(board, text):
    """A move in the old descriptive notation ("Kt-KB3", "P x P", "KR-Kt1"), or None if it isn't one here."""
    t = re.sub(r'\s+', '', text.replace('Kt', 'N')).rstrip('.,;')
    t = re.sub(r'(?:dis\.?|dbl\.?|double)?ch\.?$|mate\.?$|e\.?p\.?$|[!?+]+$', '', re.sub(r'[!?+]+$', '', t))
    legal = list(board.legal_moves)
    if re.match(r'^(O-O-O|CastlesQ)', t):
        return next((m for m in legal if board.is_queenside_castling(m)), None)
    if re.match(r'^(O-O|Castles)', t):
        return next((m for m in legal if board.is_kingside_castling(m)), None)
    m = re.match(r'^((?:[QK]?[RNB])?|[QK])?(P?)(?:\((\w+)\))?([-x])(.+)$', t)
    if not m:
        return None
    who, pawn, _at, how, to = m.groups()
    who = who or ''
    promo = re.search(r'(?:=|\()([QRBN])\)?$', to)
    if promo:
        to = to[:promo.start()]
    kind = 'P' if pawn or not who else who[-1]
    side = '' if kind != 'P' and len(who) == 1 else who if kind == 'P' else who[:-1]
    found = []
    for mv in legal:
        piece = board.piece_at(mv.from_square)
        if piece.piece_type != PIECES[kind] or board.is_castling(mv) or board.is_capture(mv) != (how == 'x'):
            continue
        if promo and mv.promotion != PIECES[promo[1]]:
            continue
        rank = chess.square_rank(mv.to_square)
        rank = rank + 1 if board.turn == chess.WHITE else 8 - rank
        names = FILE_NAMES[chess.square_file(mv.to_square)]
        if how == '-':
            if to not in [f'{n}{rank}' for n in names]:
                continue
        else:
            took = board.piece_at(mv.to_square)
            k = chess.piece_symbol(took.piece_type).upper() if took else 'P'
            files = [f'{n}P' for n in names] + ['P'] if k == 'P' else [k] + [s + k for s in 'QK']
            if to.split('(')[0] not in files and to not in [f'{n}{rank}' for n in names]:
                continue
        if side:
            f = chess.square_file(mv.from_square)
            if kind == 'P':
                if side not in FILE_NAMES[f]:
                    continue
            elif (side == 'Q') != (f < 4):
                continue
        found.append(mv)
    return found[0] if len({(m.from_square, m.to_square) for m in found}) == 1 else None


def old_game(rows):
    """A game of an old book, as [(san, note)], as far as its moves can be told."""
    board, out = chess.Board(), []
    text = '\n'.join(rows)
    text = re.sub(r'\[Illustration[^\]]*\]|\{\d+\}', '', text)
    for block in re.split(r'\n\s*\n', text):
        lines = [x for x in block.split('\n') if x.strip()]
        scored = [re.match(r'^\s+(\d+)\.?\s+(\S.*?)(?:\s{3,}(\S.*?))?\s*$', x) for x in lines]
        if lines and all(scored):
            for m in scored:
                for word in (m[2], m[3]):
                    if not word or re.match(r'^[.…\s]+$', word):
                        continue
                    if re.match(r'^(Resigns|Drawn|Draw)', word):
                        return out
                    # (White's half and Black's, by the number.)
                    if int(m[1]) != board.fullmove_number:
                        return out
                    try:
                        mv = board.parse_san(re.sub(r'[!?]+$', '', word.replace('Kt', 'N')))
                    except ValueError:
                        mv = old_move(board, word)
                    if not mv:
                        return out
                    out.append([board.san(mv), ''])
                    board.push(mv)
        elif out:
            note = re.sub(r'\s+', ' ', re.sub(r'[_*]', '', ' '.join(lines))).strip()
            if len(re.findall(r'[a-z]{2,}', note)) >= 3:
                out[-1][1] = (out[-1][1] + '\n\n' + note).strip()
    return out


def games():
    for name in ('capablanca', 'strategy', 'lasker'):
        rows = (CORPUS / f'{name}.txt').read_text(encoding='utf-8-sig').split('\n')
        starts = [i for i, r in enumerate(rows) if re.match(r'^\s*GAME\s+(?:NO\. )?\d+', r)]
        for a, b in zip(starts, starts[1:] + [len(rows)]):
            game = old_game(rows[a + 1:min(b, a + 700)])
            if len(game) >= 10:
                yield {'id': f"{name} {rows[a].strip()}", 'line': game}


def openings():
    """Wikibooks' openings: every page with no page after it, each move with the first words its own page has on it."""
    pages = {}
    for row in open(CORPUS / 'wikibooks.jsonl'):
        page = json.loads(row)
        moves = title_moves(page['title'])
        if not moves:
            continue
        text = re.split(r'\n=+[^\n]*=+[ \t]*(?=\n)', '\n' + clean(page['text']))
        prose = [re.sub(r'^[*#:;\s]+', '', p).strip() for s in text for p in s.split('\n') if p.strip() and not p.lstrip().startswith(('=', '|', '!', '{'))]
        prose = [p for p in prose if len(p) >= 40 and len(re.findall(r'[a-z]{3,}', p)) >= 5]
        pages[tuple(moves)] = '\n\n'.join(prose[:3])
    before = {k[:i] for k in pages for i in range(len(k))}
    for moves in pages:
        if moves not in before and len(moves) >= 6:
            yield {'id': ' '.join(moves), 'line': [[san, pages.get(moves[:i + 1], '')] for i, san in enumerate(moves)]}


# ---------------------------------------------------------------- how a copy looks

bare = lambda san: re.sub(r'=[NBRQ]', '=', re.sub(r'^[NBRQK]', '', san))


def learn(line, letters, breaks=True):
    out, row = [], ''
    for ply, (san, note) in enumerate(line):
        if ply % 2 == 0:
            row += f'{ply // 2 + 1}. '
        elif not row:
            row = f'{ply // 2 + 1}... '
        row += (san if letters else bare(san)) + (' ' if ply % 2 == 0 and not note else '')
        if note:
            out += [row, note]
            row = ''
    if row:
        out.append(row)
    return ('\n' if breaks else ' ').join(x.strip() for x in out)


def numbers(line):
    out = []
    for ply, (_, note) in enumerate(line):
        if ply % 2 == 0:
            out.append(f'{ply // 2 + 1}.')
        elif line[ply - 1][1]:
            out.append(f'{ply // 2 + 1}…')
        if note:
            out.append(note)
    return '\n'.join(out)


def book(line):
    out = []
    for ply, (san, note) in enumerate(line):
        number = f'{ply // 2 + 1}.' if ply % 2 == 0 else f'{ply // 2 + 1}...' if line[ply - 1][1] else ''
        out.append(number + san)
        if note:
            out.append(re.sub(r'\s*\n\s*', ' ', note) + ('' if re.search(r'[.!?:;)\]]$', note) else '.'))
    return ' '.join(out)


KINDS = {'moves': lambda x: learn(x, True), 'no letters': lambda x: learn(x, False), 'run on': lambda x: learn(x, False, False), 'numbers': numbers, 'book': book}


def boards(sans, rng):
    """What's on the board when you paste: the line, half of it, one that leaves it half way, nothing."""
    half = max(1, len(sans) // 2)
    board = chess.Board()
    for san in sans[:half]:
        board.push_san(san)
    other = [m for m in map(board.san, board.legal_moves) if half >= len(sans) or m != sans[half]]
    yield 'all', sans
    yield 'half', sans[:half]
    if other:
        yield 'another', sans[:half] + [rng.choice(sorted(other))]
    yield 'nothing', []


def app(rows, parts=PARTS):
    """The app's reader on every copy, a third of them each in its own process."""
    def run(part):
        r = subprocess.run([str(ROOT / 'node_modules/.bin/tsx'), str(HERE / 'parse.ts'), '--paste'], input='\n'.join(map(json.dumps, part)) + '\n', capture_output=True, text=True, cwd=ROOT)
        if r.returncode:
            sys.exit(r.stderr)
        return [json.loads(x) for x in r.stdout.splitlines() if x]
    out = [None] * len(rows)
    with concurrent.futures.ThreadPoolExecutor(parts) as pool:
        for i, got in enumerate(pool.map(run, [rows[i::parts] for i in range(parts)])):
            out[i::parts] = got
    return out


squash = lambda t: re.sub(r'[\s.…()\[\]]|https?:\S*', '', t or '')


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--show', action='store_true')
    p.add_argument('-n', type=int, default=12)
    p.add_argument('--kind', choices=KINDS)
    p.add_argument('--on', choices=['all', 'half', 'another', 'nothing'])
    p.add_argument('--text', action='store_true', help='with --show, the pasted text too')
    a = p.parse_args()
    rng = random.Random(1)
    sets = {'books': list(games()), 'openings': list(openings())}
    jobs = []
    for source, lines in sets.items():
        for x in lines:
            sans = [s for s, _ in x['line']]
            for kind, write in KINDS.items():
                if a.kind and kind != a.kind:
                    continue
                for on, line in boards(sans, rng):
                    if kind == 'numbers' and on != 'all' or a.on and on != a.on:
                        continue
                    jobs.append({'source': source, 'kind': kind, 'on': on, 'id': x['id'], 'want': x['line'], 'line': line, 'text': write(x['line']), 'color': 'white' if len(sans) % 2 else 'black'})
    print(', '.join(f"{len(v)} {k} ({sum(len(x['line']) for x in v)} moves, {sum(1 for x in v for m in x['line'] if m[1])} notes)" for k, v in sets.items()))
    count, wrong = collections.defaultdict(collections.Counter), []
    for j, got in zip(jobs, app([{k: j[k] for k in ('text', 'line', 'color')} for j in jobs])):
        c = count[j['source'], j['kind'], j['on']]
        moves = [None] * got['start'] + got['moves']
        lead = 0
        while lead < got['start'] and lead < len(j['want']) and j['line'][lead] == j['want'][lead][0]:
            moves[lead] = {'san': j['line'][lead]}
            lead += 1
        c['lines'] += 1
        ok = [i < len(moves) and moves[i] and moves[i]['san'] == san for i, (san, _) in enumerate(j['want'])]
        run = next((i for i, x in enumerate(ok) if not x), len(ok))
        c['whole'] += run == len(ok) == len(moves)
        c['moves'] += len(ok)
        c['read'] += run
        c['said'] += len(got.get('unsure', []))
        # (A move it got wrong but said to check.)
        c['warned'] += run < len(ok) and any(u['ply'] <= run for u in got.get('unsure', []))
        for i, (_, note) in enumerate(j['want']):
            if note:
                c['notes'] += 1
                c['noted'] += i < run and squash(moves[i].get('note')) == squash(note)
        if run < len(ok) or len(moves) != len(ok):
            wrong.append((j, moves, run))
    print(f"{'':10} {'copy':11} {'on the board':13} {'lines':>6} {'whole':>7} {'moves':>7} {'notes':>7}  to check")
    for (source, kind, on), c in count.items():
        print(f"{source:10} {kind:11} {on:13} {c['lines']:6} {c['whole'] / c['lines']:7.1%} {c['read'] / c['moves']:7.1%} {c['noted'] / max(1, c['notes']):7.1%}  {c['said'] / c['lines']:.1f} a line; {c['warned']} of the {c['lines'] - c['whole']} not whole said so")
    if a.show:
        for j, moves, run in rng.sample(wrong, min(a.n, len(wrong))):
            want = [s for s, _ in j['want']]
            print(f"\n{j['source']} · {j['kind']} · {j['on']}: {j['id'][:80]}\n  right to {run} of {len(want)}, read {len(moves)}: {' '.join(want[max(0, run - 3):run])} [{want[run] if run < len(want) else 'end'}] as [{moves[run]['san'] if run < len(moves) and moves[run] else 'nothing'}]")
            if a.text:
                print('    ' + j['text'].replace('\n', '\n    '))


if __name__ == '__main__':
    main()
