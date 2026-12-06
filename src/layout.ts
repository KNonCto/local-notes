import { invoke } from "@tauri-apps/api/core";
import {
  currentMonitor,
  cursorPosition,
  getCurrentWindow,
  monitorFromPoint,
  type Monitor,
  PhysicalPosition,
  PhysicalSize,
} from "@tauri-apps/api/window";

// Quick window placement: a size changes only the size, a spot only moves the
// window. It's done once; afterwards it can be dragged and resized freely.

export type SizeKey = "small" | "medium" | "tall";
export type Spot = `${"top" | "middle" | "bottom"}-${"left" | "center" | "right"}`;

export const SIZES: { key: SizeKey; label: string }[] = [
  { key: "small", label: "Pequeño" },
  { key: "medium", label: "Mediano" },
  { key: "tall", label: "Alto" },
];

export const SPOTS: Spot[] = [
  "top-left", "top-center", "top-right",
  "middle-left", "middle-center", "middle-right",
  "bottom-left", "bottom-center", "bottom-right",
];

/** Gap left between the window and the screen edges (logical px). */
const MARGIN = 12;

/** Preset widths (logical px). */
const PRESET_WIDTH: Record<SizeKey, number> = { small: 300, medium: 380, tall: 440 };

/** Widest the window can be dragged (logical px), also used when snapped to an edge.
 *  Never less than the widest preset, so any preset can also be reached by hand.
 *  The minimum (260 × 320, a bit less than "Pequeño") is in tauri.conf.json. */
const MAX_WIDTH = Math.max(520, ...Object.values(PRESET_WIDTH));

/**
 * Caps how big the window can be resized: MAX_WIDTH wide, and as tall as the
 * screen minus the taskbar (a bit more than "Alto", which keeps a margin).
 */
export async function limitWindowSize(monitor?: Monitor | null) {
  monitor ??= await currentMonitor();
  if (!monitor) return;
  const { size: ws } = monitor.workArea;
  await getCurrentWindow().setMaxSize(new PhysicalSize(Math.round(MAX_WIDTH * monitor.scaleFactor), ws.height));
}

/** Width and height in logical px, given the usable screen height. */
function sizeFor(key: SizeKey, screenH: number) {
  const w = PRESET_WIDTH[key];
  if (key === "small") return { w, h: 400 };
  if (key === "medium") return { w, h: Math.round(screenH * 0.6) };
  return { w, h: screenH - 2 * MARGIN };
}

/** A preset's size in physical px on this screen, kept inside the margins. */
function presetSize(key: SizeKey, m: Monitor) {
  const { size: ws } = m.workArea;
  const scale = m.scaleFactor;
  const margin = Math.round(MARGIN * scale);
  const s = sizeFor(key, ws.height / scale);
  return {
    w: Math.min(Math.round(s.w * scale), ws.width - 2 * margin),
    h: Math.min(Math.round(s.h * scale), ws.height - 2 * margin),
  };
}

/** Where a w × h window goes for a spot (physical px): the same margin on every side, true center in the middle. */
function spotPosition(spot: Spot, w: number, h: number, m: Monitor) {
  const { position: wp, size: ws } = m.workArea;
  const margin = Math.round(MARGIN * m.scaleFactor);
  const [v, hz] = spot.split("-");
  const x =
    hz === "left" ? wp.x + margin : hz === "right" ? wp.x + ws.width - w - margin : wp.x + Math.round((ws.width - w) / 2);
  const y =
    v === "top" ? wp.y + margin : v === "bottom" ? wp.y + ws.height - h - margin : wp.y + Math.round((ws.height - h) / 2);
  return { x, y };
}

/** The visible window's position and size (physical px). */
async function visibleRect() {
  const win = getCurrentWindow();
  const [p, s] = await Promise.all([win.innerPosition(), win.innerSize()]);
  return { x: p.x, y: p.y, w: s.width, h: s.height };
}

/** A few pixels of slack, for rounding. */
const near = (a: number, b: number) => Math.abs(a - b) <= 3;

/**
 * Which preset size and which spots the window is at right now. A window as
 * tall as the screen is at the top, middle and bottom spots all at once.
 */
export async function currentLayout(): Promise<{ size: SizeKey | null; spots: Spot[] }> {
  const m = await currentMonitor();
  if (!m) return { size: null, spots: [] };
  const r = await visibleRect();
  const size =
    SIZES.map((s) => s.key).find((key) => {
      const p = presetSize(key, m);
      return near(p.w, r.w) && near(p.h, r.h);
    }) ?? null;
  const spots = SPOTS.filter((spot) => {
    const p = spotPosition(spot, r.w, r.h, m);
    return near(p.x, r.x) && near(p.y, r.y);
  });
  return { size, spots };
}

/** Keeps a w × h window at (x, y) inside the screen's margins. */
function clampToScreen(x: number, y: number, w: number, h: number, m: Monitor) {
  const { position: wp, size: ws } = m.workArea;
  const margin = Math.round(MARGIN * m.scaleFactor);
  return {
    x: Math.max(wp.x + margin, Math.min(x, wp.x + ws.width - w - margin)),
    y: Math.max(wp.y + margin, Math.min(y, wp.y + ws.height - h - margin)),
  };
}

/**
 * Changes only the size. A window placed at a spot (`spot`) stays at that
 * spot; otherwise its top-left corner stays put (moving only to stay on screen).
 */
export async function resizeTo(key: SizeKey, spot: Spot | null) {
  const m = await currentMonitor();
  if (!m) return;
  await limitWindowSize(m);
  const r = await visibleRect();
  const { w, h } = presetSize(key, m);
  const p = spot ? spotPosition(spot, w, h, m) : clampToScreen(r.x, r.y, w, h, m);
  await setVisibleRect(p.x, p.y, w, h);
}

/** Moves the window to a spot, keeping its size (shrunk only if it doesn't fit). */
export async function moveTo(spot: Spot) {
  const m = await currentMonitor();
  if (!m) return;
  const { size: ws } = m.workArea;
  const margin = Math.round(MARGIN * m.scaleFactor);
  const r = await visibleRect();
  const w = Math.min(r.w, ws.width - 2 * margin);
  const h = Math.min(r.h, ws.height - 2 * margin);
  const p = spotPosition(spot, w, h, m);
  await setVisibleRect(p.x, p.y, w, h);
}

/** Our own moves shouldn't count as the user dragging the window. */
let ignoreMovesUntil = 0;

/** Whether a move happening now is one of ours (not the user dragging the window). */
export const isOwnMove = () => Date.now() < ignoreMovesUntil;

/** Puts the visible part of the window exactly at (x, y) with size w × h (physical px). */
async function setVisibleRect(x: number, y: number, w: number, h: number) {
  const win = getCurrentWindow();
  ignoreMovesUntil = Date.now() + 600;
  await win.setSize(new PhysicalSize(w, h));
  // Windows adds an invisible resize border around the window, not the same on
  // every side. setPosition moves the outer edge, so shift by that border to put
  // the visible part exactly at (x, y).
  const [outer, inner] = await Promise.all([win.outerPosition(), win.innerPosition()]);
  await win.setPosition(new PhysicalPosition(x - (inner.x - outer.x), y - (inner.y - outer.y)));
  ignoreMovesUntil = Date.now() + 300;
}

// ---- Drag to an edge = biggest size ------------------------------------------------
// Let go of the window with the mouse against a screen edge and it grows to the
// biggest size allowed (MAX_WIDTH × full height, with the usual margin):
// against the left or right edge it sits on that side; against the top or
// bottom it keeps its spot left-to-right.

type Edge = "left" | "right" | "top" | "bottom";

/** Which screen edge the mouse is touching, if any (physical px). */
function edgeAt(x: number, y: number, m: Monitor): Edge | null {
  const { position: p, size: s } = m.workArea;
  const near = 2;
  if (x <= p.x + near) return "left";
  if (x >= p.x + s.width - 1 - near) return "right";
  if (y <= p.y + near) return "top";
  // Below the work area = over the taskbar, which counts as the bottom edge.
  if (y >= p.y + s.height - 1 - near) return "bottom";
  return null;
}

async function snapToEdge(edge: Edge, m: Monitor) {
  const win = getCurrentWindow();
  const { position: wp, size: ws } = m.workArea;
  const margin = Math.round(MARGIN * m.scaleFactor);
  const w = Math.min(Math.round(MAX_WIDTH * m.scaleFactor), ws.width - 2 * margin);
  const h = ws.height - 2 * margin;
  const minX = wp.x + margin;
  const maxX = wp.x + ws.width - w - margin;
  let x: number;
  if (edge === "left") x = minX;
  else if (edge === "right") x = maxX;
  else {
    // Top / bottom: grow around the window's current middle, staying on screen.
    const [pos, size] = await Promise.all([win.innerPosition(), win.innerSize()]);
    x = Math.min(maxX, Math.max(minX, Math.round(pos.x + size.width / 2 - w / 2)));
  }
  await setVisibleRect(x, wp.y + margin, w, h);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mouseDown = () => invoke<boolean>("mouse_down").catch(() => false);

let watching = false;

/** Starts watching for the window being dragged and dropped against an edge. */
export async function watchEdgeSnap() {
  await getCurrentWindow().onMoved(async () => {
    if (watching || Date.now() < ignoreMovesUntil) return;
    watching = true;
    try {
      // Only a mouse drag counts (not keyboard moves, or Windows moving it).
      if (!(await mouseDown())) return;
      while (await mouseDown()) await sleep(60);
      // Let go: check where the mouse ended up.
      const c = await cursorPosition();
      const m = await monitorFromPoint(c.x, c.y);
      if (!m) return;
      await limitWindowSize(m); // the window may be on another screen now
      const edge = edgeAt(c.x, c.y, m);
      if (edge) await snapToEdge(edge, m);
    } catch {
      // Not worth bothering the user: the window just stays where it was dropped.
    } finally {
      watching = false;
    }
  });
}
