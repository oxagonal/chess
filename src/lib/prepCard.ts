/**
 * On a phone, a game's review opens with a card over it: where the game left your prep. The quick review's first
 * step, right under it, says the same with the same buttons, so once you've closed the card it stays closed on
 * this device, for every game (the game's ⋯ brings it back).
 */
const KEY = 'chess-prep:reviewPrepCard';

export function prepCardOff(): boolean {
  try {
    return localStorage.getItem(KEY) === 'off';
  } catch {
    return false;
  }
}

export function keepPrepCard(on: boolean) {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, 'off');
  } catch {
    /* storage unavailable: just not remembered */
  }
}
