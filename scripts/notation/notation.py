#!/usr/bin/env python3
"""
Teaches and checks the app's reading of chess moves written in prose ("...f6 kicks the knight, which can go to h6 or e7").

The reading itself runs in the browser (src/lib/noteMoves.ts and squareOrMove.ts). This script finds out how well it
does, on free books, and learns the weights it uses to tell a square from a pawn's move (src/lib/squareWeights.json).

    pip install chess
    python3 scripts/notation/notation.py fetch            the books, into scripts/notation/corpus/ (not in git; ~200 MB read)
    python3 scripts/notation/notation.py train            learn the weights from them
    python3 scripts/notation/notation.py check            the edge cases, the answer key, and every note of the books
    python3 scripts/notation/notation.py read "e4 e5" "After 2.Nf3 the pawn on e5 hangs"     how the app reads one note

A new edge case goes in edge-cases.json (in made-up words, never a course's), then: check, fix, check.

The books, and what each teaches:
 - Edward Lasker, Chess and Checkers: the Way to Mastership (1918), Project Gutenberg #4913, public domain. Its old
   notation writes a pawn's move "P-g6" and a square "g6", so every one says which it is. Rewritten as today's.
 - Edward Lasker, Chess Strategy (1915), #5614, and Capablanca, Chess Fundamentals (1921), #33870, both public domain.
   Older notation still ("P-K4" the move, "K4" the square), which also says which it is.
 - Wikibooks, Chess Opening Theory, by its authors, CC BY-SA 4.0. Today's wording, and each page's title is its
   position, so python-chess can say which moves are possible.
 - Wikibooks' other chess books (strategy, tactics, endgames, variants), by their authors, CC BY-SA 4.0.
 - lessons.json: the squares and moves of the Wikibooks it was least sure about, told apart by hand. These teach the most.
"""
import argparse, bz2, collections, html, json, math, random, re, subprocess, sys, urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

import chess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
CORPUS = HERE / 'corpus'
WEIGHTS = ROOT / 'src/lib/squareWeights.json'
AGENT = {'User-Agent': 'notation-corpus/1.0 (python; study of chess notation in prose)'}
GUTENBERG = {'lasker': 4913, 'strategy': 5614, 'capablanca': 33870}
WIKIBOOKS = 'https://dumps.wikimedia.org/enwikibooks/latest/enwikibooks-latest-pages-articles.xml.bz2'

PIECE = r'[KQRBN][a-h]?[1-8]?x?[a-h][1-8]'
SAN = rf'(?:O-O-O|O-O|0-0-0|0-0|{PIECE}|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?)[+#]?'
# A square or pawn move on its own ("e4"), and a move or its number just before it (then it's the next move of a run).
BARE = re.compile(r'(?<![\w.…\-–—/=])[a-h][1-8](?![\w\-–—/=+#]|[!?])')
IN_RUN = re.compile(rf'(?:\d{{1,3}}(?:\.+|…)\s*|(?<!\w){SAN}[!?]*\s+)$')
NUMBERED_PAWN = re.compile(r'\d{1,3}(?:\.{3}|…|\.)\s?([a-h][1-8])[!?]*(?![\w=+#–-])')


# ---------------------------------------------------------------- the books

def fetch(_):
    CORPUS.mkdir(exist_ok=True)
    for name, n in GUTENBERG.items():
        with urllib.request.urlopen(urllib.request.Request(f'https://www.gutenberg.org/cache/epub/{n}/pg{n}.txt', headers=AGENT), timeout=60) as r:
            (CORPUS / f'{name}.txt').write_bytes(r.read())
    print('Gutenberg: done. Wikibooks: reading the whole dump (a few minutes), keeping its chess books…')
    n = collections.Counter()
    with urllib.request.urlopen(urllib.request.Request(WIKIBOOKS, headers=AGENT), timeout=60) as r, \
            open(CORPUS / 'wikibooks.jsonl', 'w') as openings, open(CORPUS / 'wikibooks-other.jsonl', 'w') as other:
        for _ev, el in ET.iterparse(bz2.open(r, 'rb'), events=('end',)):
            if not el.tag.endswith('}page'):
                continue
            ns = el.tag[:-4]
            title = el.findtext(f'{ns}title') or ''
            if title.startswith('Chess'):
                out = openings if title.startswith('Chess Opening Theory/') else other
                text = el.findtext(f'{ns}revision/{ns}text') or ''
                if not text.lstrip().lower().startswith('#redirect'):
                    out.write(json.dumps({'title': title, 'text': text}) + '\n')
                    n[out is openings] += 1
            el.clear()
    print(f'Wikibooks: {n[True]} pages of openings, {n[False]} others.')


def lasker():
    """The book's prose as today's notation: (text, [(offset, is a square)]) a paragraph, pawn moves and squares marked."""
    raw = (CORPUS / 'lasker.txt').read_text(encoding='utf-8-sig')
    raw = raw[raw.index('PART I: THE GAME OF CHESS', raw.index('PART II')):]
    raw = raw[:raw.index('\nPART II')]
    for block in re.split(r'\n\s*\n', raw):
        # (Diagrams, and games set in two columns.)
        if '|' in block or '+--' in block or len(re.findall(r'\S {3,}\S', block)) > 1:
            continue
        t = re.sub(r'-\s*\n\s*', '-', block)
        t = re.sub(r'\s+', ' ', t).strip()
        t = t.replace('Kt', 'N').replace('(I)', '(1)')
        t = re.sub(r'\bP-([a-h][1-8])', '\x01\\1', t)
        t = re.sub(r'\bP[a-h]?[1-8]?x([a-h][1-8])', lambda m: ('b' if m[1][0] == 'a' else chr(ord(m[1][0]) - 1)) + 'x' + m[1], t)
        t = re.sub(r'\b([KQRBN])[a-h]?[1-8]?-([a-h][1-8])', r'\1\2', t)
        t = re.sub(r'\((\d{1,2})\)\s*\.{2,},?\s*', r'\1... ', t)
        t = re.sub(r'\((\d{1,2})\)\s*', r'\1. ', t)
        # "1. e4, e5; 2. Nf3, Nc6;" as it's written today: no commas inside a run.
        move = rf'\x01?{SAN}[!?]*'
        t = re.sub(rf'({move})[,;](?= (?:\d+\.+ )?{move})', r'\1', t)
        yield mark(t)


FILE = r'(?:(?:Q|K) ?(?:Kt|R|B)|Kt|R|B|Q|K)'
OLD_SQUARE = rf'{FILE} ?[1-8]'
OLD_CHECK = r'(?: ?(?:dis\. ?)?ch\b\.?| ?mate\b)?'
OLD_WORDS = {'Kt': 'knight', 'Kts': 'knights', 'P': 'pawn', 'Ps': 'pawns', 'B': 'bishop', 'Bs': 'bishops', 'R': 'rook', 'Rs': 'rooks', 'Q': 'queen', 'K': 'king'}


def descriptive(name):
    """
    A book in the old descriptive notation ("P-K4", "Kt-KB3", "the square K4") as lasker() gives its own: the words as
    they are, today's notation in place of the old. Which square it was isn't kept (any one does: only the words
    around it teach anything).
    """
    raw = (CORPUS / f'{name}.txt').read_text(encoding='utf-8-sig')
    raw = raw[raw.index('*** START'):raw.index('*** END')]
    letter = lambda piece: {'t': 'N'}.get(piece[-1], piece[-1])
    for block in re.split(r'\n\s*\n', raw):
        if '|' in block or '+--' in block or len(re.findall(r'\S {3,}\S', block)) > 1 or re.search(r'\.{5,}', block):
            continue
        t = re.sub(r'\s+', ' ', re.sub(r'\s*\{\d+\}\s*', ' ', block)).strip()
        if len(re.findall(r'\b[a-z]{3,}\b', t)) < 5:
            continue
        t = re.sub(r'[_*]', '', t).replace('QKt', 'Q Kt').replace('KKt', 'K Kt')
        n = 0

        def square():
            nonlocal n
            n += 1
            return 'abcdefgh'[n * 5 % 8] + '34567'[n * 3 % 5]

        taken = rf'(?:{FILE} ?P|P|{FILE})'
        t = re.sub(rf'(?<![\w-])(?:{FILE} ?)?P ?[-–—] ?{OLD_SQUARE}{OLD_CHECK}', lambda m: '\x01' + square(), t)
        t = re.sub(rf'(?<![\w-])(?:{FILE} ?)?P ?(?:x|X|takes) ?{taken}(?: ?[-(]? ?{OLD_SQUARE}\)?)?{OLD_CHECK}(?![\w-])', 'exd5', t)
        t = re.sub(rf'(?<![\w-])({FILE})(?: ?[1-8])? ?(?:x|X) ?{taken}(?: ?[1-8])?{OLD_CHECK}(?![\w-])', lambda m: letter(m[1]) + 'x' + square(), t)
        t = re.sub(rf'(?<![\w-])({FILE})(?: ?[1-8])? ?[-–—] ?{OLD_SQUARE}{OLD_CHECK}(?![\w-])', lambda m: letter(m[1]) + square(), t)
        t = re.sub(r'\bCastles(?: ?(?:K|Q) ?R)?\b(?= *[,;.)]|\s\d)', 'O-O', t)
        t = re.sub(rf'(?<![\w-]){OLD_SQUARE}(?![\w-])', lambda m: square(), t)
        for old, word in OLD_WORDS.items():
            t = re.sub(rf"(?:(?<=the )|(?<=his )|(?<=a )|(?<=two )|(?<=of )|(?<=and )|(?<=with )|(?<=King's )|(?<=Queen's )|(?<=Q )|(?<=K )){old}(?![\w.])", word, t)
        move = r'\x01?(?:O-O|[KQRBN]?x?[a-h][1-8]|exd5)'
        t = re.sub(rf'\b(\d{{1,2}})\.? ?(?:\.\.\.? ?)(?={move})', r'\1... ', t)
        t = re.sub(rf'\b(\d{{1,2}})\.? +(?={move})', r'\1. ', t)
        t = re.sub(rf'({move}[!?]*)[,;](?= (?:\d+\.+ )?{move})', r'\1', t)
        yield mark(t)


def mark(t):
    """Text with \\x01 before each known pawn move: without the marks, and every lone square or pawn move with its label."""
    known = set()
    out = []
    n = 0
    for part in re.split('(\x01)', t):
        if part == '\x01':
            known.add(n)
        else:
            out.append(part)
            n += len(part)
    text = ''.join(out)
    return text, [(m.start(), m.start() not in known) for m in BARE.finditer(text) if not IN_RUN.search(text[:m.start()])]


def clean(t):
    """Wikitext as plain text, its templates, tables and references left out."""
    t = re.sub(r'<!--.*?-->', '', t, flags=re.S)
    t = re.sub(r'<ref[^>/]*/>', '', t)
    t = re.sub(r'<ref.*?</ref>', '', t, flags=re.S)
    t = re.sub(r'<table.*?</table>', '\n', t, flags=re.S | re.I)
    t = re.sub(r'\{\|.*?\n\|\}', '\n', t, flags=re.S)
    for _ in range(6):
        t = re.sub(r'\{\{[^{}]*\}\}', '', t)
    t = re.sub(r'\[\[(?:File|Image|Category):[^\]]*\]\]', '', t)
    t = re.sub(r'\[\[/([^|\]]*?)/?\]\]', r'\1', t)
    t = re.sub(r'\[\[[^\]|]*\|([^\]]*)\]\]', r'\1', t)
    t = re.sub(r'\[\[([^\]]*)\]\]', r'\1', t)
    t = re.sub(r'\[https?:\S+ ([^\]]*)\]', r'\1', t)
    t = t.replace("'''", '').replace("''", '')
    return html.unescape(re.sub(r'<[^>]+>', '', t)).replace('\u00a0', ' ')


def title_moves(title):
    """The moves in a page's title ("…/1. d4/1...d5/2. Bf4"), or None if they aren't legal."""
    board, sans = chess.Board(), []
    for part in title.split('/')[1:]:
        for word in re.sub(r'\d+\.+', '', part).split():
            try:
                move = board.parse_san(re.sub(r'[!?]+$', '', word))
            except ValueError:
                return None
            sans.append(board.san(move))
            board.push(move)
    return sans


def wikibooks():
    """Every section's prose with a square or a move in it, as a note on the page's last move."""
    for row in open(CORPUS / 'wikibooks.jsonl'):
        page = json.loads(row)
        moves = title_moves(page['title'])
        if moves is None:
            continue
        for i, section in enumerate(re.split(r'\n=+[^\n]*=+[ \t]*(?=\n)', '\n' + clean(page['text']))):
            lines = (re.sub(r'^[*#:;\s]+', '', p).strip() for p in section.split('\n'))
            prose = [p for p in lines if len(p) >= 40 and not p.startswith(('=', '|', '!', '{')) and len(re.findall(r'[a-z]{3,}', p)) >= 5]
            text = '\n'.join(prose)
            if re.search(r'[a-h][1-8]', text):
                yield {'id': f"{page['title'].split('/', 1)[1]}#{i}", 'moves': moves, 'text': text}


def other_wikibooks():
    """The paragraphs of the other chess books with a square or a move in them (their positions aren't known)."""
    for row in open(CORPUS / 'wikibooks-other.jsonl'):
        for p in clean(json.loads(row)['text']).split('\n'):
            p = re.sub(r'^[*#:;\s]+', '', p).strip()
            if len(p) >= 40 and not p.startswith(('=', '|', '!', '{')) and len(re.findall(r'[a-z]{3,}', p)) >= 5:
                yield p


# ---------------------------------------------------------------- the app's reader

def app(rows, *args):
    """scripts/notation/parse.ts on rows of JSON: the app's own code."""
    r = subprocess.run([str(ROOT / 'node_modules/.bin/tsx'), str(HERE / 'parse.ts'), *args], input='\n'.join(json.dumps(x) for x in rows) + '\n', capture_output=True, text=True, cwd=ROOT)
    if r.returncode:
        sys.exit(r.stderr)
    return [json.loads(x) for x in r.stdout.splitlines() if x]


# ---------------------------------------------------------------- learning the weights

def pawn_reaches(moves, square):
    """Could a pawn move to it (without taking) soon: now, with either side to move, or before the page's last move?"""
    board = chess.Board()
    boards = [board.copy()]
    for san in moves:
        board.push_san(san)
        boards.append(board.copy())
    sq = chess.parse_square(square)
    for b in boards[-2:]:
        for turn in (chess.WHITE, chess.BLACK):
            back = -8 if turn == chess.WHITE else 8
            behind = [s for s in (sq + back, sq + 2 * back, sq + 3 * back) if 0 <= s < 64]
            # (A pawn anywhere up to three squares behind: a note's own moves may bring it closer.)
            if any(b.piece_at(s) == chess.Piece(chess.PAWN, turn) for s in behind) and b.piece_at(sq) is None:
                return True
    return False


def numbers_off(t):
    """A note with its numbered pawn moves ("5. d4") written as lone ones, each known to be a move; and mark()'s answer."""
    marked, last = [], 0
    for m in NUMBERED_PAWN.finditer(t):
        if IN_RUN.search(t[:m.start()]) or (m.start() and t[m.start() - 1].isalnum()):
            continue
        marked += [t[last:m.start()], '\x01', m[1]]
        last = m.end()
    return mark(''.join(marked) + t[last:])


def training():
    """(text, offset, is a square) for each lone square or pawn move whose answer the books give away, and the rest of them."""
    out, unsure = [], []
    count = {}

    def add(name, examples):
        count[name] = len(examples)
        out.extend(examples)

    add('Lasker', [(text, at, sq) for text, found in lasker() for at, sq in found])
    for name in ('strategy', 'capablanca'):
        add(name, [(text, at, sq) for text, found in descriptive(name) for at, sq in found])
    # (The answer key's own paragraphs stay out.)
    held = [(x['page'], x['text']) for x in labels()]
    pages = {p for p, _ in held}
    sure = []
    for note in wikibooks():
        page = note['id'].split('#')[0]
        if page in pages and any(p == page and t[:60] in note['text'] for p, t in held):
            continue
        text, found = numbers_off(note['text'])
        for at, sq in found:
            # A lone one is a square for sure when no pawn could go there.
            (sure if not sq or not pawn_reaches(note['moves'], text[at:at + 2]) else unsure).append((text, at, sq))
    add('openings', sure)
    sure = []
    for p in other_wikibooks():
        text, found = numbers_off(p)
        for at, sq in found:
            (unsure if sq else sure).append((text, at, sq))
    add('other Wikibooks', sure)
    lessons = json.loads((HERE / 'lessons.json').read_text())['lessons']
    add('by hand', [(x['text'], x['at'], x['is'] == 'square') for x in lessons])
    # (They're today's wording, and the hard ones: each as good as several of the books'.)
    out += [(x['text'], x['at'], x['is'] == 'square') for x in lessons] * 5
    print(', '.join(f'{n} {name}' for name, n in count.items()) + f'; {len(unsure)} more without an answer')
    return out, unsure


def edge_cases():
    return json.loads((HERE / 'edge-cases.json').read_text())['cases']


def shown(segs):
    """A note as the edge cases write it: each link in [ ], a plan for later with ~."""
    return ''.join(f"[{t}{'~' if m['later'] else ''}]" if m else t for t, m in segs)


def taught():
    """The squares and pawn moves of the edge cases, each as good as many of the books' examples."""
    out = []
    for case in edge_cases():
        text, found = mark(re.sub(r'\[((?:\d{1,3}\.+|\.{3})?[^\]]*?)~?\]', lambda m: ('\x01' if re.fullmatch(r'[a-h][1-8]', m[1]) else '') + m[1], case['reads']))
        out += [(text, at, sq) for at, sq in found] * 12
    return out


def labels():
    return json.loads((HERE / 'labels.json').read_text())['labels']


def clue_rows(examples):
    return [x['clues'] for x in app([{'text': t, 'at': at} for t, at, *_ in examples], '--clues')]


def fit(rows, ys, l2=2e-4, rounds=40, rate=0.3):
    """Logistic regression, one example at a time (AdaGrad), on clues that turn up often enough."""
    count = collections.Counter(c for r in rows for c in r)
    keep = {c for c, k in count.items() if k >= 6}
    w, g = collections.defaultdict(float), collections.defaultdict(lambda: 1e-6)
    order = list(range(len(rows)))
    rng = random.Random(1)
    data = [[c for c in r if c in keep] for r in rows]
    pos = sum(ys)
    weight = (len(ys) / (2 * (len(ys) - pos)), len(ys) / (2 * pos))
    for _ in range(rounds):
        rng.shuffle(order)
        for i in order:
            s = sum(w[c] for c in data[i])
            e = (1 / (1 + math.exp(-max(-30, min(30, s)))) - ys[i]) * weight[ys[i]]
            for c in data[i]:
                d = e + l2 * w[c] * len(ys) / count[c]
                g[c] += d * d
                w[c] -= rate * d / math.sqrt(g[c])
    return w


def train(_):
    examples, unsure = training()
    examples += taught()
    rows = clue_rows(examples + unsure)
    rows, more = rows[:len(examples)], rows[len(examples):]
    ys = [int(x[2]) for x in examples]
    w = fit(rows, ys)
    # Then the rest, where it's already sure: the words around those are clues it hasn't met.
    for _ in range(2):
        sure = [(r, int(s > 0)) for r in more for s in [sum(w[c] for c in r if c in w)] if abs(s) > 2]
        w = fit(rows + [r for r, _ in sure], ys + [y for _, y in sure])
    small = {c: round(v, 1) for c, v in w.items() if abs(v) >= 0.3}
    key = labels()
    key_rows = clue_rows([(x['text'], x['at']) for x in key])
    truth = [x['is'] == 'square' for x in key]
    # The books' mix of squares and moves isn't a note's: where to draw the line comes from half the answer key,
    # and the other half says how well it does.
    score = [sum(small.get(c, 0) for c in r) for r in key_rows]
    half = range(0, len(key), 2)
    # (A missed move counts as much as a square taken for one, though squares are three times as many.)
    each = collections.Counter(truth[i] for i in half)
    shift = max((x / 10 for x in range(-30, 31)), key=lambda s: (round(sum(((score[i] + s > 0) == truth[i]) / each[truth[i]] for i in half), 6), -abs(s)))
    small['*'] = round(small.get('*', 0) + shift, 1)
    WEIGHTS.write_text(json.dumps(dict(sorted(small.items(), key=lambda kv: -abs(kv[1]))), ensure_ascii=False, separators=(',', ':'))+ '\n')
    print(f'{len(small)} weights, {WEIGHTS.stat().st_size // 1024} KB; line moved by {shift}')
    print('strongest for a square:', ', '.join(c for c, v in sorted(small.items(), key=lambda kv: -kv[1])[:14]))
    print('strongest for a move:  ', ', '.join(c for c, v in sorted(small.items(), key=lambda kv: kv[1])[:14]))
    for name, idx in (('the half that set the line', half), ('the half kept aside', range(1, len(key), 2))):
        ok = collections.Counter((truth[i], (score[i] + shift > 0) == truth[i]) for i in idx)
        print(f'  {name}: {ok[True, True]} of {ok[True, True] + ok[True, False]} squares, {ok[False, True]} of {ok[False, True] + ok[False, False]} moves')
    for i in range(len(key)):
        if (score[i] + shift > 0) != truth[i]:
            t, at = key[i]['text'], key[i]['at']
            print(f"    {'kept aside' if i % 2 else 'set line  '} {key[i]['is']:6} {score[i] + shift:+.1f}  {t[max(0, at - 50):at]}[{t[at:at + 2]}]{t[at + 2:at + 30]}")


# ---------------------------------------------------------------- how well it reads

TOKEN = re.compile(rf'(?<![\w-])(?:(\d{{1,3}})(\.{{3}}|…|\.)\s?)?(\.{{3}}|…)?({SAN})(?![\w-]|[1-8])')


def check(a):
    bad = 0
    cases = edge_cases()
    for case, got in zip(cases, app([{'id': i, 'moves': c['moves'].split(), 'text': c['note']} for i, c in enumerate(cases)])):
        if shown(got['segs']) != case['reads']:
            bad += 1
            print(f"✗ {case['about']}\n    should read {case['reads']}\n    reads       {shown(got['segs'])}")
    print(f'Edge cases: {len(cases) - bad} of {len(cases)} right')

    key = labels()
    right = collections.Counter()
    for x, got in zip(key, app([{'id': i, 'moves': title_moves('/' + x['page']), 'text': x['text']} for i, x in enumerate(key)])):
        n, linked = 0, False
        for t, m in got['segs']:
            linked |= bool(m) and n <= x['at'] < n + len(t)
            n += len(t)
        right[x['is'], linked] += 1
    print(f"Answer key: {right['square', False]} of {right['square', False] + right['square', True]} squares left as words, "
          f"{right['move', True]} of {right['move', True] + right['move', False]} pawn moves linked (the rest can't be played from there, or were missed)")

    notes = list(wikibooks())
    count, shows = collections.Counter(), collections.defaultdict(list)
    for note, got in zip(notes, app(notes)):
        text, links, n = '', {}, 0
        for t, m in got['segs']:
            if m:
                links[n + re.search(SAN + r'[!?]*$', t).start()] = m
            text += t
            n += len(t)
        for m in TOKEN.finditer(text):
            num, dots, dotted, san = m.groups()
            link = links.get(m.start(4))
            lone = re.fullmatch('[a-h][1-8]', san) and not num and not dotted
            kind = 'numbered' if num else 'lone square or pawn move' if lone and not IN_RUN.search(text[:m.start()]) else 'other move'
            count[kind] += 1
            count[kind, 'linked'] += bool(link)
            around = f"{text[max(0, m.start() - 70):m.start()]}[{m[0]}]{text[m.end():m.end() + 40]}".replace('\n', ' ⏎ ')
            if link and num and link['ply'] != 2 * int(num) - 2 + (bool(dotted) or dots != '.'):
                count['wrong'] += 1
                shows['wrong'].append((note['id'], around))
            if not link and num:
                shows['missed'].append((note['id'], around))
            if lone and kind != 'other move':
                shows['linked' if link else 'square'].append((note['id'], around))
    print(f'Books: {len(notes)} notes')
    for kind in ('numbered', 'other move', 'lone square or pawn move'):
        print(f"  {kind:25} {count[kind]:6}, linked {count[kind, 'linked']:6} ({count[kind, 'linked'] / count[kind]:.0%})")
    print(f"  numbered moves linked to another move number: {count['wrong']}")
    for what in a.show:
        rng = random.Random(a.seed)
        print(f'  {what}:')
        for page, around in rng.sample(shows[what], min(a.n, len(shows[what]))):
            print(f'    {page[-48:]:48} {around}')
    if bad:
        sys.exit(1)


def read(a):
    print(shown(app([{'id': 0, 'moves': a.moves.split(), 'text': a.note}])[0]['segs']))


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest='cmd', required=True)
    sub.add_parser('fetch').set_defaults(run=fetch)
    sub.add_parser('train').set_defaults(run=train)
    c = sub.add_parser('check')
    c.add_argument('--show', choices=['wrong', 'missed', 'linked', 'square'], nargs='+', default=[], help='print some of them')
    c.add_argument('-n', type=int, default=25)
    c.add_argument('--seed', type=int, default=1)
    c.set_defaults(run=check)
    r = sub.add_parser('read')
    r.add_argument('moves', help="the moves up to the note's own (\"e4 e5 Nf3\")")
    r.add_argument('note')
    r.set_defaults(run=read)
    a = p.parse_args()
    a.run(a)


if __name__ == '__main__':
    main()
