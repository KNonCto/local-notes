import { describe, expect, it } from "vitest";
import { describeCount, NoteStore, TRASH_DAYS } from "./notes";
import { parseNotes, serializeNotes, type Note } from "./storage";

const note = (over: Partial<Note>): Note => ({
  id: "a1",
  text: "hola",
  color: "none",
  pinned: false,
  created: "2026-10-20T10:00:00.000Z",
  ...over,
});

const DAY = 24 * 60 * 60 * 1000;

describe("trash", () => {
  it("keeps the deletion time in notes.md", () => {
    const n = note({ deleted: "2026-10-31T18:40:00.000Z" });
    expect(parseNotes(serializeNotes([n]))[0].deleted).toBe(n.deleted);
  });

  it("moves deleted notes to the trash, newest first, and undo brings them back", () => {
    const store = new NoteStore();
    store.replaceAll([note({ id: "a" }), note({ id: "b" }), note({ id: "c" })]);
    store.remove("a");
    const undoB = store.remove("b")!;
    expect(store.notes.map((n) => n.id)).toEqual(["c"]);
    expect(store.trash.map((n) => n.id)).toEqual(["b", "a"]);
    expect(store.trash.every((n) => n.deleted)).toBe(true);

    undoB();
    expect(store.notes.map((n) => n.id)).toEqual(["b", "c"]);
    expect(store.notes[0].deleted).toBeUndefined();
    expect(store.trash.map((n) => n.id)).toEqual(["a"]);
  });

  it("drops empty notes for good instead of trashing them", () => {
    const store = new NoteStore();
    store.replaceAll([note({ id: "a", text: "  \n " }), note({ id: "b", text: "" })]);
    store.remove("a");
    store.discard("b");
    expect(store.notes).toEqual([]);
    expect(store.trash).toEqual([]);
  });

  it("restores, purges and empties", () => {
    const store = new NoteStore();
    store.replaceAll([note({ id: "a" }), note({ id: "b" }), note({ id: "c" })]);
    ["a", "b", "c"].forEach((id) => store.remove(id));
    store.restore("b");
    expect(store.notes.map((n) => n.id)).toEqual(["b"]);
    store.purge("a");
    expect(store.trash.map((n) => n.id)).toEqual(["c"]);
    store.emptyTrash();
    expect(store.trash).toEqual([]);
    expect(store.all().map((n) => n.id)).toEqual(["b"]);
  });

  it(`removes notes after ${TRASH_DAYS} days in the trash`, () => {
    const now = Date.parse("2026-11-30T12:00:00.000Z");
    const store = new NoteStore();
    store.replaceAll([
      note({ id: "old", deleted: new Date(now - TRASH_DAYS * DAY - 1000).toISOString() }),
      note({ id: "recent", deleted: new Date(now - (TRASH_DAYS - 1) * DAY).toISOString() }),
      note({ id: "active" }),
    ]);
    store.purgeExpired(now);
    expect(store.trash.map((n) => n.id)).toEqual(["recent"]);
    expect(store.notes.map((n) => n.id)).toEqual(["active"]);
  });
});

describe("groups", () => {
  const group = (over: Partial<Note>): Note => note({ kind: "group", text: "Compras", ...over });

  it("keeps groups and membership in notes.md", () => {
    const items = [group({ id: "g" }), note({ id: "a", group: "g" }), note({ id: "b" })];
    const back = parseNotes(serializeNotes(items));
    expect(back.map((n) => [n.id, n.kind, n.group])).toEqual([
      ["g", "group", undefined],
      ["a", undefined, "g"],
      ["b", undefined, undefined],
    ]);
  });

  it("adds notes inside a group and lists them apart from the loose ones", () => {
    const store = new NoteStore();
    store.replaceAll([group({ id: "g" }), note({ id: "x" })]);
    const n = store.add("g");
    expect(n.group).toBe("g");
    expect(store.childrenOf("g").map((c) => c.id)).toEqual([n.id]);
    expect(store.topLevel().map((c) => c.id)).toEqual(["g", "x"]);
  });

  it("moves notes and groups in and out of groups by drag", () => {
    const store = new NoteStore();
    store.replaceAll([group({ id: "g" }), group({ id: "h" }), note({ id: "a" }), note({ id: "b" })]);
    store.arrange([{ id: "g" }, { id: "b", group: "g" }, { id: "a", group: "g" }, { id: "h", group: "g" }]);
    expect(store.childrenOf("g").map((c) => c.id)).toEqual(["b", "a", "h"]);
    store.arrange([{ id: "a" }, { id: "g" }, { id: "b", group: "g" }, { id: "h" }]);
    expect(store.topLevel().map((c) => c.id)).toEqual(["a", "g", "h"]);
    // Never inside itself, nor inside a note.
    store.arrange([{ id: "g", group: "g" }, { id: "h", group: "a" }]);
    expect(store.get("g")!.group).toBeUndefined();
    expect(store.get("h")!.group).toBeUndefined();
  });

  it("keeps groups inside groups in notes.md, and breaks loops from a hand edit", () => {
    const items = [group({ id: "g" }), group({ id: "h", group: "g" }), note({ id: "a", group: "h" })];
    const back = parseNotes(serializeNotes(items));
    expect(back.map((n) => n.group)).toEqual([undefined, "g", "h"]);
    const store = new NoteStore();
    store.replaceAll([group({ id: "x", group: "y" }), group({ id: "y", group: "x" })]);
    // At least one of them ends up loose, so both can be seen.
    expect(store.topLevel().length).toBeGreaterThan(0);
    expect(store.descendantsOf(store.topLevel()[0].id).length + store.topLevel().length).toBe(2);
  });

  it("adds a group inside a group, unfolding it", () => {
    const store = new NoteStore();
    store.replaceAll([group({ id: "g", collapsed: true })]);
    const sub = store.addGroup("g");
    expect(sub.group).toBe("g");
    expect(store.get("g")!.collapsed).toBeUndefined();
    expect(store.addGroup("nope").group).toBeUndefined();
  });

  it("trashes a group with everything inside, at any depth, and brings it all back", () => {
    const store = new NoteStore();
    store.replaceAll([
      group({ id: "g" }),
      note({ id: "a", group: "g" }),
      group({ id: "h", group: "g" }),
      note({ id: "b", group: "h" }),
      note({ id: "c" }),
    ]);
    const undo = store.remove("g")!;
    expect(store.notes.map((n) => n.id)).toEqual(["c"]);
    expect(store.trashEntries().map((n) => n.id)).toEqual(["g"]);
    const g = store.trash.find((n) => n.id === "g")!;
    expect(store.trashedChildren(g).map((n) => n.id)).toEqual(["a", "h"]);
    expect(store.trashedDescendants(g).map((n) => n.id)).toEqual(["a", "h", "b"]);
    undo();
    expect(store.descendantsOf("g").map((n) => n.id)).toEqual(["a", "h", "b"]);
    store.remove("g");
    store.restore("g");
    expect(store.get("b")!.group).toBe("h");
    expect(store.trash).toEqual([]);
    store.remove("g");
    store.purge("g");
    expect(store.trash).toEqual([]);
    expect(store.notes.map((n) => n.id)).toEqual(["c"]);
  });

  it("describes what a group holds", () => {
    expect(describeCount([])).toBe("");
    expect(describeCount([note({})])).toBe("1 nota");
    expect(describeCount([note({}), note({}), group({})])).toBe("2 notas y 1 grupo");
  });

  it("sends a group to the trash with its notes, and brings them back together", () => {
    const store = new NoteStore();
    store.replaceAll([group({ id: "g" }), note({ id: "a", group: "g" }), note({ id: "b", group: "g" }), note({ id: "c" })]);
    const undo = store.remove("g")!;
    expect(store.notes.map((n) => n.id)).toEqual(["c"]);
    expect(store.trashEntries().map((n) => n.id)).toEqual(["g"]);
    expect(store.trashedChildren(store.trash.find((n) => n.id === "g")!).map((n) => n.id)).toEqual(["a", "b"]);
    undo();
    expect(store.childrenOf("g").map((n) => n.id)).toEqual(["a", "b"]);
    expect(store.trash).toEqual([]);

    store.remove("g");
    store.restore("g");
    expect(store.childrenOf("g").map((n) => n.id)).toEqual(["a", "b"]);
    store.remove("g");
    store.purge("g");
    expect(store.trash).toEqual([]);
    expect(store.notes.map((n) => n.id)).toEqual(["c"]);
  });

  it("restores a note into its group, or loose if the group is gone", () => {
    const store = new NoteStore();
    store.replaceAll([group({ id: "g" }), note({ id: "a", group: "g" }), note({ id: "b", group: "g" })]);
    store.remove("a");
    store.restore("a");
    expect(store.get("a")!.group).toBe("g");
    store.remove("a");
    store.remove("g"); // takes b along, but not a (deleted on its own before)
    expect(store.trashEntries().map((n) => n.id).sort()).toEqual(["a", "g"]);
    store.restore("a");
    expect(store.get("a")!.group).toBeUndefined();
  });

  it("drops an empty group with no notes for good", () => {
    const store = new NoteStore();
    store.replaceAll([group({ id: "g", text: "" })]);
    store.remove("g");
    expect(store.trash).toEqual([]);
  });

  it("makes notes of a missing group loose", () => {
    const store = new NoteStore();
    store.replaceAll([note({ id: "a", group: "nope" })]);
    expect(store.get("a")!.group).toBeUndefined();
  });
});
