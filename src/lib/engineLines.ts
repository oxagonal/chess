/**
 * Stockfish's lines as it says them. It says them one at a time, the best first, all of them again at each depth: in
 * the middle of that a move that has climbed is on its new row and still on its old one. So a set only counts once it's
 * whole; until then the last whole one stands. (The first set grows line by line: there's nothing before it to keep.)
 */
export class LineSet<T> {
  private whole: T[] = [];
  private coming: T[] = [];
  private cut = false;

  /** A line, by its number from 1; nothing for one that's only a bound (its set is passed over). True when that made a whole set. */
  hear(slot: number, line: T | undefined): boolean {
    if (slot === 1) {
      this.coming = [];
      this.cut = false;
    }
    if (this.cut || !line || slot !== this.coming.length + 1) {
      this.cut = true;
      return false;
    }
    this.coming.push(line);
    if (this.coming.length < this.whole.length) return false;
    this.whole = [...this.coming];
    return true;
  }

  /** The last whole set (or what came of the first). */
  get lines(): T[] {
    return this.whole;
  }
}
