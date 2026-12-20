/**
 * DG-327 step 1b (owner decision 2026-11-10: a design draft is edited on its own page in
 * Personal; the Design area stays read only): what the theme and story design editors draw when
 * they sit on a draft's document page instead of in the Design area.
 *
 * The page's editing session (`managedEditing()`) holds the draft's text, saves it (autosave,
 * If-Match, the conflict and save-problem banners) and says how the save stands. The editors
 * read that text through the same readers the Design area uses for published designs
 * (`themeLayerOf`, `storyModelOf`), so a draft draws exactly as its published version will.
 *
 * Each editor writes a change into the text as one span splice of its own: the theme editor
 * through `theme-edit.mjs` (step 2), the story design editor through `story-design-text.mjs`
 * (step 3), the document design editor through `document-design-text.mjs` (DG-328).
 */
import type { ReactNode } from "react";
import { parse } from "yaml";
import type { SaveStatus } from "../managed/editing/managed-editing";
import type {
  DocumentDesignSummary,
  StoryDesignSummary,
} from "./design-fixtures";
import type { ThemeLayer } from "./design-model";
import { documentOverridesOf } from "./document-design-text.mjs";
import {
  documentLookOf,
  documentSettingsOf,
  humanize,
  storyModelOf,
  themeLayerOf,
} from "./design-source";

/** A draft's text as the page's editing session holds it. */
export interface DesignDraftSource {
  /** The draft's current text (what the source editor shows, saved or not). */
  text: string;
  /** Replaces the text: the page's `markdownTextActions.setText`, so autosave applies. */
  apply: (text: string) => void;
  /** How the page's save stands. */
  status: SaveStatus["kind"];
  /**
   * DG-328: the draft's document id, for the requests that belong to this draft (the theme
   * artwork upload, `POST /api/v1/documents/{documentId}/theme-artwork`). Absent while the page
   * has not read its document yet, and in the prototype.
   */
  documentId?: string;
  /**
   * The editor changes the draft here: the page's Form, for a person who may change it. The
   * editors still draw no editing control on a phone (§6), and say why.
   */
  editable: boolean;
  /** The person may change the draft (on the page's Form); in the page to read they may not yet. */
  mayEdit: boolean;
  /**
   * DG-327 step 3: opens the page's Source with the cursor at `at` (1-based), for a change the
   * Form cannot write (a part shared through an anchor, a hidden part, a text that does not
   * parse). Absent where no Source exists.
   */
  reveal?: (at: { line: number; col: number }) => void;
  /** Edit is on with Source chosen: the editor reads only, beside the text. */
  inSource?: boolean;
  /**
   * DG-608 (C6): the draft's real samples for the schemes the preview shows (a theme draft's
   * page draws them under the instant stand-in). Absent in the prototype.
   */
  samples?: (scheme: "light" | "dark" | "both") => ReactNode;
  /**
   * DG-629: of a theme draft copied as a new theme, the text of the publication it was copied
   * from (the document's `copiedFromPublicationId`), so changed colours are marked against it as
   * a next version's are against its published version. Absent for any other draft, and when the
   * person may not read that publication (nothing is marked then, and nothing is said).
   */
  sourceText?: string;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const words = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

/**
 * The themes the editor resolves against, with the draft's layer in place of the published
 * layer of the same name (or added, for a theme not published yet). `null` when the text is no
 * theme (mid-typing, say): the caller keeps what it drew last.
 */
export function themesWithDraft(
  themes: readonly ThemeLayer[],
  text: string,
  fallbackLabel: string,
): { themes: ThemeLayer[]; layer: ThemeLayer } | null {
  const layer = themeLayerOf(text, fallbackLabel);
  if (!layer) return null;
  const published = themes.find((theme) => theme.name === layer.name);
  // A draft keeps its published label when its text names none.
  const drawn =
    published && layer.label === fallbackLabel && published.label
      ? { ...layer, label: published.label }
      : layer;
  return {
    themes: published
      ? themes.map((theme) => (theme === published ? drawn : theme))
      : [...themes, drawn],
    layer: drawn,
  };
}

/**
 * DG-629: what a copied theme draft compares with: the published themes with the copied source's
 * layer under the copy's own name `name` (replacing a published layer of that name, or added), so
 * "Changed in this draft" and "was" read against the source. `null` when the source text is no
 * theme.
 */
export function copiedBaseline(
  themes: readonly ThemeLayer[],
  sourceText: string,
  name: string,
): ThemeLayer[] | null {
  const source = themeLayerOf(sourceText, name);
  if (!source) return null;
  const layer = { ...source, name };
  return themes.some((theme) => theme.name === name)
    ? themes.map((theme) => (theme.name === name ? layer : theme))
    : [...themes, layer];
}

/**
 * A story design draft as the editor's summary: its model from its text, its versions those of
 * the published design of the same name (none for a design not published yet). `null` when the
 * text is no story design.
 */
export function storyDesignOfDraft(
  designs: readonly StoryDesignSummary[],
  text: string,
  fallbackLabel: string,
): StoryDesignSummary | null {
  let manifest: Record<string, unknown>;
  try {
    manifest = record(parse(text));
  } catch {
    return null;
  }
  const name = words(manifest.template);
  if (!name) return null;
  const published = designs.find((design) => design.name === name);
  return {
    name,
    label:
      words(manifest.label) ??
      published?.label ??
      (fallbackLabel === name ? humanize(name) : fallbackLabel),
    version: words(manifest.version) ?? published?.version ?? "1.0.0",
    theme: words(manifest.theme) ?? published?.theme ?? "base",
    isDefault: false,
    versions: published?.versions ?? [],
    model: storyModelOf(manifest),
  };
}

/**
 * DG-328: a document design draft as the document design editor draws it: its pages and zones
 * (`documentLookOf`, as the Design area reads a published one), its overrides and settings, its
 * name and label (else the published one's, else the page's title). `null` when the text is no
 * document design (mid-typing, say): the caller keeps what it drew last.
 */
export function documentDesignOfDraft(
  designs: readonly DocumentDesignSummary[],
  text: string,
  fallbackLabel: string,
): DocumentDesignSummary | null {
  let manifest: Record<string, unknown>;
  try {
    manifest = record(parse(text));
  } catch {
    return null;
  }
  const name = words(manifest.design);
  if (!name) return null;
  const published = designs.find((design) => design.name === name);
  return {
    name,
    label:
      words(manifest.label) ??
      published?.label ??
      (fallbackLabel === name ? humanize(name) : fallbackLabel),
    version: words(manifest.version) ?? published?.version ?? "1.0.0",
    theme: words(manifest.theme) ?? published?.theme ?? "corporate",
    isDefault: false,
    settings: documentSettingsOf(manifest),
    look: documentLookOf(manifest),
    overrides: documentOverridesOf(manifest),
  };
}
