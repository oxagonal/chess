/** Inputs whose keys aren't text: arrow keys there can still step through moves. */
const NOT_TYPING = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image', 'range']);

/**
 * Whether a key press at `target` is typing (in a text field, a dropdown, or editable text), so the
 * page's shortcuts (← → through the moves) should leave it alone. A checked checkbox keeps focus, but
 * the arrows aren't doing anything there, so it doesn't count.
 */
export function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  if (el.closest('textarea, select, [contenteditable]:not([contenteditable="false"])')) return true;
  const input = el.closest('input');
  return !!input && !NOT_TYPING.has(input.type);
}
