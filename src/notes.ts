import { newId, type Color, type Note } from "./storage";

/** In-memory list of notes, kept in display order (pinned first). */
export class NoteStore {
  notes: Note[] = [];
  private listeners: Array<(structural: boolean) => void> = [];

  /** structural = order/colors/etc. changed and the list must be redrawn. */
  onChange(fn: (structural: boolean) => void) {
    this.listeners.push(fn);
  }

  private emit(structural = true) {
    for (const fn of this.listeners) fn(structural);
  }

  private sortPinned() {
    // Stable sort: pinned notes first, everything else keeps its order.
    this.notes = [...this.notes.filter((n) => n.pinned), ...this.notes.filter((n) => !n.pinned)];
  }

  get(id: string) {
    return this.notes.find((n) => n.id === id);
  }

  replaceAll(notes: Note[]) {
    this.notes = notes;
    this.sortPinned();
    this.emit();
  }

  add(): Note {
    const note: Note = {
      id: newId(),
      text: "",
      color: "none",
      pinned: false,
      created: new Date().toISOString(),
    };
    // New notes go right after the pinned ones.
    const firstUnpinned = this.notes.findIndex((n) => !n.pinned);
    this.notes.splice(firstUnpinned < 0 ? this.notes.length : firstUnpinned, 0, note);
    this.emit();
    return note;
  }

  setText(id: string, text: string) {
    const n = this.get(id);
    if (!n || n.text === text) return;
    n.text = text;
    this.emit(false);
  }

  setColor(id: string, color: Color) {
    const n = this.get(id);
    if (!n) return;
    n.color = color;
    this.emit();
  }

  setDate(id: string, date: string | undefined) {
    const n = this.get(id);
    if (!n) return;
    n.date = date || undefined;
    this.emit();
  }

  toggleCollapsed(id: string) {
    const n = this.get(id);
    if (!n) return;
    n.collapsed = !n.collapsed || undefined;
    this.emit();
  }

  togglePin(id: string) {
    const i = this.notes.findIndex((n) => n.id === id);
    if (i < 0) return;
    const [n] = this.notes.splice(i, 1);
    n.pinned = !n.pinned;
    // Pinning puts it at the top; unpinning puts it first among the rest.
    const firstUnpinned = this.notes.findIndex((x) => !x.pinned);
    const at = n.pinned ? 0 : firstUnpinned < 0 ? this.notes.length : firstUnpinned;
    this.notes.splice(at, 0, n);
    this.emit();
  }

  /** Removes a note and returns a function that puts it back. */
  remove(id: string): (() => void) | null {
    const i = this.notes.findIndex((n) => n.id === id);
    if (i < 0) return null;
    const [n] = this.notes.splice(i, 1);
    this.emit();
    return () => {
      this.notes.splice(Math.min(i, this.notes.length), 0, n);
      this.sortPinned();
      this.emit();
    };
  }

  /** Applies a new order coming from drag & drop. */
  reorder(ids: string[]) {
    const byId = new Map(this.notes.map((n) => [n.id, n]));
    const moved = ids.map((id) => byId.get(id)).filter((n): n is Note => !!n);
    const rest = this.notes.filter((n) => !ids.includes(n.id));
    this.notes = [...moved, ...rest];
    this.sortPinned();
    this.emit();
  }
}
