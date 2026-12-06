import { getCurrentWindow } from "@tauri-apps/api/window";
import { disable as disableAutostart, enable as enableAutostart, isEnabled as autostartEnabled } from "@tauri-apps/plugin-autostart";
import { NoteStore } from "./notes";
import { loadNotes, notesMtime, openNotesFile, saveNotes } from "./storage";
import { limitWindowSize, placeWindow, SIZES, watchEdgeSnap, SPOTS, type SizeKey, type Spot } from "./layout";
import { ICONS, NotesView } from "./ui";

const win = getCurrentWindow();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const store = new NoteStore();
const view = new NotesView(store, deleteNote, () => void finishEditing());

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
    lastMtime = await saveNotes(store.notes, widgetTitle === DEFAULT_TITLE ? undefined : widgetTitle);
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
}

store.onChange((structural) => {
  if (structural) view.render();
  scheduleSave();
});

// The file may have been edited by hand while the widget was in the background.
win.onFocusChanged(async ({ payload: focused }) => {
  if (!focused) return flushSave();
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
function showToast(text: string, undo?: () => void, label?: string) {
  const stack = $("toasts");
  const toast = document.createElement("div");
  toast.className = "toast";

  if (label) {
    const l = document.createElement("span");
    l.className = "toast-label";
    l.textContent = label;
    toast.append(l);
  }
  const t = document.createElement("span");
  t.className = "toast-text";
  t.textContent = text;
  t.title = text;
  toast.append(t);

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

/** A one-line glimpse of the note; CSS cuts it with "…" if it doesn't fit. */
function preview(text: string) {
  return text.replace(/\s+/g, " ").trim() || "(nota vacía)";
}

function deleteNote(id: string) {
  const text = store.get(id)?.text ?? "";
  const undo = store.remove(id);
  if (undo) showToast(preview(text), undo, "Borrada:");
}

// ---- Title bar ---------------------------------------------------------------

function addNote() {
  setSearch(null);
  const note = store.add();
  view.focusNote(note.id);
}

function setSearch(open: boolean | null) {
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

$<HTMLInputElement>("search").addEventListener("input", (e) => {
  view.filter = (e.target as HTMLInputElement).value;
  view.render();
});

let onTop = localStorage.getItem("alwaysOnTop") === "1";
async function applyOnTop(force = false) {
  // At startup Windows ignores the first "always on top" request, so turn it
  // off and on again (same as clicking the button twice).
  if (force && onTop) await win.setAlwaysOnTop(false);
  await win.setAlwaysOnTop(onTop);
  $("btn-top").classList.toggle("on", onTop);
  $("btn-top").setAttribute("aria-label", onTop ? "Siempre encima: activado" : "Siempre encima: desactivado");
}

function toggleMenu(open?: boolean) {
  const menu = $("menu");
  menu.hidden = !(open ?? menu.hidden === true);
}

$("btn-add").innerHTML = ICONS.plus;
$("menu-search").innerHTML = `${ICONS.search} Buscar <kbd>Ctrl+F</kbd>`;
$("btn-top").innerHTML = ICONS.pin;
$("btn-layout").innerHTML = ICONS.layout;
$("btn-menu").innerHTML = ICONS.more;
$("btn-hide").innerHTML = ICONS.close;

$("btn-add").addEventListener("click", addNote);
$("menu-search").addEventListener("click", () => {
  toggleMenu(false);
  setSearch(true);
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
});

// ---- Position & size panel ---------------------------------------------------------
// Pick a size, then click a spot on the mini screen: the window moves there.
// The panel stays open so you can try a few; click outside or Esc to close.

let layoutSize = (localStorage.getItem("layoutSize") as SizeKey | null) ?? "small";
let layoutSpot = (localStorage.getItem("layoutSpot") as Spot | null) ?? null;

function toggleLayout(open?: boolean) {
  const panel = $("layout");
  panel.hidden = !(open ?? panel.hidden === true);
  $("btn-layout").classList.toggle("on", !panel.hidden);
}

function renderLayout() {
  $("layout").dataset.size = layoutSize;
  $("layout-sizes").querySelectorAll<HTMLElement>("button").forEach((b) =>
    b.classList.toggle("selected", b.dataset.size === layoutSize),
  );
  $("layout-screen").querySelectorAll<HTMLElement>("button").forEach((b) =>
    b.classList.toggle("selected", b.dataset.spot === layoutSpot),
  );
}

async function applyLayout() {
  if (!layoutSpot) return;
  try {
    await placeWindow(layoutSize, layoutSpot);
  } catch (err) {
    showToast("No se pudo mover la ventana: " + err);
  }
}

for (const { key, label } of SIZES) {
  const b = document.createElement("button");
  b.dataset.size = key;
  b.textContent = label;
  b.addEventListener("click", () => {
    layoutSize = key;
    localStorage.setItem("layoutSize", key);
    renderLayout();
    void applyLayout(); // with a spot already picked, resize right away
  });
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
  b.addEventListener("click", () => {
    layoutSpot = spot;
    localStorage.setItem("layoutSpot", spot);
    renderLayout();
    void applyLayout();
  });
  $("layout-screen").append(b);
}
renderLayout();

$("btn-layout").addEventListener("click", () => {
  toggleMenu(false);
  toggleLayout();
});

$("menu-open").addEventListener("click", async () => {
  toggleMenu(false);
  await flushSave();
  await openNotesFile().catch((err) => showToast("No se pudo abrir: " + err));
});

const autostartBox = $<HTMLInputElement>("menu-autostart");
autostartBox.addEventListener("change", async () => {
  try {
    if (autostartBox.checked) await enableAutostart();
    else await disableAutostart();
  } catch (err) {
    autostartBox.checked = !autostartBox.checked;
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

const DEFAULT_TITLE = "Notas";
const titleEl = $("title-name");

/** Saved as the first line of notes.md, so it travels with the notes. */
let widgetTitle = DEFAULT_TITLE;

function renderTitle() {
  if (titleEl.hasAttribute("contenteditable")) return; // don't clobber a rename in progress
  titleEl.textContent = widgetTitle;
  document.title = widgetTitle;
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
    const name = (titleEl.textContent ?? "").replace(/-->/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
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
titleEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation(); // don't trigger the global Esc (hide window)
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
  // The menu shows the mode you'd switch to.
  $("menu-theme").innerHTML =
    theme === "dark" ? `${ICONS.sun} Modo claro` : `${ICONS.moon} Modo oscuro`;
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
  if (active?.closest(".note")) active.blur();
}

/** Enter: save now and leave the note. */
async function finishEditing() {
  deselect();
  await flushSave();
}

// ---- Keyboard shortcuts --------------------------------------------------------

document.addEventListener("keydown", (e) => {
  const active = document.activeElement as HTMLElement | null;
  const card = active?.closest<HTMLElement>(".note");
  const key = e.key.toLowerCase();

  if (e.ctrlKey && key === "n") {
    e.preventDefault();
    addNote();
  } else if (e.ctrlKey && key === "f") {
    e.preventDefault();
    setSearch(true);
  } else if (e.key === "Delete" && card && (e.ctrlKey || active === card)) {
    e.preventDefault();
    const next = (card.nextElementSibling ?? card.previousElementSibling) as HTMLElement | null;
    deleteNote(card.dataset.id!);
    next?.focus();
  } else if (e.key === "Escape") {
    e.preventDefault();
    if (view.closePalette()) return;
    if (!$("menu").hidden) return toggleMenu(false);
    if (!$("layout").hidden) return toggleLayout(false);
    if (active?.id === "search" || !$("searchbar").hidden) return setSearch(false);
    if (card) return deselect();
    void hideWidget();
  }
});

// ---- Start ----------------------------------------------------------------------

void (async () => {
  await reload();
  migrateTitleFromApp();
  view.render();
  await applyOnTop(true);
  await limitWindowSize().catch(() => {});
  await watchEdgeSnap().catch(() => {});
  autostartBox.checked = await autostartEnabled().catch(() => false);
})();
