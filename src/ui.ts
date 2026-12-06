import Sortable from "sortablejs";
import { COLORS, isGroup, type Color, type Note } from "./storage";
import type { NoteStore, Placement } from "./notes";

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
  restore: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  arrowLeft: svg('<path d="M19 12H5M12 19l-7-7 7-7"/>'),
  note: svg('<path d="M15 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M15 3v5h5"/>'),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  power: svg('<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>'),
};

const COLOR_LABEL: Record<Color, string> = {
  none: "Sin color",
  yellow: "Amarillo",
  orange: "Naranja",
  coral: "Coral",
  red: "Rojo",
  pink: "Rosa",
  purple: "Morado",
  indigo: "Índigo",
  blue: "Azul",
  cyan: "Cian",
  teal: "Turquesa",
  mint: "Menta",
  green: "Verde",
  lime: "Lima",
  brown: "Marrón",
  gray: "Gris",
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function normalize(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Where `q` (already normalized) appears in `text`, as [start, end) ranges of
 * the original text. Like the search itself, it ignores case and accents:
 * "cam" finds "Cámara" and highlights "Cám".
 */
export function findMatches(text: string, q: string): [number, number][] {
  if (!q) return [];
  // The normalized text, and for each of its characters where it came from.
  let flat = "";
  const from: number[] = [];
  const starts: number[] = [];
  for (let i = 0; i < text.length; ) {
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    const n = normalize(ch);
    starts.push(i);
    flat += n;
    for (let k = 0; k < n.length; k++) from.push(i);
    i += ch.length;
  }
  const charEnd = (i: number) => i + String.fromCodePoint(text.codePointAt(i)!).length;
  const out: [number, number][] = [];
  for (let j = flat.indexOf(q); j >= 0; j = flat.indexOf(q, j + q.length)) {
    let end = charEnd(from[j + q.length - 1]);
    // Keep accents written as separate marks together with their letter.
    while (end < text.length && normalize(String.fromCodePoint(text.codePointAt(end)!)) === "") end = charEnd(end);
    out.push([from[j], end]);
  }
  return out;
}

/** Fills a highlight layer: the same text as the editor on top, with the matches marked. */
function paintMatches(layer: HTMLElement, text: string, q: string) {
  const parts: (string | HTMLElement)[] = [];
  let at = 0;
  for (const [start, end] of findMatches(text, q)) {
    if (start > at) parts.push(text.slice(at, start));
    const mark = document.createElement("mark");
    mark.textContent = text.slice(start, end);
    parts.push(mark);
    at = end;
  }
  if (!parts.length) return layer.replaceChildren();
  // A trailing line break needs something after it to take up its line, like in the text box.
  parts.push(text.slice(at) + "​");
  layer.replaceChildren(...parts);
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
  /** One per group on screen: the list of notes inside it. */
  private inner: Sortable[] = [];
  private paletteFor: string | null = null;
  filter = "";
  /** The search as matched (normalized); "" = not searching. */
  private query = "";

  constructor(
    private store: NoteStore,
    private onDelete: (id: string) => void,
    private onDone: () => void,
    /** A group's +: asks what to add inside it (a note or a group). */
    private onAddIn: (groupId: string, anchor: HTMLElement) => void,
  ) {
    this.sortable = this.makeSortable(this.list);

    this.buildPalette();
    this.list.addEventListener("input", (e) => this.onInput(e));
    this.list.addEventListener("click", (e) => this.onClick(e));
    this.list.addEventListener("change", (e) => this.onDateChange(e));
    this.list.addEventListener("focusout", (e) => this.onFocusOut(e));
    // Tab indents inside the note instead of moving focus to the next button.
    this.list.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      const t = e.target;
      // A group's title: wraps like a note's text, but it's one line of text:
      // Enter (with or without Shift) = done, and Tab moves on as usual.
      if (t instanceof HTMLTextAreaElement && t.classList.contains("group-title")) {
        if (e.key === "Enter") {
          e.preventDefault();
          this.onDone();
        }
        return;
      }
      if (!(t instanceof HTMLTextAreaElement)) return;
      // Enter = done; Shift+Enter = new line (textarea default).
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        this.onDone();
        return;
      }
      if (e.key !== "Tab") return;
      e.preventDefault();
      if (e.shiftKey) outdentLine(t);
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
    // Clicking a card's empty area (or a group's header) starts editing its
    // text, instead of leaving it "selected" with no way to type.
    this.list.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      if (t.closest("textarea, input, button, .handle")) return;
      const card = t.closest<HTMLElement>(".note");
      const head = t.closest<HTMLElement>(".group-head");
      const id = card?.dataset.id ?? head?.closest<HTMLElement>(".group")?.dataset.id;
      if (!id) return;
      e.preventDefault();
      this.focusNote(id);
    });
    document.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest("#palette") && !t.closest(".b-color")) this.closePalette();
    });
    window.addEventListener("resize", () =>
      this.list.querySelectorAll("textarea").forEach((t) => fitText(t)),
    );
  }

  /**
   * Drag & drop. The main list holds loose notes and groups; each group holds
   * notes and groups too. They're all one family, so anything moves freely in
   * and out of groups (a group can't go inside itself: Sortable never drops an
   * element into its own contents).
   */
  private makeSortable(el: HTMLElement) {
    return Sortable.create(el, {
      group: "notes",
      handle: ".handle",
      animation: 150,
      // WebView2 doesn't deliver native HTML5 drag events reliably inside Tauri,
      // so let Sortable drive the drag with pointer events instead.
      forceFallback: true,
      fallbackOnBody: true,
      fallbackClass: "drag-clone",
      fallbackTolerance: 3,
      // Nested lists: move into a group only once well over it.
      swapThreshold: 0.65,
      emptyInsertThreshold: 12,
      ghostClass: "ghost",
      chosenClass: "chosen",
      disabled: !!this.filter.trim(),
      onEnd: (e) => {
        // Dropped where it was: nothing to save or redraw.
        if (e.from === e.to && e.oldIndex === e.newIndex) return;
        // Redraw after the click that follows letting go: Sortable swallows that
        // click, and if the list were redrawn first it would never come, so
        // Sortable would swallow the user's next real click instead.
        setTimeout(() => this.store.arrange(this.placements()));
      },
    });
  }

  /** The order and grouping on screen right now, at every depth. */
  private placements(): Placement[] {
    const out: Placement[] = [];
    const walk = (container: Element, group?: string) => {
      for (const el of container.children) {
        const id = (el as HTMLElement).dataset.id;
        if (!id) continue;
        out.push({ id, group });
        if (el.classList.contains("group")) walk(el.querySelector(":scope > .group-notes")!, id);
      }
    };
    walk(this.list);
    return out;
  }

  // ---- Rendering ---------------------------------------------------------

  render() {
    // Keep the cursor where it was across a redraw.
    const active = document.activeElement as HTMLElement | null;
    const focusId = active?.closest<HTMLElement>("[data-id]")?.dataset.id;
    const inText = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement;
    const sel = inText ? [active.selectionStart ?? 0, active.selectionEnd ?? 0] : null;

    const q = normalize(this.filter.trim());
    this.query = q;
    // While searching, everything shows unfolded so the matches can be seen
    // (the folds come back when the search closes).
    this.list.classList.toggle("searching", !!q);
    const matches = (n: Note) => !q || normalize(n.text).includes(q);
    // Empty notes and groups never show while searching (adding one closes the search).
    const blank = (n: Note) => !!q && n.text.trim() === "";

    // A group shows when its title matches (with all it holds) or when something inside does.
    // `all` = an enclosing group's title matched: show everything (except what's empty).
    const build = (n: Note, all: boolean): HTMLElement | null => {
      if (!isGroup(n)) return (all || matches(n)) && !blank(n) ? this.card(n) : null;
      const showAll = all || (matches(n) && !blank(n));
      const children = this.store.childrenOf(n.id);
      const shown = children.map((c) => build(c, showAll)).filter((el) => el !== null);
      if (shown.length) return this.groupCard(n, shown, children);
      return showAll && !blank(n) ? this.groupCard(n, shown, children) : null;
    };
    const items = this.store
      .topLevel()
      .map((n) => build(n, false))
      .filter((el) => el !== null);

    // Keep the list scrolled exactly where it was: while the new cards are
    // sized (they start one line tall) the browser would move it on its own.
    const scrollTop = this.list.scrollTop;
    for (const s of this.inner) s.destroy();
    this.list.replaceChildren(...items);
    this.inner = [...this.list.querySelectorAll<HTMLElement>(".group-notes")].map((el) => this.makeSortable(el));
    this.list.querySelectorAll("textarea").forEach((t) => fitText(t));
    this.list.scrollTop = scrollTop;
    this.sortable.option("disabled", !!q);

    $("empty").hidden = this.store.notes.length > 0;
    $("no-results").hidden = !q || items.length > 0 || this.store.notes.length === 0;

    if (focusId) {
      const el = this.cardEl(focusId);
      const editor = el && this.editorOf(el);
      if (editor && inText && sel) {
        editor.focus();
        editor.setSelectionRange(sel[0], sel[1]);
      } else el?.focus();
    }
  }

  /**
   * The buttons on the right of a note's first line, or of a group's header.
   * Always the same buttons in the same spots, so nothing moves between cards.
   * Idle, only a pinned pin, a set date and a group's + show; the rest on hover.
   */
  private sideButtons(n: Note): HTMLElement {
    let dateBtn: string;
    if (n.date) {
      const today = todayISO();
      const cls = n.date < today ? "past" : n.date === today ? "today" : "";
      dateBtn = `<button class="b-date has-date ${cls}" aria-label="Cambiar fecha">${formatDate(n.date)}</button>`;
    } else {
      dateBtn = `<button class="b-date" aria-label="Poner fecha">${ICONS.calendar}</button>`;
    }
    const group = isGroup(n);
    const side = document.createElement("div");
    side.className = "note-side";
    side.innerHTML = `
      ${group ? `<button class="b-add" aria-label="Añadir nota o grupo dentro">${ICONS.plus}</button>` : ""}
      <button class="b-color" aria-label="Color">${ICONS.palette}</button>
      <button class="b-pin ${n.pinned ? "on" : ""}" aria-label="${n.pinned ? "Desfijar" : "Fijar arriba"}">${ICONS.pin}</button>
      ${dateBtn}
      <button class="b-del" aria-label="${group ? "Borrar grupo" : "Borrar nota"}">${ICONS.trash}</button>
      <input class="date-input" type="date" tabindex="-1" value="${n.date ?? ""}" />`;
    return side;
  }

  private handle(label: string) {
    const handle = document.createElement("span");
    handle.className = "handle";
    handle.setAttribute("aria-label", label);
    handle.innerHTML = ICONS.grip;
    return handle;
  }

  private card(n: Note): HTMLElement {
    const el = document.createElement("article");
    const folded = n.collapsed && !this.query;
    el.className = "note" + (n.pinned ? " pinned" : "") + (folded ? " collapsed" : "") + (n.date ? " has-date" : "");
    el.dataset.id = n.id;
    el.dataset.color = n.color;
    el.tabIndex = 0;

    const text = document.createElement("textarea");
    text.rows = 1;
    text.value = n.text;
    text.placeholder = "Escribe una nota…";
    text.spellcheck = true;

    // Under the (transparent) text box: the same text with the search matches marked.
    const marks = document.createElement("div");
    marks.className = "marks";
    marks.setAttribute("aria-hidden", "true");
    paintMatches(marks, n.text, this.query);

    // Fold / unfold arrow, left of the text, always shown on notes with more than one line.
    const fold = document.createElement("button");
    fold.className = "b-fold";
    fold.setAttribute("aria-label", n.collapsed ? "Mostrar todo" : "Mostrar solo la primera línea");
    fold.innerHTML = n.collapsed ? ICONS.chevronRight : ICONS.chevronDown;

    const preview = document.createElement("div");
    preview.className = "fold-preview";

    const body = document.createElement("div");
    body.className = "note-body";
    body.append(marks, text, preview);

    el.append(this.handle("Arrastrar para ordenar"), fold, body, this.sideButtons(n));
    return el;
  }

  /**
   * A group: a header with its title and buttons, and what it holds below
   * (`shown`: the cards already built, notes and groups). Folded, a row of
   * small colored squares stands in for what's inside (`children`).
   */
  private groupCard(g: Note, shown: HTMLElement[], children: Note[]): HTMLElement {
    const el = document.createElement("section");
    const folded = g.collapsed && !this.query;
    el.className = "group" + (g.pinned ? " pinned" : "") + (folded ? " collapsed" : "") + (g.date ? " has-date" : "");
    el.dataset.id = g.id;
    el.dataset.color = g.color;
    el.tabIndex = 0;

    const fold = document.createElement("button");
    fold.className = "b-fold";
    fold.setAttribute("aria-label", g.collapsed ? "Mostrar el contenido" : "Ocultar el contenido");
    fold.innerHTML = g.collapsed ? ICONS.chevronRight : ICONS.chevronDown;

    // A text box like a note's, so a long title goes on below instead of being cut.
    const title = document.createElement("textarea");
    title.className = "group-title";
    title.rows = 1;
    title.value = g.text;
    title.placeholder = "Título del grupo";
    title.spellcheck = true;

    // The title with the search matches marked, under the (transparent) text box.
    const marks = document.createElement("div");
    marks.className = "marks";
    marks.setAttribute("aria-hidden", "true");
    paintMatches(marks, g.text, this.query);
    const titleBox = document.createElement("div");
    titleBox.className = "group-title-box";
    titleBox.append(marks, title);

    const head = document.createElement("div");
    head.className = "group-head";
    head.append(fold, titleBox, this.sideButtons(g));

    const notes = document.createElement("div");
    notes.className = "group-notes";
    notes.append(...shown);

    // Folded: one small square per item inside, in its color; a group's has a folder tab.
    const minis = document.createElement("div");
    minis.className = "group-minis";
    minis.setAttribute("aria-label", "Mostrar el contenido");
    for (const c of children) {
      const mini = document.createElement("span");
      mini.className = "mini" + (isGroup(c) ? " mini-group" : "");
      mini.dataset.color = c.color;
      const name = c.text.trim().split("\n")[0];
      mini.title = name || (isGroup(c) ? "Grupo sin título" : "(nota vacía)");
      minis.append(mini);
    }

    el.append(this.handle("Arrastrar para ordenar el grupo"), head, notes, minis);
    return el;
  }

  /** A note's or group's card on screen. */
  cardEl(id: string) {
    return this.list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
  }

  /** Where you type: a note's text, or a group's title (not its notes'). */
  private editorOf(el: HTMLElement): HTMLTextAreaElement | null {
    return el.classList.contains("group")
      ? el.querySelector<HTMLTextAreaElement>(":scope > .group-head .group-title")
      : el.querySelector("textarea");
  }

  /** One of the card's own parts (for a group, in its header, not in its notes). */
  private own<T extends HTMLElement>(id: string, selector: string) {
    const el = this.cardEl(id);
    if (!el) return null;
    return el.classList.contains("group")
      ? el.querySelector<T>(`:scope > .group-head ${selector}`)
      : el.querySelector<T>(selector);
  }

  focusNote(id: string) {
    const el = this.cardEl(id);
    const t = el && this.editorOf(el);
    if (t) {
      t.focus();
      t.setSelectionRange(t.value.length, t.value.length);
      t.scrollIntoView({ block: "nearest" });
    }
  }

  // ---- Events ------------------------------------------------------------

  /** The note or group the event happened in (the innermost one). */
  private idOf(e: Event) {
    return (e.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id;
  }

  private onInput(e: Event) {
    const t = e.target;
    const id = this.idOf(e);
    if (!id) return;
    if (!(t instanceof HTMLTextAreaElement)) return;
    // A group's title stays one line of text: a pasted line break becomes a space.
    if (t.classList.contains("group-title") && /[\r\n]/.test(t.value)) {
      const pos = t.selectionStart;
      t.value = t.value.replace(/\r?\n|\r/g, " ");
      t.setSelectionRange(pos, pos);
    }
    fitText(t);
    this.store.setText(id, t.value);
    // Typing doesn't redraw the list: keep the marks in step with the text.
    const marks = t.previousElementSibling;
    if (marks instanceof HTMLElement && marks.classList.contains("marks")) paintMatches(marks, t.value, this.query);
  }

  private onClick(e: Event) {
    // The small squares of a folded group: unfold it.
    const minis = (e.target as HTMLElement).closest(".group-minis");
    const groupId = minis?.closest<HTMLElement>(".group")?.dataset.id;
    if (groupId) return this.store.toggleCollapsed(groupId);

    const btn = (e.target as HTMLElement).closest("button");
    const id = this.idOf(e);
    if (!btn || !id) return;
    if (btn.classList.contains("b-fold")) {
      const editing = this.cardEl(id)?.contains(document.activeElement);
      this.store.toggleCollapsed(id);
      // Folding while editing also ends the edit, so the fold is visible.
      if (editing) this.onDone();
    }
    else if (btn.classList.contains("b-add")) this.onAddIn(id, btn);
    else if (btn.classList.contains("b-del")) this.onDelete(id);
    else if (btn.classList.contains("b-pin")) this.store.togglePin(id);
    else if (btn.classList.contains("b-color")) this.togglePalette(id, btn);
    else if (btn.classList.contains("b-date")) {
      const input = this.own<HTMLInputElement>(id, ".date-input");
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

  /**
   * A note left empty is removed for good (not to the trash) once focus
   * leaves it. Groups stay even without a title, so you can fill them later.
   */
  private onFocusOut(e: FocusEvent) {
    const id = this.idOf(e);
    if (!id) return;
    setTimeout(() => {
      const card = this.cardEl(id);
      const note = this.store.get(id);
      if (!note || isGroup(note) || note.text.trim() !== "" || note.date || note.color !== "none") return;
      if (card?.contains(document.activeElement) || this.paletteFor === id) return;
      this.store.discard(id);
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
