import { ALL_SCOPE, colorName, colorsWithChapters, repertoireScopeId } from '../db/scopes';
import { byName } from '../lib/chapters';
import type { Chapter, Collection } from '../lib/types';

/** The first scope worth showing: all of the first color that has chapters. */
export function defaultScope(chapters: readonly Chapter[]): string | undefined {
  return colorsWithChapters(chapters)[0];
}

/**
 * Pick what a page looks at: every chapter (both colors), all of a color's chapters, a repertoire, or
 * one chapter. All chapters is offered once you have chapters of both colors (with one color it's the
 * same as that color's), or when it's already picked.
 */
export function ScopeSelect({
  value,
  onChange,
  chapters,
  collections,
}: {
  value: string;
  onChange: (scopeId: string) => void;
  chapters: readonly Chapter[];
  collections: readonly Collection[];
}) {
  const colors = colorsWithChapters(chapters);
  const all = colors.length > 1 || value === ALL_SCOPE;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="What to look at">
      <optgroup label="Everything">
        {all && <option value={ALL_SCOPE}>All chapters</option>}
        {colors.map((c) => (
          <option key={c} value={c}>
            All {colorName(c)} chapters
          </option>
        ))}
      </optgroup>
      {collections.length > 0 && (
        <optgroup label="Repertoires">
          {[...collections].sort(byName).map((r) => (
            <option key={r.id} value={repertoireScopeId(r.id)}>
              {r.name} ({r.color})
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="Chapters">
        {[...chapters].sort(byName).map((r) => (
          <option key={r.id} value={r.id}>
            {r.name} ({r.color})
          </option>
        ))}
      </optgroup>
    </select>
  );
}
