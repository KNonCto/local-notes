import Sortable from "sortablejs";
import { COLORS, type Color, type Note } from "./storage";
import type { NoteStore } from "./notes";

// Small stroke icons (Lucide-style), so they follow the text color.
const svg = (d: string) =>
  `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const ICONS = {
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  pin: svg('<path d="M12 17v5"/><path d="M9 3h6l-1 6 4 4v2H6v-2l4-4z"/>'),
  more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  layout: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="13" y="7" width="5" height="6" rx="1" fill="currentColor"/>'),
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  grip: svg('<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>'),
  palette: svg('<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2z"/><circle cx="13.5" cy="6.5" r="1" fill="currentColor"/><circle cx="17.5" cy="10.5" r="1" fill="currentColor"/><circle cx="8.5" cy="7.5" r="1" fill="currentColor"/><circle cx="6.5" cy="12.5" r="1" fill="currentColor"/>'),
  calendar: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  chevronDown: svg('<path d="m6 9 6 6 6-6"/>'),
  chevronUp: svg('<path d="m18 15-6-6-6 6"/>'),
  chevronRight: svg('<path d="m9 18 6-6-6-6"/>'),
  trash: svg('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>'),
};

const COLOR_LABEL: Record<Color, string> = {
  none: "Sin color",
  yellow: "Amarillo",
  orange: "Naranja",
  red: "Rojo",
  pink: "Rosa",
  purple: "Morado",
  blue: "Azul",
  green: "Verde",
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function normalize(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  // Short enough to fit the fixed-width date button: "22 oct", or "22/10/27" for another year.
  if (y !== new Date().getFullYear()) {
    return date.toLocaleDateString("es", { day: "numeric", month: "numeric", year: "2-digit" });
  }
  return date.toLocaleDateString("es", { day: "numeric", month: "short" }).replace(".", "");
}

/** Shift+Tab: remove one tab (or up to 4 spaces) from the start of the current line. */
function outdentLine(t: HTMLTextAreaElement) {
  const lineStart = t.value.lastIndexOf("\n", t.selectionStart - 1) + 1;
  const indent = t.value.slice(lineStart).match(/^(\t| {1,4})/)?.[0];
  if (!indent) return;
  const [start, end] = [t.selectionStart, t.selectionEnd];
  t.setSelectionRange(lineStart, lineStart + indent.length);
  document.execCommand("delete");
  const shift = (pos: number) => Math.max(lineStart, pos - indent.length);
  t.setSelectionRange(shift(start), shift(end));
}

/**
 * Sizes a note's text box to its content. Marks the card as "multiline" when
 * the text takes more than one line (by line breaks or wrapping), and shows
 * only the first line when the note is folded and not being edited.
 */
export function fitText(t: HTMLTextAreaElement) {
  const card = t.closest<HTMLElement>(".note");
  t.style.height = "auto";
  let full = t.scrollHeight;
  const cs = getComputedStyle(t);
  const oneLine = parseFloat(cs.lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  let multiline = full > oneLine + 2;
  if (card && card.classList.contains("multiline") !== multiline) {
    // The arrow shifts the text, which changes its width: measure again.
    card.classList.toggle("multiline", multiline);
    full = t.scrollHeight;
    multiline = full > oneLine + 2;
    card.classList.toggle("multiline", multiline);
  }
  const folded = multiline && !!card?.classList.contains("collapsed") && document.activeElement !== t;
  t.style.height = Math.ceil(folded ? oneLine : full) + "px";

  // While folded, a one-line preview ending in "…" covers the text box.
  card?.classList.toggle("folded", folded);
  const preview = card?.querySelector<HTMLElement>(".fold-preview");
  if (preview && folded) {
    const nl = t.value.indexOf("\n");
    const first = nl < 0 ? t.value : t.value.slice(0, nl);
    const more = nl >= 0 && t.value.slice(nl).trim() !== "";
    // If the first line is too long for the width, CSS cuts it with "…" too.
    preview.textContent = more ? first.replace(/\s+$/, "") + "…" : first;
  }
}

export class NotesView {
  private list = $<HTMLElement>("list");
  private palette = $<HTMLElement>("palette");
  private sortable: Sortable;
  private paletteFor: string | null = null;
  filter = "";

  constructor(
    private store: NoteStore,
    private onDelete: (id: string) => void,
    private onDone: () => void,
  ) {
    this.sortable = Sortable.create(this.list, {
      handle: ".handle",
      animation: 150,
      // WebView2 doesn't deliver native HTML5 drag events reliably inside Tauri,
      // so let Sortable drive the drag with pointer events instead.
      forceFallback: true,
      fallbackClass: "drag-clone",
      fallbackTolerance: 3,
      ghostClass: "ghost",
      chosenClass: "chosen",
      onEnd: () => {
        const ids = [...this.list.querySelectorAll<HTMLElement>(".note")].map((el) => el.dataset.id!);
        store.reorder(ids);
      },
    });

    this.buildPalette();
    this.list.addEventListener("input", (e) => this.onInput(e));
    this.list.addEventListener("click", (e) => this.onClick(e));
    this.list.addEventListener("change", (e) => this.onDateChange(e));
    this.list.addEventListener("focusout", (e) => this.onFocusOut(e));
    // Clicking a card's empty area starts editing its text, instead of
    // leaving the card itself "selected" with no way to type.
    // Tab indents inside the note instead of moving focus to the next button.
    this.list.addEventListener("keydown", (e) => {
      if (!(e.target instanceof HTMLTextAreaElement) || e.isComposing) return;
      // Enter = done; Shift+Enter = new line (textarea default).
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        this.onDone();
        return;
      }
      if (e.key !== "Tab") return;
      e.preventDefault();
      if (e.shiftKey) outdentLine(e.target);
      // execCommand keeps Ctrl+Z working and fires the normal "input" event.
      else document.execCommand("insertText", false, "\t");
    });
    // The fold button shouldn't leave the card "selected": don't let pressing it take the focus.
    this.list.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest(".b-fold")) e.preventDefault();
    });
    // A folded note opens fully while you edit it, and folds back afterwards.
    this.list.addEventListener("focusin", (e) => {
      if (e.target instanceof HTMLTextAreaElement) fitText(e.target);
    });
    this.list.addEventListener("focusout", (e) => {
      const t = e.target;
      if (t instanceof HTMLTextAreaElement) setTimeout(() => t.isConnected && fitText(t));
    });
    this.list.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      const card = t.closest<HTMLElement>(".note");
      if (!card || t.closest("textarea, button, input, .handle")) return;
      e.preventDefault();
      this.focusNote(card.dataset.id!);
    });
    document.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest("#palette") && !t.closest(".b-color")) this.closePalette();
    });
    window.addEventListener("resize", () =>
      this.list.querySelectorAll("textarea").forEach((t) => fitText(t)),
    );
  }

  // ---- Rendering ---------------------------------------------------------

  render() {
    // Keep the cursor where it was across a redraw.
    const active = document.activeElement as HTMLElement | null;
    const activeCard = active?.closest<HTMLElement>(".note");
    const focusId = activeCard?.dataset.id;
    const inText = active instanceof HTMLTextAreaElement;
    const sel = inText ? [active.selectionStart, active.selectionEnd] : null;

    const q = normalize(this.filter.trim());
    const visible = q ? this.store.notes.filter((n) => normalize(n.text).includes(q)) : this.store.notes;

    this.list.replaceChildren(...visible.map((n) => this.card(n)));
    this.list.querySelectorAll("textarea").forEach((t) => fitText(t));
    this.sortable.option("disabled", !!q);

    $("empty").hidden = this.store.notes.length > 0;

    if (focusId) {
      const card = this.cardEl(focusId);
      if (card && inText && sel) {
        const t = card.querySelector("textarea")!;
        t.focus();
        t.setSelectionRange(sel[0], sel[1]);
      } else card?.focus();
    }
  }

  private card(n: Note): HTMLElement {
    const el = document.createElement("article");
    el.className = "note" + (n.pinned ? " pinned" : "") + (n.collapsed ? " collapsed" : "") + (n.date ? " has-date" : "");
    el.dataset.id = n.id;
    el.dataset.color = n.color;
    el.tabIndex = 0;

    const text = document.createElement("textarea");
    text.rows = 1;
    text.value = n.text;
    text.placeholder = "Escribe una nota…";
    text.spellcheck = true;

    // Right side of the first line: always the same buttons in the same spots
    // (color, pin, date, delete), so nothing moves between notes. Idle, only a
    // pinned note's pin and a set date show; the rest appears on hover.
    let dateBtn: string;
    if (n.date) {
      const today = todayISO();
      const cls = n.date < today ? "past" : n.date === today ? "today" : "";
      dateBtn = `<button class="b-date has-date ${cls}" aria-label="Cambiar fecha">${formatDate(n.date)}</button>`;
    } else {
      dateBtn = `<button class="b-date" aria-label="Poner fecha">${ICONS.calendar}</button>`;
    }
    const side = document.createElement("div");
    side.className = "note-side";
    side.innerHTML = `
      <button class="b-color" aria-label="Color">${ICONS.palette}</button>
      <button class="b-pin ${n.pinned ? "on" : ""}" aria-label="${n.pinned ? "Desfijar" : "Fijar arriba"}">${ICONS.pin}</button>
      ${dateBtn}
      <button class="b-del" aria-label="Borrar (Ctrl+Supr)">${ICONS.trash}</button>
      <input class="date-input" type="date" tabindex="-1" value="${n.date ?? ""}" />`;

    const handle = document.createElement("span");
    handle.className = "handle";
    handle.setAttribute("aria-label", "Arrastrar para ordenar");
    handle.innerHTML = ICONS.grip;

    // Fold / unfold arrow, left of the text, always shown on notes with more than one line.
    const fold = document.createElement("button");
    fold.className = "b-fold";
    fold.setAttribute("aria-label", n.collapsed ? "Mostrar todo" : "Mostrar solo la primera línea");
    fold.innerHTML = n.collapsed ? ICONS.chevronRight : ICONS.chevronDown;

    const preview = document.createElement("div");
    preview.className = "fold-preview";

    const body = document.createElement("div");
    body.className = "note-body";
    body.append(text, preview);

    el.append(handle, fold, body, side);
    return el;
  }

  cardEl(id: string) {
    return this.list.querySelector<HTMLElement>(`.note[data-id="${CSS.escape(id)}"]`);
  }

  focusNote(id: string) {
    const t = this.cardEl(id)?.querySelector("textarea");
    if (t) {
      t.focus();
      t.setSelectionRange(t.value.length, t.value.length);
      t.scrollIntoView({ block: "nearest" });
    }
  }

  // ---- Events ------------------------------------------------------------

  private idOf(e: Event) {
    return (e.target as HTMLElement).closest<HTMLElement>(".note")?.dataset.id;
  }

  private onInput(e: Event) {
    const t = e.target;
    if (!(t instanceof HTMLTextAreaElement)) return;
    fitText(t);
    const id = this.idOf(e);
    if (id) this.store.setText(id, t.value);
  }

  private onClick(e: Event) {
    const btn = (e.target as HTMLElement).closest("button");
    const id = this.idOf(e);
    if (!btn || !id) return;
    if (btn.classList.contains("b-fold")) {
      this.store.toggleCollapsed(id);
      // Folding while editing also ends the edit, so the fold is visible.
      if (this.cardEl(id)?.contains(document.activeElement)) this.onDone();
    }
    else if (btn.classList.contains("b-del")) this.onDelete(id);
    else if (btn.classList.contains("b-pin")) this.store.togglePin(id);
    else if (btn.classList.contains("b-color")) this.togglePalette(id, btn);
    else if (btn.classList.contains("b-date")) {
      const input = this.cardEl(id)?.querySelector<HTMLInputElement>(".date-input");
      try {
        input?.showPicker();
      } catch {
        input?.focus();
      }
    }
  }

  private onDateChange(e: Event) {
    const t = e.target as HTMLInputElement;
    const id = this.idOf(e);
    if (id && t.classList.contains("date-input")) this.store.setDate(id, t.value);
  }

  /** A note left empty is removed once focus leaves it. */
  private onFocusOut(e: FocusEvent) {
    const id = this.idOf(e);
    if (!id) return;
    setTimeout(() => {
      const card = this.cardEl(id);
      const note = this.store.get(id);
      if (!note || note.text.trim() !== "" || note.date || note.color !== "none") return;
      if (card?.contains(document.activeElement) || this.paletteFor === id) return;
      this.store.remove(id);
    }, 150);
  }

  // ---- Color palette ------------------------------------------------------

  private buildPalette() {
    for (const c of COLORS) {
      const b = document.createElement("button");
      b.className = "swatch";
      b.dataset.color = c;
      b.setAttribute("aria-label", COLOR_LABEL[c]);
      b.addEventListener("click", () => {
        if (this.paletteFor) this.store.setColor(this.paletteFor, c);
        this.closePalette();
      });
      this.palette.append(b);
    }
  }

  private togglePalette(id: string, anchor: HTMLElement) {
    if (this.paletteFor === id) return this.closePalette();
    this.paletteFor = id;
    const current = this.store.get(id)?.color;
    this.palette.querySelectorAll<HTMLElement>(".swatch").forEach((s) =>
      s.classList.toggle("selected", s.dataset.color === current),
    );
    this.palette.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = this.palette.offsetWidth;
    const h = this.palette.offsetHeight;
    const left = Math.max(6, Math.min(r.right - w, window.innerWidth - w - 6));
    const top = r.bottom + 6 + h > window.innerHeight ? r.top - h - 6 : r.bottom + 6;
    this.palette.style.left = left + "px";
    this.palette.style.top = top + "px";
  }

  closePalette() {
    if (this.palette.hidden) return false;
    this.palette.hidden = true;
    this.paletteFor = null;
    return true;
  }
}
