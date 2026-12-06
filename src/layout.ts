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

// Quick window placement: pick a size and a spot on the screen. It only moves
// and resizes the window once; afterwards it can be dragged and resized freely.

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

/** Widest the window can be dragged (logical px): a bit more than "Alto" (360).
 *  The minimum (260 × 320, a bit less than "Pequeño") is in tauri.conf.json. */
const MAX_WIDTH = 420;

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
  if (key === "small") return { w: 300, h: 400 };
  if (key === "medium") return { w: 340, h: Math.round(screenH * 0.6) };
  return { w: 360, h: screenH - 2 * MARGIN };
}

export async function placeWindow(size: SizeKey, spot: Spot) {
  const monitor = await currentMonitor();
  if (!monitor) return;
  // Work area = the screen minus the taskbar, in physical pixels.
  const { position: wp, size: ws } = monitor.workArea;
  const scale = monitor.scaleFactor;
  const margin = Math.round(MARGIN * scale);
  await limitWindowSize(monitor);

  // Size of the visible window (setSize sets exactly this part).
  const s = sizeFor(size, ws.height / scale);
  const w = Math.min(Math.round(s.w * scale), ws.width - 2 * margin);
  const h = Math.min(Math.round(s.h * scale), ws.height - 2 * margin);

  // Where the visible window goes: the same margin on every side, true center in the middle.
  const [v, hz] = spot.split("-");
  const x =
    hz === "left" ? wp.x + margin : hz === "right" ? wp.x + ws.width - w - margin : wp.x + Math.round((ws.width - w) / 2);
  const y =
    v === "top" ? wp.y + margin : v === "bottom" ? wp.y + ws.height - h - margin : wp.y + Math.round((ws.height - h) / 2);

  await setVisibleRect(x, y, w, h);
}

/** Our own moves shouldn't count as the user dragging the window. */
let ignoreMovesUntil = 0;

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
