import { isGroup, newId, type Color, type Note } from "./storage";

/** Notes stay in the trash this long, then they're gone for good. */
export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The items of `list` inside group `groupId`, at any depth (parents before their contents). */
function descendants(list: Note[], groupId: string): Note[] {
  const out: Note[] = [];
  const seen = new Set([groupId]);
  const walk = (id: string) => {
    for (const x of list) {
      if (x.group !== id || seen.has(x.id)) continue;
      seen.add(x.id);
      out.push(x);
      if (isGroup(x)) walk(x.id);
    }
  };
  walk(groupId);
  return out;
}

/** When a note in the trash will be removed for good (ms timestamp). */
export function expiresAt(n: Note) {
  return Date.parse(n.deleted!) + TRASH_DAYS * DAY_MS;
}

/** "3 notas y 1 grupo" · "1 nota" · "" (nothing): what a group holds, for notices. */
export function describeCount(items: Note[]) {
  const groups = items.filter(isGroup).length;
  const notes = items.length - groups;
  return [
    notes ? (notes === 1 ? "1 nota" : `${notes} notas`) : "",
    groups ? (groups === 1 ? "1 grupo" : `${groups} grupos`) : "",
  ]
    .filter(Boolean)
    .join(" y ");
}

/** Where a note or group goes after a drag: its new group (or none). */
export interface Placement {
  id: string;
  group?: string;
}

/**
 * In-memory list of notes and groups, in one flat array.
 *
 * - A group is an item with kind "group"; a note or group in it has `group` = its id.
 *   Groups can go inside groups, as deep as you like.
 * - The order of the loose items among themselves is the order of the list;
 *   the order of a group's items among themselves is too.
 * - Pinned items come first: among the loose ones, and inside each group.
 */
export class NoteStore {
  notes: Note[] = [];
  /** Deleted notes and groups, newest deletion first. */
  trash: Note[] = [];
  private listeners: Array<(structural: boolean) => void> = [];

  /** structural = order/colors/etc. changed and the list must be redrawn. */
  onChange(fn: (structural: boolean) => void) {
    this.listeners.push(fn);
  }

  private emit(structural = true) {
    for (const fn of this.listeners) fn(structural);
  }

  private sortPinned() {
    // Stable sort: pinned first, everything else keeps its order. In one flat
    // list this puts pinned items first both among the loose ones and inside
    // each group, since membership doesn't depend on position.
    this.notes = [...this.notes.filter((n) => n.pinned), ...this.notes.filter((n) => !n.pinned)];
  }

  get(id: string) {
    return this.notes.find((n) => n.id === id);
  }

  /** The loose notes and the groups, in display order. */
  topLevel(): Note[] {
    return this.notes.filter((n) => !n.group);
  }

  /** What's right inside a group (notes and groups), in display order. */
  childrenOf(groupId: string): Note[] {
    return this.notes.filter((n) => n.group === groupId);
  }

  /** Everything inside a group, at any depth. */
  descendantsOf(groupId: string): Note[] {
    return descendants(this.notes, groupId);
  }

  private sortTrash() {
    this.trash.sort((a, b) => Date.parse(b.deleted!) - Date.parse(a.deleted!));
  }

  /** Everything that goes into the file: the notes, then the trash. */
  all(): Note[] {
    return [...this.notes, ...this.trash];
  }

  replaceAll(notes: Note[]) {
    this.notes = notes.filter((n) => !n.deleted);
    this.trash = notes.filter((n) => n.deleted);
    // An item whose group is gone (e.g. a hand-edited file) is just loose.
    const groups = new Map(this.notes.filter(isGroup).map((g) => [g.id, g]));
    for (const n of this.notes) if (n.group && !groups.has(n.group)) n.group = undefined;
    // Groups inside each other in a loop would never show: break the loop.
    for (const n of this.notes) {
      const seen = new Set([n.id]);
      for (let up = n.group ? groups.get(n.group) : undefined; up; up = up.group ? groups.get(up.group) : undefined) {
        if (seen.has(up.id)) {
          n.group = undefined;
          break;
        }
        seen.add(up.id);
      }
    }
    this.sortPinned();
    this.sortTrash();
    this.emit();
  }

  /** A new empty note: loose, or inside a group. Goes right after the pinned ones. */
  add(groupId?: string): Note {
    const note = this.blank();
    if (groupId && this.get(groupId)) {
      note.group = groupId;
      const group = this.get(groupId)!;
      group.collapsed = undefined; // show the new note
    }
    this.insertAfterPinned(note);
    this.emit();
    return note;
  }

  /** A new empty group: loose, or inside a group. Goes right after the pinned ones. */
  addGroup(parentId?: string): Note {
    const group = this.blank();
    group.kind = "group";
    const parent = parentId ? this.get(parentId) : undefined;
    if (parent && isGroup(parent)) {
      group.group = parent.id;
      parent.collapsed = undefined; // show the new group
    }
    this.insertAfterPinned(group);
    this.emit();
    return group;
  }

  private blank(): Note {
    return { id: newId(), text: "", color: "none", pinned: false, created: new Date().toISOString() };
  }

  /** Puts an unpinned item first among its siblings (loose items, or a group's notes). */
  private insertAfterPinned(n: Note) {
    const firstUnpinned = this.notes.findIndex((x) => !x.pinned && x.group === n.group);
    this.notes.splice(firstUnpinned < 0 ? this.notes.length : firstUnpinned, 0, n);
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
    // Pinning puts it at the top of its siblings; unpinning, first among the rest.
    if (n.pinned) this.notes.unshift(n);
    else this.insertAfterPinned(n);
    this.emit();
  }

  /** Whether removing this item keeps it in the trash (vs. dropping it for good). */
  private worthKeeping(n: Note) {
    return n.text.trim() !== "" || (isGroup(n) && this.childrenOf(n.id).length > 0);
  }

  /**
   * Moves a note to the trash and returns a function that puts it back where
   * it was. A group goes together with everything inside it. Something empty
   * isn't worth keeping: it's dropped for good.
   */
  remove(id: string): (() => void) | null {
    const n = this.get(id);
    if (!n) return null;
    const kept = this.worthKeeping(n);
    // The item plus, for a group, everything in it — with their places to put them back.
    const inside = new Set(isGroup(n) ? this.descendantsOf(n.id) : []);
    const moved = this.notes
      .map((x, i) => ({ x, i }))
      .filter(({ x }) => x === n || inside.has(x));
    this.notes = this.notes.filter((x) => !moved.some((m) => m.x === x));
    if (kept) {
      const when = new Date().toISOString();
      for (const { x } of moved) {
        x.deleted = when;
        // Ties what's inside a group to it in the trash.
        if (x !== n) x.withGroup = true;
      }
      this.trash.unshift(...moved.map((m) => m.x));
    }
    this.emit();
    return () => {
      if (kept) {
        if (!this.trash.includes(n)) return; // already removed for good
        this.trash = this.trash.filter((x) => !moved.some((m) => m.x === x));
        for (const { x } of moved) x.deleted = x.withGroup = undefined;
      }
      // A note's group may have gone in the meantime: then it comes back loose.
      if (n.group && !this.get(n.group)) n.group = undefined;
      for (const { x, i } of moved) this.notes.splice(Math.min(i, this.notes.length), 0, x);
      this.sortPinned();
      this.emit();
    };
  }

  /** Drops a note for good, without going through the trash (empty notes). */
  discard(id: string) {
    const n = this.get(id);
    if (!n) return;
    const inside = new Set(isGroup(n) ? this.descendantsOf(n.id) : []);
    this.notes = this.notes.filter((x) => x !== n && !inside.has(x));
    this.emit();
  }

  // ---- Trash ---------------------------------------------------------------

  /** What went to the trash right inside this group (together with it). */
  trashedChildren(group: Note): Note[] {
    return this.trash.filter((x) => x.withGroup && x.group === group.id);
  }

  /** Everything that went to the trash inside this group, at any depth. */
  trashedDescendants(group: Note): Note[] {
    return descendants(this.trash.filter((x) => x.withGroup), group.id);
  }

  /** What the trash shows: loose notes and groups (what's inside a group goes with it). */
  trashEntries(): Note[] {
    return this.trash.filter((n) => !n.withGroup || !this.trash.some((g) => g.id === n.group));
  }

  /** Everything this trash entry stands for: the item plus, for a group, all it holds. */
  private bundle(entry: Note): Note[] {
    return isGroup(entry) ? [entry, ...this.trashedDescendants(entry)] : [entry];
  }

  /** Brings an item back from the trash, to the top of its siblings. A group brings all it holds. */
  restore(id: string) {
    const entry = this.trash.find((n) => n.id === id);
    if (!entry) return;
    const items = this.bundle(entry);
    this.trash = this.trash.filter((x) => !items.includes(x));
    for (const x of items) x.deleted = x.withGroup = undefined;
    // An item whose group isn't there any more comes back loose.
    if (entry.group && !this.get(entry.group)) entry.group = undefined;
    const [first, ...children] = items;
    if (first.pinned) this.notes.unshift(first);
    else this.insertAfterPinned(first);
    this.notes.push(...children);
    this.sortPinned();
    this.emit();
  }

  /** Removes one trash entry for good (a group, with all it holds). */
  purge(id: string) {
    const entry = this.trash.find((n) => n.id === id);
    if (!entry) return;
    const items = this.bundle(entry);
    this.trash = this.trash.filter((x) => !items.includes(x));
    this.emit();
  }

  emptyTrash() {
    if (this.trash.length === 0) return;
    this.trash = [];
    this.emit();
  }

  /** Removes for good the notes that have been in the trash for over 30 days. */
  purgeExpired(now = Date.now()) {
    const before = this.trash.length;
    this.trash = this.trash.filter((n) => expiresAt(n) > now);
    if (this.trash.length !== before) this.emit();
  }

  /**
   * Applies the order and grouping coming from drag & drop: every item in
   * display order, each with the group it ended up in.
   */
  arrange(placements: Placement[]) {
    const byId = new Map(this.notes.map((n) => [n.id, n]));
    const moved: Note[] = [];
    for (const p of placements) {
      const n = byId.get(p.id);
      if (!n) continue;
      const into = p.group ? byId.get(p.group) : undefined;
      n.group = into && isGroup(into) && into !== n ? into.id : undefined;
      moved.push(n);
    }
    const rest = this.notes.filter((n) => !moved.includes(n));
    this.notes = [...moved, ...rest];
    this.sortPinned();
    this.emit();
  }
}
