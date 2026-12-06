import { describeCount, expiresAt, type NoteStore } from "./notes";
import { isGroup, type Note } from "./storage";
import { ICONS } from "./ui";
import { confirmDialog } from "./confirm";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** "hoy, 18:40" · "ayer, 09:15" · "24 oct, 10:00" · "24/10/25, 10:00" */
function formatDeleted(iso: string) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / DAY_MS);
  let day: string;
  if (days === 0) day = "hoy";
  else if (days === 1) day = "ayer";
  else if (d.getFullYear() === new Date().getFullYear())
    day = d.toLocaleDateString("es", { day: "numeric", month: "short" }).replace(".", "");
  else day = d.toLocaleDateString("es", { day: "numeric", month: "numeric", year: "2-digit" });
  return `${day}, ${time}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** "en 30 días" · "en 1 día" · "en 5 h" · "en menos de 1 h" */
function formatRemaining(ms: number) {
  if (ms >= DAY_MS) {
    const days = Math.ceil(ms / DAY_MS);
    return `en ${days} ${days === 1 ? "día" : "días"}`;
  }
  if (ms >= HOUR_MS) return `en ${Math.ceil(ms / HOUR_MS)} h`;
  return "en menos de 1 h";
}

/**
 * The trash: deleted notes, newest first, each with when it was deleted and
 * how long it has left. Restore puts it back; the bin removes it for good
 * (after asking in a dialog).
 */
export class TrashView {
  private list = $<HTMLElement>("trash-list");
  private emptyBtn = $<HTMLButtonElement>("trash-empty");

  constructor(private store: NoteStore) {
    $("trash-back").innerHTML = ICONS.arrowLeft;
    this.emptyBtn.addEventListener("click", () => void this.askEmpty());
    this.list.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest("button");
      const id = btn?.closest<HTMLElement>(".trash-item")?.dataset.id;
      if (!btn || !id) return;
      if (btn.classList.contains("t-restore")) this.store.restore(id);
      else if (btn.classList.contains("t-purge")) void this.askPurge(id);
    });
  }

  private async askPurge(id: string) {
    const entry = this.store.trash.find((n) => n.id === id);
    if (!entry) return;
    let yes: boolean;
    if (isGroup(entry)) {
      const inside = describeCount(this.store.trashedDescendants(entry));
      yes = await confirmDialog({
        title: "¿Eliminar este grupo para siempre?",
        text: entry.text.trim() || "Grupo sin título",
        hint: inside
          ? `Se eliminará junto con lo que tiene dentro (${inside}). No se podrá recuperar.`
          : "No se podrá recuperar.",
        yes: "Eliminar",
      });
    } else {
      yes = await confirmDialog({
        title: "¿Eliminar esta nota para siempre?",
        text: oneLine(entry.text) || "(nota vacía)",
        hint: "No se podrá recuperar.",
        yes: "Eliminar",
      });
    }
    if (yes) this.store.purge(id);
  }

  private async askEmpty() {
    const groups = this.store.trash.filter(isGroup).length;
    const notes = this.store.trash.length - groups;
    if (groups + notes === 0) return;
    const parts = [
      notes ? plural(notes, "1 nota", `${notes} notas`) : "",
      groups ? plural(groups, "1 grupo", `${groups} grupos`) : "",
    ].filter(Boolean);
    const one = groups + notes === 1;
    const yes = await confirmDialog({
      title: "¿Vaciar la papelera?",
      hint: `Se ${one ? "eliminará" : "eliminarán"} para siempre ${parts.join(" y ")}. No se ${one ? "podrá" : "podrán"} recuperar.`,
      yes: "Vaciar todo",
    });
    if (yes) this.store.emptyTrash();
  }

  render() {
    const entries = this.store.trashEntries();
    const now = Date.now();
    $("trash-count").textContent = entries.length ? `(${entries.length})` : "";
    this.emptyBtn.hidden = entries.length === 0;
    $("trash-none").hidden = entries.length > 0;
    this.list.replaceChildren(...entries.map((n) => this.item(n, now)));
  }

  private item(n: Note, now: number): HTMLElement {
    const el = document.createElement("article");
    el.className = "trash-item" + (isGroup(n) ? " trash-group" : "");
    el.dataset.id = n.id;
    el.dataset.color = n.color;

    const text = document.createElement("div");
    text.className = "trash-text";
    if (isGroup(n)) {
      // A group: its title, then what's right inside it, one per line (groups with their icon).
      const children = this.store.trashedChildren(n);
      const title = document.createElement("div");
      title.className = "trash-group-title";
      title.innerHTML = ICONS.folder;
      title.append(` ${n.text.trim() || "Grupo sin título"}`);
      const count = document.createElement("span");
      count.className = "trash-group-count";
      count.textContent = describeCount(this.store.trashedDescendants(n)) || "vacío";
      title.append(count);
      text.append(title);
      for (const c of children.slice(0, 3)) {
        const line = document.createElement("div");
        line.className = "trash-group-note";
        if (isGroup(c)) line.innerHTML = ICONS.folder;
        line.append(isGroup(c) ? ` ${oneLine(c.text) || "Grupo sin título"}` : oneLine(c.text));
        text.append(line);
      }
    } else text.textContent = n.text;

    const left = expiresAt(n) - now;
    const meta = document.createElement("div");
    meta.className = "trash-meta";
    meta.innerHTML = `
      <span>Borrada ${formatDeleted(n.deleted!)}</span>
      <span class="trash-left ${left < 3 * DAY_MS ? "soon" : ""}">Se elimina ${formatRemaining(left)}</span>`;

    const actions = document.createElement("div");
    actions.className = "trash-actions";
    actions.innerHTML = `
      <button class="t-restore">${ICONS.restore} Restaurar</button>
      <button class="t-purge" aria-label="Eliminar para siempre">${ICONS.trash}</button>`;

    const foot = document.createElement("div");
    foot.className = "trash-foot";
    foot.append(meta, actions);

    el.append(text, foot);
    return el;
  }
}
