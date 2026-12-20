/**
 * Bringing a pane of a computer's studio to the front: e.g. the builder's Board when something (the Overview's
 * "Add a move", From your games) has just moved the builder to a position, while the Board shares a group of
 * tabs with the pane you clicked in and is hidden behind it. The studio may be about to open (another chapter's
 * builder), so the wish waits a moment for it.
 */
interface Panes {
  getPanel(id: string): { api: { isVisible: boolean; setActive(): void } } | undefined;
}

const open = new Map<string, Panes>();
let wish: { key: string; id: string; until: number } | undefined;

function apply(key: string, panes: Panes) {
  if (!wish || wish.key !== key || Date.now() > wish.until) return;
  const p = panes.getPanel(wish.id);
  if (p && !p.api.isVisible) p.api.setActive();
}

/** Ask the studio `key` to bring pane `id` to the front, now or once it opens (within a few seconds). */
export function revealPane(key: string, id: string) {
  wish = { key, id, until: Date.now() + 4000 };
  const panes = open.get(key);
  if (panes) setTimeout(() => apply(key, panes), 0);
}

/** A studio, once its layout is in place (and `undefined` when it goes). */
export function studioReady(key: string, panes: Panes | undefined) {
  if (!panes) return void open.delete(key);
  open.set(key, panes);
  apply(key, panes);
}
