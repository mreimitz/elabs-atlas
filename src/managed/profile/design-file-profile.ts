/**
 * DG-326: a theme's and a document design's file in the content area. A design opened outside
 * Personal (a published one in the Design area) shows its file alone; it has no page of its own.
 *
 * DG-327 step 1b (owner decision 2026-11-10): a theme or story design draft in Personal is
 * edited on its page with the Design area's own editor (`design-draft-page.tsx`): the page to
 * read shows the editor read only, Edit shows it as the Form, and Source shows the draft's YAML
 * beside it. A document design's draft keeps its file until its editor lands (DG-328).
 */
import { lazy } from "react";
import type { ProfileWorkspace } from "./profile-area";

export const THEME_FILE_PROFILE: ProfileWorkspace = Object.freeze({
  Page: null,
  sourceLabel: "Theme file (YAML)",
});

export const DOCUMENT_DESIGN_FILE_PROFILE: ProfileWorkspace = Object.freeze({
  Page: null,
  sourceLabel: "Document design file (YAML)",
});

export const THEME_DRAFT_PROFILE: ProfileWorkspace = Object.freeze({
  Page: lazy(() =>
    import("./design-draft-page").then((module) => ({
      default: module.ThemeDraftPage,
    })),
  ),
  sourceLabel: "Theme file (YAML)",
});

export const STORY_DESIGN_DRAFT_PROFILE: ProfileWorkspace = Object.freeze({
  Page: lazy(() =>
    import("./design-draft-page").then((module) => ({
      default: module.StoryDesignDraftPage,
    })),
  ),
  sourceLabel: "Story design file (YAML)",
});

/** DG-547: a published theme package shows its file alone, as a published theme does. */
export const DESIGN_PACKAGE_FILE_PROFILE: ProfileWorkspace = Object.freeze({
  Page: null,
  sourceLabel: "Theme package file (YAML)",
});

/** DG-547: a theme package's draft: its designs, its version and Submit package. */
export const DESIGN_PACKAGE_DRAFT_PROFILE: ProfileWorkspace = Object.freeze({
  Page: lazy(() =>
    import("./package-draft-page").then((module) => ({
      default: module.PackageDraftPage,
    })),
  ),
  sourceLabel: "Theme package file (YAML)",
});

/** DG-328: a document design draft in Personal, edited with the document design editor. */
export const DOCUMENT_DESIGN_DRAFT_PROFILE: ProfileWorkspace = Object.freeze({
  Page: lazy(() =>
    import("./design-draft-page").then((module) => ({
      default: module.DocumentDesignDraftPage,
    })),
  ),
  sourceLabel: "Document design file (YAML)",
});
