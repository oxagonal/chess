import { useEffect, useState } from 'react';
import { openingAlong } from '../lib/openingNames';
import { setNickname, useNicknames } from '../db/nicknames';
import { useOpeningIndex } from './ChapterTree';

/**
 * The opening the board's line is in, like Lichess shows it above the moves: your own name for it (if
 * you gave one somewhere along the line) and the book's (Lichess's opening names). ✎ names the
 * position on the board yourself: it follows the position however it's reached, and syncs. The move lists and the
 * variation picker show it beside its move. Just saved, it can be taken back (Undo), until you go to another move.
 */
export function OpeningName({ keys, after }: { /** The line's positions, the start first, the board's last. */ keys: readonly string[]; /** The move the board's position comes after ("6.Ndb5"). */ after?: string }) {
  const index = useOpeningIndex();
  const nicknames = useNicknames();
  const [editing, setEditing] = useState(false);
  const here = keys[keys.length - 1];
  const o = openingAlong(keys, index, nicknames);
  const own = nicknames?.get(here) ?? '';
  /** The name just saved here, and the one it took the place of ('': none). */
  const [saved, setSaved] = useState<{ name: string; was: string }>();
  useEffect(() => {
    setSaved(undefined);
    setEditing(false);
  }, [here]);
  const save = (v: string) => {
    const name = v.trim();
    if (name !== own) setSaved({ name, was: own });
    void setNickname(here, name).then(() => setEditing(false));
  };
  if (editing)
    return (
      <form
        className="opening-name row"
        onSubmit={(e) => {
          e.preventDefault();
          save(String(new FormData(e.currentTarget).get('name') ?? ''));
        }}
      >
        <input
          name="name"
          className="opening-name-input"
          defaultValue={own}
          placeholder={after ? `Your name for ${after}` : 'Your name for this position'}
          aria-label={after ? `Your name for the position after ${after}` : 'Your name for the position on the board'}
          autoFocus
          onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
        />
        <button className="small primary" type="submit">
          Save
        </button>
        {own && (
          <button className="small ghost" type="button" onClick={() => save('')}>
            Remove
          </button>
        )}
        <button className="small ghost" type="button" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </form>
    );
  if (keys.length < 2 && !o.mine) return null;
  return (
    <div className="opening-name small">
      {o.mine && (
        <b className="opening-nick" title="Your name for it">
          {o.mine.name}
        </b>
      )}
      {o.book && (
        <span className="muted opening-book" title={o.book.eco ? `${o.book.eco} · Lichess’s name for it` : 'Lichess’s name for it'}>
          {o.book.eco ? `${o.book.eco} ` : ''}
          {o.book.name}
        </span>
      )}
      <button className="linklike muted opening-edit" onClick={() => setEditing(true)} title="Give the position on the board your own name (it shows wherever a line reaches it)">
        ✎{o.mine ? '' : ' Name it'}
      </button>
      {saved && own === saved.name && (
        <span className="opening-saved">
          <span className="good-text">{saved.name ? 'Named' : 'Name removed'}</span>
          {' · '}
          <button className="linklike" onClick={() => void setNickname(here, saved.was).then(() => setSaved(undefined))}>
            Undo
          </button>
        </span>
      )}
    </div>
  );
}
