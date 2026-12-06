const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export interface ConfirmOptions {
  title: string;
  /** Shown in a grey box, cut to one line with "…" (e.g. the note's text). */
  text?: string;
  /** Small line under the text. */
  hint?: string;
  /** Label of the red button. */
  yes: string;
}

let answer: ((yes: boolean) => void) | null = null;

/** Whether the question is on screen. */
export const confirmOpen = () => answer !== null;

/**
 * Asks a question in a dialog centred on the window. Resolves true for the red
 * button (or Enter on it), false for "Cancelar", Esc or a click outside.
 */
export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  answer?.(false);
  $("confirm-title").textContent = opts.title;
  const text = $("confirm-text");
  text.textContent = opts.text ?? "";
  text.hidden = !opts.text;
  const hint = $("confirm-hint");
  hint.textContent = opts.hint ?? "";
  hint.hidden = !opts.hint;
  $("confirm-yes").textContent = opts.yes;

  const before = document.activeElement as HTMLElement | null;
  $("confirm").hidden = false;
  $("confirm-yes").focus();
  return new Promise((resolve) => {
    answer = (yes) => {
      answer = null;
      $("confirm").hidden = true;
      if (before?.isConnected) before.focus();
      resolve(yes);
    };
  });
}

$("confirm-yes").addEventListener("click", () => answer?.(true));
$("confirm-no").addEventListener("click", () => answer?.(false));
$("confirm").addEventListener("pointerdown", (e) => {
  if (e.target === e.currentTarget) answer?.(false);
});

// While the question is up, it gets the keys first and nothing else reacts:
// Esc cancels, Enter presses the focused button, Tab moves between the two.
window.addEventListener(
  "keydown",
  (e) => {
    if (!answer) return;
    e.stopPropagation();
    if (e.key === "Escape" || e.key === "Enter") {
      e.preventDefault();
      answer(e.key === "Enter" && document.activeElement !== $("confirm-no"));
    } else if (e.key !== "Tab") e.preventDefault();
  },
  true,
);
