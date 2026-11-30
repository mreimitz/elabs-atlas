/** Issue shape and codes. Compatible with ui SpecPlaygroundError { path, code, message }. React-free. */
import type { SourceRange } from "./source-map";

// P4: library gap — ui SpecIssueSeverity has no "info"; this app widens it (story and expansion notices).
export type ArchIssueSeverity = "error" | "warning" | "info";

export const ISSUE_SEVERITY = {
  "yaml-syntax": "error",
  "yaml-duplicate-key": "error",
  "yaml-warning": "warning",
  "not-a-diagram": "error",
  "unsupported-version": "error",
  "unknown-prop": "warning",
  "wrong-type": "error",
  "not-in-enum": "error",
  "missing-prop": "error",
  "out-of-range": "error",
  "bad-id": "error",
  "ambiguous-entry": "error",
  "parent-conflict": "error",
  "bad-flow": "error",
  "duplicate-id": "error",
  "unknown-parent": "error",
  "parent-not-zone": "error",
  "parent-cycle": "error",
  "external-in-zone": "warning",
  "missing-owner": "warning",
  "position-without-manual": "error",
  "unknown-endpoint": "error",
  "duplicate-step": "warning",
  "self-flow": "warning", // DG-286: a flow whose two ends are the same element
  "duplicate-flow": "warning", // DG-286: a second flow between the same two ends
  "unknown-story-target": "error",
  "invalid-layout": "error",
  "invalid-visual": "error",
  "invalid-style": "error",
  "ambiguous-story-target": "error",
  "story-autoplay-reserved": "info",
  "unknown-class": "warning",
  "unknown-icon": "warning",
  "unknown-art": "warning",
  "unknown-provider": "warning",
  "unknown-note-target": "error",
  // DG-26
  "bad-ref": "error",
  "ref-missing": "error",
  "ref-invalid": "error",
  "ref-cycle": "error",
  "ref-depth": "error",
  "inner-flow": "warning",
  "expand-not-diagram": "warning",
  "expand-ignored": "info",
  "expand-limit": "warning",
  // end DG-26
  // DG-91
  "not-for-kind": "error",
  "kind-not-implemented": "warning",
  // end DG-91
  // DG-92 — sequence diagrams (docs/dialect-v2.md §7.6)
  "bad-message": "error",
  "self-message": "error",
  "unknown-participant": "error",
  "unknown-message": "error",
  "fragment-range": "error",
  "fragment-nesting": "error",
  "bad-fragment": "error",
  "bad-note": "error",
  // end DG-92
  // DG-93 — marketecture diagrams (docs/dialect-v2.md §8.6)
  "bad-region": "error",
  "bad-tile": "warning",
  "bad-arrow": "error",
  "misplaced-item": "error",
  "bad-span": "warning", // DG-121: a span wider than its grid's row (drawn clamped)
  "empty-marketecture": "warning", // DG-426: no region to draw (the sheet would be empty)
  // end DG-93
  // DG-94 — process diagrams (docs/dialect-v2.md §9.6)
  "bad-step": "error",
  "bad-next": "error",
  "bad-annotation": "error",
  "unknown-lane": "error",
  "unknown-phase": "error",
  "decision-branches": "warning",
  "terminal-flow": "warning",
  // DG-116: `expand` on a process lane (a lane only opens its diagram). It replaces P4d's
  // `expand-kind`: a subprocess naming another kind now draws it in a frame.
  "expand-lane": "warning",
  // end DG-94
  // DG-96 — tree diagrams
  "bad-node": "error",
  "bad-cross": "error",
  "redundant-cross": "warning",
  "direction-ignored": "info", // DG-96 T3: a radial tree keeps the authored axis for Tidy
  // end DG-96
  // DG-95 — entity-relationship diagrams
  "bad-column": "error",
  "duplicate-column": "error",
  "bad-relation": "error",
  "unknown-entity": "error",
  "unknown-column": "error",
  "unknown-schema": "error",
  "not-for-element": "error",
  "bad-hint": "error", // DG-354: a pack may report it otherwise (aliases.ts)
  "center-ignored": "warning",
  "data-island-related": "warning",
  // end DG-95
  "direction-with-flow": "warning", // DG-122: a zone writes both flow and direction (flow wins)
  "docs-section-link": "warning", // DG-147: a `ws/` docs value that names no document section
  "link-target": "warning", // DG-286: a `links` item whose target opens nothing
  // DG-174 — illustration diagrams (docs/dialect-v2.md §14)
  "bad-element": "error",
  "off-grid": "warning",
  "projection-not-implemented": "error",
  "too-many-subjects": "error",
  "arrow-not-drawn": "warning", // the compile: an arrow between overlapping shapes has no room
  // end DG-174
  // DG-183 — a free-drawn illustration (docs/dialect-v2.md §14.9)
  "bad-svg": "error",
  "unknown-part": "error",
  // end DG-183
  "bad-figure": "error", // DG-472: a figure model's finding (docs/dialect-v2.md §16)
} as const satisfies Record<string, ArchIssueSeverity>;

export type ArchIssueCode = keyof typeof ISSUE_SEVERITY;

/** Codes whose range is the mapping key, not the value. */
export const KEY_ANCHORED: ReadonlySet<ArchIssueCode> = new Set([
  "unknown-prop",
  "position-without-manual",
  "expand-not-diagram", // DG-26
  "expand-lane", // DG-116
  "not-for-kind", // DG-91
  "bad-fragment", // DG-92: a wrong operand key; its suggestion is the key to write
  "bad-region", // DG-93: a key that belongs to another region type
  "bad-tile", // DG-93: a key that belongs to another tile size
  "bad-step", // DG-94: a key that belongs to another step type
  "not-for-element", // DG-95: `hints:` on a schema, column or relation
  "bad-hint", // DG-95: a key a `hints:` mapping does not have
  "direction-with-flow", // DG-122: the ignored `direction` key
  "bad-element", // DG-174: a key that belongs to another element type
]);

export interface ArchIssue {
  path: string;
  code: ArchIssueCode;
  message: string;
  severity: ArchIssueSeverity;
  range?: SourceRange;
  /** DG-24: a replacement value for the key at `path` (the nearest icon name). */
  suggestion?: string;
  /**
   * DG-183: where inside the string value at `path` the problem is (an offset into the value's
   * text), so a refused drawing points at its line in a `|` block.
   */
  valueOffset?: number;
}

export function issue(
  code: ArchIssueCode,
  path: string,
  message: string,
): ArchIssue {
  return { path, code, message, severity: ISSUE_SEVERITY[code] };
}

export function isArchIssueCode(code: string): code is ArchIssueCode {
  return Object.hasOwn(ISSUE_SEVERITY, code);
}
