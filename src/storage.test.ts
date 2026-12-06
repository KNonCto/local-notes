import { describe, expect, it } from "vitest";
import { parseFile, parseNotes, serializeFile, serializeNotes, WARNING, type Note } from "./storage";

const base = (over: Partial<Note>): Note => ({
  id: "a1",
  text: "hola",
  color: "none",
  pinned: false,
  created: "2026-10-20T10:00:00.000Z",
  ...over,
});

describe("notes.md format", () => {
  it("round-trips notes with all fields", () => {
    const notes = [
      base({ id: "a1", text: "línea 1\nlínea 2", color: "yellow", pinned: true, date: "2026-10-25" }),
      base({ id: "b2", text: "otra", color: "blue" }),
      base({ id: "c3", text: "plegada\nsegunda", collapsed: true }),
    ];
    const text = serializeNotes(notes);
    expect(parseNotes(text)).toEqual(notes);
    expect(serializeNotes(parseNotes(text))).toBe(text);
  });

  it("escapes separator lines inside a note", () => {
    const notes = [base({ text: "arriba\n---\nabajo\n\\---" })];
    const text = serializeNotes(notes);
    expect(text).toContain("\\---\n");
    expect(parseNotes(text)).toEqual(notes);
  });

  it("reads hand-written notes without metadata", () => {
    const notes = parseNotes("primera nota\n\n---\n\nsegunda\r\nnota\n---\n\n");
    expect(notes.map((n) => n.text)).toEqual(["primera nota", "segunda\nnota"]);
    expect(notes.every((n) => n.id && n.color === "none")).toBe(true);
  });

  it("keeps the widget title right after the warning", () => {
    const notes = [base({ text: "uno" })];
    const text = serializeFile(notes, "Notas de KNonCto");
    expect(text.startsWith(`${WARNING}\n<!-- title: Notas de KNonCto -->\n`)).toBe(true);
    expect(parseFile(text)).toEqual({ title: "Notas de KNonCto", notes });
    expect(serializeFile(notes, "  ")).toBe(`${WARNING}\n\n${serializeNotes(notes)}`);
    expect(parseFile(serializeNotes(notes))).toEqual({ notes });
    expect(serializeFile([], "Mis notas")).toBe(`${WARNING}\n<!-- title: Mis notas -->\n\n`);
    expect(parseFile("<!-- title: Mis notas -->\n\n")).toEqual({ title: "Mis notas", notes: [] });
  });

  it("starts the file with a do-not-edit warning that isn't read as a note", () => {
    const notes = [base({ text: "uno" }), base({ id: "b2", text: "dos" })];
    const text = serializeFile(notes);
    expect(text.split("\n")[0]).toBe(WARNING);
    expect(parseFile(text)).toEqual({ notes });
    expect(parseFile(serializeFile([]))).toEqual({ notes: [] });
  });

  it("handles an empty file", () => {
    expect(parseNotes("")).toEqual([]);
    expect(serializeNotes([])).toBe("");
  });

  it("ignores unknown colors and fixes duplicate ids", () => {
    const notes = parseNotes("<!-- id:x color:magenta -->\nuno\n---\n<!-- id:x -->\ndos");
    expect(notes[0].color).toBe("none");
    expect(notes[0].id).not.toBe(notes[1].id);
  });
});
