import { invoke } from "@tauri-apps/api/core";

export const COLORS = [
  "none",
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
  "blue",
  "green",
] as const;
export type Color = (typeof COLORS)[number];

export interface Note {
  id: string;
  text: string;
  color: Color;
  pinned: boolean;
  /** Show only the first line */
  collapsed?: boolean;
  /** YYYY-MM-DD, optional */
  date?: string;
  /** ISO timestamp */
  created: string;
}

/*
 * File format (notes.md) — one block per note, separated by a line with "---":
 *
 *   <!-- id:3f2a color:yellow pinned:true date:2026-10-25 created:2026-10-20T10:00:00.000Z -->
 *   Note text
 *   can span several lines
 *   ---
 *   <!-- id:9b1c color:blue -->
 *   Another note
 *
 * The file may start with the widget's name on its own line:
 *
 *   <!-- title: Notas de Daniel -->
 *
 * A body line that is "---" (or "\---", "\\---", ...) gets one extra
 * backslash when saved so it is not read back as a separator.
 */

const SEPARATOR = "---";
const META_RE = /^<!--(.*)-->$/;
const ESCAPED_SEP_RE = /^\\*---$/;

export function newId(): string {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

function trimBlankLines(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start++;
  while (end > start && lines[end - 1].trim() === "") end--;
  return lines.slice(start, end);
}

function parseBlock(lines: string[]): Note | null {
  const note: Note = {
    id: "",
    text: "",
    color: "none",
    pinned: false,
    created: new Date().toISOString(),
  };
  let body = lines;
  const first = lines.findIndex((l) => l.trim() !== "");
  const meta = first >= 0 ? lines[first].trim().match(META_RE) : null;
  if (meta) {
    body = lines.slice(first + 1);
    for (const pair of meta[1].trim().split(/\s+/)) {
      const i = pair.indexOf(":");
      if (i < 0) continue;
      const key = pair.slice(0, i);
      const value = pair.slice(i + 1);
      if (key === "id") note.id = value;
      else if (key === "color" && (COLORS as readonly string[]).includes(value))
        note.color = value as Color;
      else if (key === "pinned") note.pinned = value === "true";
      else if (key === "collapsed" && value === "true") note.collapsed = true;
      else if (key === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) note.date = value;
      else if (key === "created") note.created = value;
    }
  }
  body = trimBlankLines(body).map((l) => (ESCAPED_SEP_RE.test(l) ? l.slice(1) : l));
  note.text = body.join("\n");
  if (!meta && note.text === "") return null; // empty block in a hand-edited file
  if (!note.id) note.id = newId();
  return note;
}

export function parseNotes(content: string): Note[] {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[][] = [[]];
  for (const line of lines) {
    if (line.trim() === SEPARATOR) blocks.push([]);
    else blocks[blocks.length - 1].push(line);
  }
  const seen = new Set<string>();
  const notes: Note[] = [];
  for (const block of blocks) {
    const note = parseBlock(block);
    if (!note) continue;
    if (seen.has(note.id)) note.id = newId();
    seen.add(note.id);
    notes.push(note);
  }
  return notes;
}

const TITLE_RE = /^<!--\s*title:(.*?)-->$/;

/** Reads the whole file: the optional title line plus the notes. */
export function parseFile(content: string): { title?: string; notes: Note[] } {
  const text = content.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const first = lines.findIndex((l) => l.trim() !== "");
  const m = first >= 0 ? lines[first].trim().match(TITLE_RE) : null;
  if (!m) return { notes: parseNotes(text) };
  const title = m[1].trim() || undefined;
  return { title, notes: parseNotes(lines.slice(first + 1).join("\n")) };
}

/** Writes the whole file. The title line is left out when it's the default. */
export function serializeFile(notes: Note[], title?: string): string {
  const body = serializeNotes(notes);
  // "-->" would end the comment early, and the title must stay on one line.
  const clean = (title ?? "").replace(/-->/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return body;
  return `<!-- title: ${clean} -->\n\n${body}`;
}

export function serializeNotes(notes: Note[]): string {
  if (notes.length === 0) return "";
  const blocks = notes.map((n) => {
    const meta = [`id:${n.id}`, `color:${n.color}`];
    if (n.pinned) meta.push("pinned:true");
    if (n.collapsed) meta.push("collapsed:true");
    if (n.date) meta.push(`date:${n.date}`);
    meta.push(`created:${n.created}`);
    const body = n.text
      .replace(/\r\n?/g, "\n")
      .replace(/\n+$/, "")
      .split("\n")
      .map((l) => (ESCAPED_SEP_RE.test(l.trim()) ? "\\" + l.trim() : l))
      .join("\n");
    return `<!-- ${meta.join(" ")} -->\n${body}`;
  });
  return blocks.join(`\n${SEPARATOR}\n`) + "\n";
}

// ---- Backend calls -------------------------------------------------------

export async function loadNotes(): Promise<{ title?: string; notes: Note[]; mtime: number }> {
  const res = await invoke<{ content: string; mtime: number }>("load_notes");
  return { ...parseFile(res.content), mtime: res.mtime };
}

/** Returns the file's new modification time. */
export function saveNotes(notes: Note[], title?: string): Promise<number> {
  return invoke<number>("save_notes", { content: serializeFile(notes, title) });
}

export function notesMtime(): Promise<number> {
  return invoke<number>("notes_mtime");
}

export function openNotesFile(): Promise<void> {
  return invoke("open_notes_file");
}
