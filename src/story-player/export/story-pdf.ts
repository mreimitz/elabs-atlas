/**
 * DG-226: a story's PDF from the hosted app. Owner decision 2026-11-20: any route may be
 * exported, and the version exported is the one the person is viewing.
 *
 * Two ways in, both ending in `downloadStoryPdf`:
 * - The top bar's Export menu on a story asks which route (`StoryPdfDialog`), the main route
 *   chosen first.
 * - "Download PDF" beside a route already chosen on the story page (its opening and its route
 *   map) exports that route straight away, with no question.
 *
 * The version: the published story (`publication-live`) sends no revision; the saved draft
 * (`revision-live`, the studio and an author's page) sends its head revision, and the server
 * refuses one that is no longer the head. An approved publication or a pinned older revision
 * is not exported (the server renders only the live publication and the head revision); the
 * dialog says so instead of exporting something else.
 *
 * React-free: the toasts and the file hand-over come in as dependencies, so the flow is tested
 * without a browser (scripts/tests/story-pdf-export.test.mjs).
 */
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";
import type { StoryManifest } from "../manifest";
import type { ManifestView } from "../page/manifest-client";
import type { CreateStoryPdfInput, ManagedClient } from "../../managed/client";

/** The strings, in one place (`conventions/i18n-strings`). */
export const STORY_PDF_LABELS = {
  menuItem: "PDF…",
  download: "Download PDF",
  downloadRoute: (route: string) => `Download ${route} as PDF`,
  dialogTitle: "Export story as PDF",
  dialogDescription:
    "Choose the route to print. Each scene of the route becomes one page.",
  route: "Route",
  mainRoute: "Main route",
  untitled: "Untitled route",
  confirm: "Export PDF",
  published: "Published version",
  draft: "Current saved version",
  version: (name: string) => `Version: ${name}`,
  unsupported:
    "PDF export covers the published version and the current saved version. Open one of them to export.",
  noRoutes: "This story has no route to print yet.",
  loading: "Reading the story's routes…",
  exporting: "Preparing the PDF… this can take a minute.",
  busy: "This story's PDF is already being prepared.",
  saved: (name: string) => `Saved ${name}`,
  failed: "Could not export the story",
} as const;

/** A route the person can export, in the order the dialog lists them. */
export interface StoryPdfRoute {
  readonly id: string;
  readonly title: string;
  readonly main: boolean;
}

/** The main route first, then the others in the story's order. */
export function storyPdfRoutes(
  manifest: Pick<StoryManifest, "routes">,
): StoryPdfRoute[] {
  const rows = manifest.routes.map((route) => ({
    id: route.id,
    main: route.default === true,
    title:
      plainSlideText(route.title ?? "") ||
      (route.default === true
        ? STORY_PDF_LABELS.mainRoute
        : STORY_PDF_LABELS.untitled),
  }));
  return [...rows.filter((r) => r.main), ...rows.filter((r) => !r.main)];
}

/** Which version an export prints: the one the person is viewing. */
export type StoryPdfVersion =
  | { readonly kind: "publication" }
  | { readonly kind: "draft"; readonly revisionId: string }
  | { readonly kind: "unsupported" };

export function storyPdfVersion(
  view: ManifestView,
  revisionId: string | undefined,
): StoryPdfVersion {
  if (view === "publication-live") return { kind: "publication" };
  if (view === "revision-live" && revisionId)
    return { kind: "draft", revisionId };
  return { kind: "unsupported" };
}

/** The version's name, shown in the dialog. */
export function storyPdfVersionName(version: StoryPdfVersion): string | null {
  return version.kind === "publication"
    ? STORY_PDF_LABELS.published
    : version.kind === "draft"
      ? STORY_PDF_LABELS.draft
      : null;
}

/**
 * The request body's optional part: the route unless it is the main route (the server prints
 * the main route when none is named), and the head revision for a draft.
 */
export function storyPdfRequest(
  version: Exclude<StoryPdfVersion, { kind: "unsupported" }>,
  route: Pick<StoryPdfRoute, "id" | "main">,
): CreateStoryPdfInput {
  return {
    ...(route.main ? {} : { route: route.id }),
    ...(version.kind === "draft" ? { revisionId: version.revisionId } : {}),
  };
}

export interface StoryPdfToasts {
  loading(message: string): string | number;
  success(message: string, options: { id: string | number }): void;
  error(
    message: string,
    options: { id?: string | number; description?: string },
  ): void;
}

export interface StoryPdfDeps {
  readonly client: Pick<ManagedClient, "createStoryPdf">;
  saveBlob(blob: Blob, name: string): void;
  readonly toast: StoryPdfToasts;
  /** The refusal's sentence for the person (`managedErrorMessage`). */
  message(error: unknown): string;
}

export type StoryPdfOutcome = "saved" | "busy" | "failed" | "unsupported";

/** Stories whose PDF is being prepared in this tab: one at a time per story. */
const pending = new Set<string>();

/**
 * Exports `route` of the story in `version`: one toast from "Preparing the PDF…" to the saved
 * file or the reason it failed. A second press while the first is running is told so and sends
 * nothing (each request renders and records an export).
 */
export async function downloadStoryPdf(
  storyId: string,
  version: StoryPdfVersion,
  route: Pick<StoryPdfRoute, "id" | "main">,
  deps: StoryPdfDeps,
): Promise<StoryPdfOutcome> {
  if (version.kind === "unsupported") {
    deps.toast.error(STORY_PDF_LABELS.failed, {
      description: STORY_PDF_LABELS.unsupported,
    });
    return "unsupported";
  }
  if (pending.has(storyId)) {
    deps.toast.error(STORY_PDF_LABELS.busy, {});
    return "busy";
  }
  pending.add(storyId);
  const id = deps.toast.loading(STORY_PDF_LABELS.exporting);
  try {
    const pdf = await deps.client.createStoryPdf(
      storyId,
      storyPdfRequest(version, route),
    );
    deps.saveBlob(pdf.blob, pdf.filename);
    deps.toast.success(STORY_PDF_LABELS.saved(pdf.filename), { id });
    return "saved";
  } catch (error) {
    deps.toast.error(STORY_PDF_LABELS.failed, {
      id,
      description: deps.message(error),
    });
    return "failed";
  } finally {
    pending.delete(storyId);
  }
}
