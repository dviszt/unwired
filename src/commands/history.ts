// Undo history over immutable project snapshots. Continuous gestures (slider drags) share a coalesce key and
// collapse into a single step.
export interface HistoryEntry<T> { state: T; label: string; key?: string; at: number; }

export class History<T> {
  private past: HistoryEntry<T>[] = [];
  private future: HistoryEntry<T>[] = [];
  constructor(public present: T, private limit = 200) {}

  push(next: T, label: string, key?: string, now = Date.now()): void {
    const top = this.past[this.past.length - 1];
    const coalesce = key !== undefined && top !== undefined && top.key === key && now - top.at < 1500;
    if (!coalesce) {
      this.past.push({ state: this.present, label, key, at: now });
      if (this.past.length > this.limit) this.past.shift();
    } else {
      top.at = now;
    }
    this.present = next;
    this.future = [];
  }

  /** Ends the current gesture so the next change with the same key starts a new step. */
  seal(): void { const top = this.past[this.past.length - 1]; if (top) top.key = undefined; }

  undo(): boolean {
    const prev = this.past.pop();
    if (!prev) return false;
    this.future.push({ state: this.present, label: prev.label, at: Date.now() });
    this.present = prev.state;
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.past.push({ state: this.present, label: next.label, at: Date.now() });
    this.present = next.state;
    return true;
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  get labels() { return this.past.map((e) => e.label); }
}
