import { useState } from 'react';
import { openingAlong } from '../lib/openingNames';
import { setNickname, useNicknames } from '../db/nicknames';
import { useOpeningIndex } from './ChapterTree';

/**
 * The opening the board's line is in, like Lichess shows it above the moves: your own name for it (if
 * you gave one somewhere along the line) and the book's (Lichess's opening names). ✎ names the
 * position on the board yourself: it follows the position however it's reached, and syncs.
 */
export function OpeningName({ keys }: { /** The line's positions, the start first, the board's last. */ keys: readonly string[] }) {
  const index = useOpeningIndex();
  const nicknames = useNicknames();
  const [editing, setEditing] = useState(false);
  const here = keys[keys.length - 1];
  const o = openingAlong(keys, index, nicknames);
  const own = nicknames?.get(here) ?? '';
  if (editing)
    return (
      <form
        className="opening-name row"
        onSubmit={(e) => {
          e.preventDefault();
          const v = new FormData(e.currentTarget).get('name');
          void setNickname(here, String(v ?? ''));
          setEditing(false);
        }}
      >
        <input
          name="name"
          className="opening-name-input"
          defaultValue={own}
          placeholder={o.book ? `Your name for it (the book’s: ${o.book.name})` : 'Your name for this position'}
          aria-label="Your name for the position on the board"
          autoFocus
          onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
        />
        <button className="small primary" type="submit">
          Save
        </button>
        {own && (
          <button className="small ghost" type="button" onClick={() => void setNickname(here, '').then(() => setEditing(false))}>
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
        <span className="muted" title={o.book.eco ? `${o.book.eco} · Lichess’s name for it` : 'Lichess’s name for it'}>
          {o.book.eco ? `${o.book.eco} ` : ''}
          {o.book.name}
        </span>
      )}
      <button className="linklike muted opening-edit" onClick={() => setEditing(true)} title="Give the position on the board your own name (it shows wherever the line reaches it)">
        ✎{!o.mine && !o.book ? ' Name this position' : ''}
      </button>
    </div>
  );
}
