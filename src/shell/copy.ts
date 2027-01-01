/**
 * DG-199: the one copy table. The labels several surfaces share live here, and every surface
 * that shows one reads it from here, so the theme menu, Settings, the menus, the dialogs and the
 * component toolbar cannot drift apart again (RS-16 finding C7). Plain strings, no imports: any
 * module may read it without joining an import cycle.
 *
 * History (owner decisions 2026-10-24), kept so a search for an old label lands here:
 * - The light theme was labelled "Bright"; it is Light everywhere now. Only the label changed:
 *   the stored theme value (for example `light`) is the same, so a saved choice keeps working.
 * - Moving a document to Trash asked "Delete “…”?". A deletion that can be restored from Trash
 *   says Move to Trash; only one that cannot be undone (an empty folder, a catalog entry, a
 *   picture in a document's Media) says Delete.
 * - Asking for review was "Submit for approval…" for everyone, and a component's toolbar said
 *   "Publish". Now someone who asks for review sees Suggest changes…, someone who may approve
 *   their own change sees Publish…, and the other verbs are Publish to Public…, Publish
 *   component… and Published versions.
 * - DG-315 (owner decisions 2026-11-05): that request said "Propose changes…"; it says Suggest
 *   changes… now, and Make a copy says Copy to Personal outside the person's own Personal area.
 */

/** The three theme names: the top bar's theme menu, Settings → Appearance. */
export const THEME_COPY = {
  light: "Light",
  dark: "Dark",
  system: "System",
} as const;

/** A deletion that Trash can undo. */
export const TRASH_COPY = {
  /** The menu entry. */
  menu: "Move to Trash…",
  /** The confirm dialog's title. */
  title: "Move to Trash?",
  /** The confirm dialog's button. */
  confirm: "Move to Trash",
  done: (name: string) => `“${name}” moved to Trash`,
  failed: "It was not moved to Trash.",
  openTrash: "Open Trash",
  // DG-593: what moving a table to the Trash does to the charts that read it.
  checkingCharts: "Checking which charts use this table…",
  chartsUnchecked: "Could not check which charts use this table.",
  /**
   * `names` are the charts the person may open (five are named), `hidden` how many they may not
   * open, `atLeast` that not every use was read. "" when there is no chart.
   */
  charts: (names: readonly string[], hidden: number, atLeast: boolean) => {
    const parts = names.slice(0, 5).map((name) => `“${name}”`);
    const extra = names.length - parts.length;
    const least = atLeast ? "at least " : "";
    if (extra > 0) parts.push(`${least}${extra} more`);
    if (hidden > 0)
      parts.push(
        `${least}${hidden}${parts.length && extra <= 0 ? " more" : ""} that you cannot open`,
      );
    if (!parts.length) return "";
    if (atLeast && extra <= 0 && hidden === 0) parts.push("possibly more");
    const last = parts.pop();
    const list = parts.length ? `${parts.join(", ")} and ${last}` : last;
    return `Charts that read this table will show no rows while it is in the Trash: ${list}.`;
  },
} as const;

/** A deletion nothing undoes. */
export const DELETE_COPY = {
  confirm: "Delete",
} as const;

/** The publishing verbs. */
export const PUBLISH_COPY = {
  /** Asks the document's owner or a folder owner to review the change (DG-315 words). */
  propose: "Suggest changes…",
  proposeTitle: "Suggest changes",
  /** The same request from someone who may approve their own change. */
  publish: "Publish…",
  publishTitle: "Publish",
  /** An own Personal document proposed into a Public folder (DG-128). */
  toPublic: "Publish to Public…",
  toPublicTitle: "Publish to Public",
  /** A component's toolbar button and dialog. */
  component: "Publish component…",
  componentTitle: "Publish component",
  /** The publication history. */
  versions: "Published versions",
  /** The notice once a change is proposed. */
  proposed: "Changes proposed",
} as const;

/** The menu entry and dialog title for proposing a change: Publish… where it may be approved. */
export function proposeCopy(approve: boolean): {
  menu: string;
  title: string;
} {
  return approve
    ? { menu: PUBLISH_COPY.publish, title: PUBLISH_COPY.publishTitle }
    : { menu: PUBLISH_COPY.propose, title: PUBLISH_COPY.proposeTitle };
}
