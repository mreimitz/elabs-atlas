/**
 * Where focus goes when the control that held it is gone (a recovery choice's buttons, a
 * message's Undo): the outline's row, else a section's panel heading or the map, else the studio
 * itself, so focus never falls to the page. Shared by the section studio and the studio's
 * messages; it imports nothing of the studio, so either can use it.
 */

/** An outline row: the brand Tree's item, keyed by its scene or section id. */
export const OUTLINE_ROW = '[role="treeitem"][data-tree-id]';

const OUTLINE = '[data-slot="studio-outline"]';
const STUDIO = '[data-slot="story-studio"]';

/**
 * Focuses the first of `ids` that has an outline row, else the outline's tab stop (its current
 * row). Returns false when no outline or no row is on the page (a phone showing the map).
 */
function focusRowNow(ids: readonly (string | null)[]): boolean {
  const root = document.querySelector(OUTLINE);
  if (!root) return false;
  for (const id of ids) {
    const row = id
      ? root.querySelector<HTMLElement>(
          `${OUTLINE_ROW}[data-tree-id="${CSS.escape(id)}"]`,
        )
      : null;
    if (row) {
      row.focus();
      return true;
    }
  }
  const current = root.querySelector<HTMLElement>(
    `${OUTLINE_ROW}[tabindex="0"]`,
  );
  current?.focus();
  return !!current;
}

/**
 * Places focus in the studio at once: the outline's row (the first of `ids`, else its current
 * row), else a section's panel heading, else the map's tab stop, else the studio region itself,
 * made focusable only while it holds focus (no ring: it is a place to stand, not a control).
 */
export function placeStudioFocus(...ids: (string | null)[]): void {
  if (focusRowNow(ids)) return;
  const other = document.querySelector<HTMLElement>(
    `[data-slot="section-instance"], ${STUDIO} [data-slot="studio-map"] [tabindex="0"]`,
  );
  if (other) {
    other.focus();
    return;
  }
  const studio = document.querySelector<HTMLElement>(STUDIO);
  if (!studio) return;
  if (!studio.hasAttribute("tabindex")) {
    studio.tabIndex = -1;
    studio.addEventListener("blur", () => studio.removeAttribute("tabindex"), {
      once: true,
    });
  }
  studio.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
}

/** As `placeStudioFocus`, once the change has drawn. */
export function returnStudioFocus(...ids: (string | null)[]): void {
  requestAnimationFrame(() => placeStudioFocus(...ids));
}
