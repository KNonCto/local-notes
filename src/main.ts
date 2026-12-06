import { getCurrentWindow } from "@tauri-apps/api/window";
import { disable as disableAutostart, enable as enableAutostart, isEnabled as autostartEnabled } from "@tauri-apps/plugin-autostart";
import { describeCount, NoteStore } from "./notes";
import { isGroup, loadNotes, notesMtime, saveNotes } from "./storage";
import { currentLayout, isOwnMove, limitWindowSize, moveTo, resizeTo, SIZES, watchEdgeSnap, SPOTS, type Spot } from "./layout";
import { TrashView } from "./trash";
import { ICONS, NotesView } from "./ui";

const win = getCurrentWindow();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const store = new NoteStore();
const view = new NotesView(store, deleteNote, () => void finishEditing(), (id, anchor) => addInGroup(id, anchor));
const trash = new TrashView(store);

// ---- Saving --------------------------------------------------------------

let lastMtime = 0;
let saveTimer: number | undefined;
let loading = false;

function scheduleSave() {
  if (loading) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSave, 400);
}

async function flushSave() {
  if (saveTimer === undefined) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  try {
    lastMtime = await saveNotes(store.all(), widgetTitle === DEFAULT_TITLE ? undefined : widgetTitle);
  } catch (err) {
    showToast("No se pudo guardar: " + err);
  }
}

async function reload() {
  loading = true;
  try {
    const { notes, title, mtime } = await loadNotes();
    store.replaceAll(notes);
    lastMtime = mtime;
    widgetTitle = title ?? DEFAULT_TITLE;
    renderTitle();
  } catch (err) {
    showToast("No se pudo leer notes.md: " + err);
  } finally {
    loading = false;
  }
  store.purgeExpired(); // saved right away if anything expired
}

store.onChange((structural) => {
  if (structural) {
    view.render();
    renderTrash();
  }
  scheduleSave();
});

// The file may have been edited by hand while the widget was in the background.
win.onFocusChanged(async ({ payload: focused }) => {
  if (!focused) return flushSave();
  if (onTop) void applyOnTop(true);
  if (saveTimer !== undefined) return;
  if ((await notesMtime()) !== lastMtime) await reload();
});
window.addEventListener("beforeunload", () => void flushSave());

// ---- Delete with undo -------------------------------------------------------

const TOAST_MS = 5000;

/**
 * Shows a notice in the stack at the bottom. Each one has its own timer and
 * undo button; new ones appear above the previous ones.
 */
function showToast(text: string, undo?: () => void, heading?: string) {
  const stack = $("toasts");
  const toast = document.createElement("div");
  toast.className = "toast";

  // Optional small heading line above the text.
  const body = document.createElement("div");
  body.className = "toast-body";
  if (heading) {
    const h = document.createElement("span");
    h.className = "toast-heading";
    h.textContent = heading;
    body.append(h);
  }
  const t = document.createElement("span");
  t.className = "toast-text";
  t.textContent = text;
  body.append(t);
  toast.append(body);

  let timer: number | undefined;
  const close = () => {
    clearTimeout(timer);
    toast.classList.add("leaving");
    setTimeout(() => toast.remove(), 160);
  };
  const startTimer = (ms: number) => {
    clearTimeout(timer);
    timer = window.setTimeout(close, ms);
  };

  if (undo) {
    const b = document.createElement("button");
    b.textContent = "Deshacer";
    b.addEventListener("click", () => {
      undo();
      close();
    });
    toast.append(b);
  }

  // Hovering a notice keeps it open.
  toast.addEventListener("mouseenter", () => clearTimeout(timer));
  toast.addEventListener("mouseleave", () => startTimer(2500));

  stack.prepend(toast);
  stack.scrollTop = 0; // keep the newest one in view
  startTimer(TOAST_MS);
}

/**
 * Moves a note to the trash right away, with an undo notice at the bottom.
 * A group goes with everything inside it.
 */
function deleteNote(id: string) {
  const n = store.get(id);
  if (!n) return;
  const inside = isGroup(n) ? describeCount(store.descendantsOf(id)) : "";
  const undo = store.remove(id);
  if (!undo) return;
  if (isGroup(n)) {
    const title = n.text.trim() || "Grupo sin título";
    showToast(inside ? `${title} · ${inside}` : title, undo, "Grupo enviado a la papelera");
  } else showToast(preview(n.text), undo, "Nota enviada a la papelera");
}

/** A one-line glimpse of the note; CSS cuts it with "…" if it doesn't fit. */
function preview(text: string) {
  return text.replace(/\s+/g, " ").trim() || "(nota vacía)";
}

// ---- Trash -------------------------------------------------------------------

const trashOpen = () => document.body.classList.contains("show-trash");

function setTrash(open: boolean) {
  if (open === trashOpen()) return;
  // (The search box just hides while the trash is open, and comes back after.)
  if (open) store.purgeExpired();
  document.body.classList.toggle("show-trash", open);
  renderTrash();
  // The list may have changed while hidden (a restore), and hidden notes
  // can't be measured: draw it again now that it's visible.
  if (!open) view.render();
}

/** The trash list plus the count shown next to "Papelera" in the menu. */
function renderTrash() {
  const n = store.trashEntries().length;
  $("menu-trash").innerHTML = `${ICONS.trash} Papelera${n ? ` <span class="menu-count">${n}</span>` : ""}`;
  if (trashOpen()) trash.render();
}

$("menu-trash").addEventListener("click", () => {
  toggleMenu(false);
  setTrash(true);
});
$("trash-back").addEventListener("click", () => setTrash(false));

// Notes expire while the widget sits open too; this also refreshes "Se elimina en …".
setInterval(() => {
  store.purgeExpired();
  renderTrash();
}, 10 * 60 * 1000);

// The dates depend on the PC's clock ("hoy", overdue in red, "ayer" in the
// trash…): check it every minute and redraw when the day has changed.
let today = new Date().toDateString();
setInterval(() => {
  const now = new Date().toDateString();
  if (now === today) return;
  // Not while typing in a note: redrawing would lose its Ctrl+Z history. The next check will.
  const a = document.activeElement;
  if ((a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && a.closest("#list")) return;
  today = now;
  view.render();
  renderTrash();
}, 60 * 1000);

// ---- Title bar ---------------------------------------------------------------

/** A new note: loose, or inside a group. */
function addNote(groupId?: string) {
  // The trash is left only with ← or Esc; adding a note waits until then.
  if (trashOpen()) return;
  // An empty note never shows in a search: close it so the new note can be seen.
  setSearch(false);
  const note = store.add(groupId);
  view.focusNote(note.id);
}

/** A new group: loose, or inside a group. */
function addGroup(groupId?: string) {
  if (trashOpen()) return;
  setSearch(false); // (as for a note)
  const group = store.addGroup(groupId);
  view.focusNote(group.id);
}

/** The group the Nota / Grupo menu adds into (undefined = the title bar's ＋: loose). */
let addInto: string | undefined;

/**
 * The small menu with Nota and Grupo, under the title bar's ＋ or under a
 * group's + (then the new note or group goes inside that group).
 */
function toggleAddMenu(open?: boolean, groupId?: string, anchor: HTMLElement = $("btn-add")) {
  const menu = $("add-menu");
  menu.hidden = !(open ?? menu.hidden === true);
  if (menu.hidden) return;
  addInto = groupId;
  // The Ctrl+N / Ctrl+G hints only apply to the title bar's ＋.
  menu.classList.toggle("in-group", !!groupId);
  // Right under the button (above it if there's no room below), kept inside the window.
  const r = anchor.getBoundingClientRect();
  menu.style.left = Math.max(6, Math.min(r.left, window.innerWidth - menu.offsetWidth - 6)) + "px";
  menu.style.right = "auto";
  if (!groupId) menu.style.top = "";
  else {
    const h = menu.offsetHeight;
    menu.style.top = (r.bottom + 4 + h > window.innerHeight - 6 ? r.top - h - 4 : r.bottom + 4) + "px";
  }
}

/** A group's +: the same menu, for that group (pressed again, it closes). */
function addInGroup(groupId: string, anchor: HTMLElement) {
  toggleMenu(false);
  toggleLayout(false);
  const again = !$("add-menu").hidden && addInto === groupId;
  toggleAddMenu(!again, groupId, anchor);
}

/**
 * The search box floats at the top right. It opens with Ctrl+F or "Buscar"
 * and closes with its ×, or when a note or group is added (an empty one would
 * never show in the results); clicking elsewhere leaves it open.
 */
function setSearch(open: boolean) {
  const bar = $("searchbar");
  const input = $<HTMLInputElement>("search");
  if (open) {
    bar.hidden = false;
    input.focus();
    input.select();
  } else if (!bar.hidden) {
    bar.hidden = true;
    input.value = "";
    view.filter = "";
    view.render();
  }
}

$("search-close").addEventListener("click", () => setSearch(false));

$<HTMLInputElement>("search").addEventListener("input", (e) => {
  view.filter = (e.target as HTMLInputElement).value;
  view.render();
});

let onTop = localStorage.getItem("alwaysOnTop") === "1";
async function applyOnTop(force = false) {
  // Windows can lose "always on top" while the window starts up or comes back
  // from hidden, and Tauri skips a request that matches what it thinks is set.
  // So turn it off, wait a moment, and on again (like clicking the button twice).
  if (force && onTop) {
    await win.setAlwaysOnTop(false);
    await new Promise((r) => setTimeout(r, 50));
  }
  await win.setAlwaysOnTop(onTop);
  $("btn-top").classList.toggle("on", onTop);
  $("btn-top").setAttribute("aria-label", onTop ? "Siempre encima: activado" : "Siempre encima: desactivado");
}

function toggleMenu(open?: boolean) {
  const menu = $("menu");
  menu.hidden = !(open ?? menu.hidden === true);
}

$("btn-add").innerHTML = ICONS.plus;
$("empty-add").innerHTML = ICONS.plus;
$("menu-search").innerHTML = `${ICONS.search} Buscar <kbd>Ctrl+F</kbd>`;
$("btn-top").innerHTML = ICONS.pin;
$("btn-layout").innerHTML = ICONS.layout;
$("btn-menu").innerHTML = ICONS.more;
$("btn-hide").innerHTML = ICONS.close;
$("menu-autostart-icon").innerHTML = ICONS.power;
$("search-icon").innerHTML = ICONS.search;
$("search-close").innerHTML = ICONS.close;

$("add-note").innerHTML = `${ICONS.note} Nota <kbd>Ctrl+N</kbd>`;
$("add-group").innerHTML = `${ICONS.folder} Grupo <kbd>Ctrl+G</kbd>`;

$("btn-add").addEventListener("click", () => {
  toggleMenu(false);
  toggleLayout(false);
  const again = !$("add-menu").hidden && addInto === undefined;
  toggleAddMenu(!again);
});
$("add-note").addEventListener("click", () => {
  toggleAddMenu(false);
  addNote(addInto);
});
$("add-group").addEventListener("click", () => {
  toggleAddMenu(false);
  addGroup(addInto);
});
$("menu-search").addEventListener("click", () => {
  toggleMenu(false);
  if (!trashOpen()) setSearch(true);
});
$("btn-top").addEventListener("click", () => {
  onTop = !onTop;
  localStorage.setItem("alwaysOnTop", onTop ? "1" : "0");
  void applyOnTop();
});
$("btn-menu").addEventListener("click", () => {
  toggleLayout(false);
  toggleMenu();
});
$("btn-hide").addEventListener("click", hideWidget);
document.addEventListener("pointerdown", (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest("#menu") && !t.closest("#btn-menu")) toggleMenu(false);
  if (!t.closest("#layout") && !t.closest("#btn-layout")) toggleLayout(false);
  if (!t.closest("#add-menu, #btn-add, #list .b-add")) toggleAddMenu(false);
});

// ---- Position & size panel ---------------------------------------------------------
// A size changes only the size; a spot on the mini screen only moves the window.
// A spot stays marked only while the window is where that click put it: moving
// the window by hand (or snapping it to an edge) clears it. The size marked is
// the one the window really has. The panel stays open so you can try a few;
// click outside or Esc to close.

/** The spot last clicked, while the window is still there. */
let pickedSpot = localStorage.getItem("layoutSpot") as Spot | null;

function setPickedSpot(spot: Spot | null) {
  pickedSpot = spot;
  if (spot) localStorage.setItem("layoutSpot", spot);
  else localStorage.removeItem("layoutSpot");
}

function toggleLayout(open?: boolean) {
  const panel = $("layout");
  panel.hidden = !(open ?? panel.hidden === true);
  $("btn-layout").classList.toggle("on", !panel.hidden);
  if (!panel.hidden) void renderLayout();
}

/** Marks the window's size, and the clicked spot if the window is still there. */
async function renderLayout() {
  const { size, spots } = await currentLayout().catch(() => ({ size: null, spots: [] as Spot[] }));
  if (pickedSpot && !spots.includes(pickedSpot)) setPickedSpot(null);
  $("layout").dataset.size = size ?? "";
  $("layout-sizes").querySelectorAll<HTMLElement>("button").forEach((b) =>
    b.classList.toggle("selected", b.dataset.size === size),
  );
  $("layout-screen").querySelectorAll<HTMLElement>("button").forEach((b) =>
    b.classList.toggle("selected", b.dataset.spot === pickedSpot),
  );
}

async function layoutAction(action: () => Promise<void>) {
  try {
    await action();
  } catch (err) {
    showToast("No se pudo mover la ventana: " + err);
  }
  await renderLayout();
}

for (const { key, label } of SIZES) {
  const b = document.createElement("button");
  b.dataset.size = key;
  b.textContent = label;
  b.addEventListener("click", () => void layoutAction(() => resizeTo(key, pickedSpot)));
  $("layout-sizes").append(b);
}

const SPOT_LABEL: Record<string, string> = {
  top: "superior", middle: "centro", bottom: "inferior",
  left: "izquierda", center: "centro", right: "derecha",
};
for (const spot of SPOTS) {
  const b = document.createElement("button");
  b.dataset.spot = spot;
  const [v, h] = spot.split("-");
  b.setAttribute("aria-label", spot === "middle-center" ? "Centro" : `${SPOT_LABEL[v]} ${SPOT_LABEL[h]}`);
  b.innerHTML = '<span class="layout-win"></span>';
  b.addEventListener("click", () =>
    void layoutAction(async () => {
      await moveTo(spot);
      setPickedSpot(spot);
    }),
  );
  $("layout-screen").append(b);
}

// Moved or resized while the panel is open: update the marks.
let layoutTimer: number | undefined;
const refreshLayoutSoon = () => {
  if ($("layout").hidden) return;
  clearTimeout(layoutTimer);
  layoutTimer = window.setTimeout(() => void renderLayout(), 150);
};
void win.onMoved(() => {
  // Dragged by hand (an edge snap starts with a drag too): no spot any more.
  if (!isOwnMove()) setPickedSpot(null);
  refreshLayoutSoon();
});
void win.onResized(refreshLayoutSoon);

$("btn-layout").addEventListener("click", () => {
  toggleMenu(false);
  toggleLayout();
});

// "Iniciar con Windows": a switch like the dark mode one; on = starts with Windows.
const autostartBtn = $("menu-autostart");
const setAutostartSwitch = (on: boolean) => autostartBtn.setAttribute("aria-checked", String(on));
autostartBtn.addEventListener("click", async () => {
  const on = autostartBtn.getAttribute("aria-checked") !== "true";
  setAutostartSwitch(on);
  try {
    if (on) await enableAutostart();
    else await disableAutostart();
  } catch (err) {
    setAutostartSwitch(!on);
    showToast("Error al cambiar el inicio automático: " + err);
  }
});

// ---- Moving the window ----------------------------------------------------------
// Besides the empty part of the title bar (data-tauri-drag-region), the window
// can be dragged from its name and from the empty space around the notes.

/** Press and move more than a few px = drag the window; a plain click = onClick. */
function dragOrClick(el: HTMLElement, onClick: () => void) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || el.hasAttribute("contenteditable")) return;
    e.preventDefault();
    const [x0, y0] = [e.clientX, e.clientY];
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      stop();
      void win.startDragging();
    };
    const up = () => {
      stop();
      onClick();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
}

// Empty space in the list (gaps between notes, padding, below the last one).
const listEl = $("list");
listEl.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || e.target !== listEl) return;
  // Not on the scrollbar, which sits inside the list's box.
  if (e.offsetX >= listEl.clientWidth) return;
  (document.activeElement as HTMLElement | null)?.blur();
  void win.startDragging();
});

// ---- Editable title ("Notas de …") ---------------------------------------------

const DEFAULT_TITLE = "Local Notes";
const titleEl = $("title-name");

/** Saved as the first line of notes.md, so it travels with the notes. */
let widgetTitle = DEFAULT_TITLE;

/** Longest name allowed: longer ones can't be typed or pasted. */
const TITLE_MAX = 50;

function renderTitle() {
  if (titleEl.hasAttribute("contenteditable")) return; // don't clobber a rename in progress
  titleEl.textContent = widgetTitle;
  document.title = widgetTitle;
  // Typing a long name scrolls it sideways: always show it from the start
  // (CSS cuts what doesn't fit with "…").
  titleEl.scrollLeft = 0;
}

/** The name used to live only in the app; move it into notes.md once. */
function migrateTitleFromApp() {
  try {
    const old = localStorage.getItem("title");
    localStorage.removeItem("title");
    if (old && widgetTitle === DEFAULT_TITLE) {
      widgetTitle = old;
      renderTitle();
      scheduleSave();
    }
  } catch {}
}

function startEditingTitle() {
  if (titleEl.hasAttribute("contenteditable")) return;
  titleEl.setAttribute("contenteditable", "plaintext-only");
  titleEl.focus();
  // Select everything so you can type a new name straight away.
  const range = document.createRange();
  range.selectNodeContents(titleEl);
  const sel = getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

function finishEditingTitle(save: boolean) {
  if (!titleEl.hasAttribute("contenteditable")) return;
  titleEl.removeAttribute("contenteditable");
  getSelection()?.removeAllRanges();
  if (save) {
    const name = (titleEl.textContent ?? "").replace(/-->/g, "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
    const next = name || DEFAULT_TITLE;
    if (next !== widgetTitle) {
      widgetTitle = next;
      scheduleSave();
    }
  }
  renderTitle();
}

// The name moves the window too: press and drag = move, click = rename.
dragOrClick(titleEl, startEditingTitle);
titleEl.addEventListener("blur", () => finishEditingTitle(true));

// At most TITLE_MAX characters: what doesn't fit isn't typed (a paste is cut to fit).
titleEl.addEventListener("beforeinput", (e) => {
  if (!e.inputType.startsWith("insert") || e.inputType === "insertCompositionText") return;
  const text = (e.data ?? e.dataTransfer?.getData("text/plain") ?? "").replace(/\s+/g, " ");
  const sel = getSelection();
  const selected = sel && titleEl.contains(sel.anchorNode) ? sel.toString().length : 0;
  const room = TITLE_MAX - ((titleEl.textContent ?? "").length - selected);
  if (text.length <= room) return;
  e.preventDefault();
  if (room > 0) document.execCommand("insertText", false, text.slice(0, room));
});
// Safety net (e.g. text typed with an IME): cut what's over the limit.
titleEl.addEventListener("input", () => {
  const text = titleEl.textContent ?? "";
  if (text.length <= TITLE_MAX) return;
  titleEl.textContent = text.slice(0, TITLE_MAX);
  const range = document.createRange();
  range.selectNodeContents(titleEl);
  range.collapse(false);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
});

titleEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation(); // this Esc is only for the name
    finishEditingTitle(e.key === "Enter");
    titleEl.blur();
  }
});

// ---- Light / dark theme ---------------------------------------------------------

type Theme = "light" | "dark";
const currentTheme = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem("theme", theme);
  } catch {}
  // The menu row is a switch: on = dark mode. The knob shows the current mode.
  const dark = theme === "dark";
  $("menu-theme").setAttribute("aria-checked", String(dark));
  $("menu-theme-icon").innerHTML = ICONS.moon;
  document.querySelector("#menu-theme .switch-knob")!.innerHTML = dark ? ICONS.moon : ICONS.sun;
  // Also tint the native window frame/shadow to match.
  void win.setTheme(theme).catch(() => {});
}

$("menu-theme").addEventListener("click", () => {
  applyTheme(currentTheme() === "dark" ? "light" : "dark");
});
applyTheme(currentTheme());

async function hideWidget() {
  await flushSave();
  await win.hide();
}

// ---- Deselect ------------------------------------------------------------------

function deselect() {
  const active = document.activeElement as HTMLElement | null;
  if (active?.closest("#list [data-id]")) active.blur();
}

/** Enter: save now and leave the note. */
async function finishEditing() {
  deselect();
  await flushSave();
}

// ---- Keyboard shortcuts --------------------------------------------------------

document.addEventListener("keydown", (e) => {
  const active = document.activeElement as HTMLElement | null;
  // The note or group being edited or selected (the innermost one).
  const card = active?.closest<HTMLElement>("#list .note, #list .group");
  const key = e.key.toLowerCase();

  if (e.ctrlKey && key === "n") {
    e.preventDefault();
    addNote();
  } else if (e.ctrlKey && key === "g") {
    e.preventDefault();
    addGroup();
  } else if (e.ctrlKey && key === "f") {
    e.preventDefault();
    if (!trashOpen()) setSearch(true);
  } else if (e.key === "Escape") {
    e.preventDefault();
    if (view.closePalette()) return;
    if (!$("menu").hidden) return toggleMenu(false);
    if (!$("add-menu").hidden) return toggleAddMenu(false);
    if (!$("layout").hidden) return toggleLayout(false);
    if (trashOpen()) return setTrash(false);
    // In the search box, Esc only leaves the box (it closes with its ×).
    if (active?.id === "search") return active.blur();
    if (card) return deselect();
    // Nothing else: the window hides only with its ✕ (it comes back from the tray icon).
  }
});

// ---- Start ----------------------------------------------------------------------

void (async () => {
  await reload();
  migrateTitleFromApp();
  view.render();
  renderTrash();
  await applyOnTop();
  await limitWindowSize().catch(() => {});
  await watchEdgeSnap().catch(() => {});
  setAutostartSwitch(await autostartEnabled().catch(() => false));
  // Once the window has settled, apply "always on top" again: the first
  // request at startup is sometimes lost.
  setTimeout(() => void applyOnTop(true), 500);
})();
