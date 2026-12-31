/**
 * What the managed editor's autosave is doing, in words (never colour alone), and the
 * conflict banner when someone else saved the diagram meanwhile. Failed saves keep the text
 * and offer Retry and a download of exactly what is on screen.
 */
import { useState } from "react";
import {
  AlertTriangle,
  Check,
  CloudUpload,
  Download,
  Loader2,
} from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Text,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { downloadYaml } from "../../io/files";
import { sourceFormat, type SaveStatus } from "./managed-editing";
import { YamlDiff } from "../yaml-diff";
import { WHITEBOARD_LABELS } from "../../whiteboard/labels";
import {
  heldText,
  managedEditing,
  useHeldText,
  useManagedEditing,
} from "./use-managed-editing";

export const SAVE_LABELS = {
  saved: "All changes saved",
  pending: "Unsaved changes",
  saving: "Saving…",
  notSaved: "Not saved.",
  readOnly: "Editing stopped.",
  retry: "Try again",
  download: "Download a copy",
  /** A refusal that names its places, or a diagram's own check: the list above says what is wrong. */
  listedInvalidNote:
    "Not saved. Fix the problems in this list and it saves again.",
  /** A private document or story refused with nothing named. */
  unnamedInvalidNote: "Not saved. The server refused this version.",
  invalidNote:
    "Not saved. A shared diagram is saved only while it has no errors; fix them and it saves again.",
  conflictTitle: "Someone else saved this diagram while you were editing",
  conflictBody:
    "Your text is still here and is not saved. Compare the two versions, then keep yours or take theirs. Both stay in the history.",
  compare: "Compare…",
  keepMine: "Keep mine",
  useTheirs: "Use theirs",
  compareTitle: "Their version and yours",
  compareDescription:
    "Left: the version saved by someone else. Right: your text, not saved yet.",
  compareLabel: "Their saved version compared with your text",
  close: "Close",
} as const;

/** DG-136: the labels that name the kind, for a Markdown document. */
export const DOCUMENT_SAVE_LABELS = {
  ...SAVE_LABELS,
  invalidNote:
    "Not saved. A shared document is saved only while its front matter has no errors; fix them and it saves again.",
  conflictTitle: "Someone else saved this document while you were editing",
} as const;

/** The labels that name the kind, for a story: its problems are its slides' too. */
export const STORY_SAVE_LABELS = {
  ...SAVE_LABELS,
  invalidNote:
    "Not saved. A shared story is saved only while it has no problems; fix them and it saves again.",
  conflictTitle: "Someone else saved this story while you were editing",
} as const;

/** DG-145: the labels that name the kind, for an Image asset's description. */
export const IMAGE_SAVE_LABELS = {
  ...SAVE_LABELS,
  invalidNote:
    "Not saved. An image's description is saved only while it has no errors; fix them and it saves again.",
  conflictTitle: "Someone else saved this image while you were editing",
} as const;

/** DG-260: the labels that name the kind, for a Project's profile. */
export const PROJECT_SAVE_LABELS = {
  ...SAVE_LABELS,
  invalidNote:
    "Not saved. A project's profile is saved only while it has no errors; fix them and it saves again.",
  conflictTitle: "Someone else saved this project while you were editing",
} as const;

/** DG-256: the labels that name the kind, for a Product's file. */
export const PRODUCT_SAVE_LABELS = {
  ...SAVE_LABELS,
  invalidNote:
    "Not saved. A product file is saved only while it has no errors; fix them and it saves again.",
  conflictTitle: "Someone else saved this product while you were editing",
} as const;

/** DG-326: the same strings for a design's file (a theme, a document design). */
export const DESIGN_SAVE_LABELS = {
  ...SAVE_LABELS,
  invalidNote:
    "Not saved. A design file is saved only while it has no errors; fix them and it saves again.",
  conflictTitle: "Someone else saved this design while you were editing",
} as const;

/** DG-555: the labels that name the kind, for a chart. */
export const CHART_SAVE_LABELS = {
  ...SAVE_LABELS,
  invalidNote:
    "Not saved. A chart is saved only while it has no problems; fix them and it saves again.",
  conflictTitle: "Someone else saved this chart while you were editing",
} as const;

/**
 * DG-534: the labels that name the kind, for a whiteboard. The stale-save title and body are
 * the item's own words; the failure reason and the editing-stopped body come with the status
 * (`WHITEBOARD_EDITING_LABELS`).
 */
export const WHITEBOARD_SAVE_LABELS = {
  ...SAVE_LABELS,
  invalidNote:
    "Not saved. A whiteboard is saved only while it has no errors; fix them and it saves again.",
  conflictTitle: "Someone else saved this whiteboard while you were editing",
  conflictBody:
    "Your changes are still here and are not saved. Compare the two versions, then keep yours or take theirs. Both stay in the history.",
} as const;

/** Which wording the open document's save messages use: false is a diagram's. */
export type SaveWording =
  | boolean
  | "image"
  | "project"
  | "product"
  | "design"
  | "story"
  | "chart"
  | "whiteboard";

/** The save labels of a wording. */
export function saveLabels(wording: SaveWording): {
  readonly [K in keyof typeof SAVE_LABELS]: string;
} {
  if (wording === "image") return IMAGE_SAVE_LABELS;
  if (wording === "project") return PROJECT_SAVE_LABELS;
  if (wording === "product") return PRODUCT_SAVE_LABELS;
  if (wording === "design") return DESIGN_SAVE_LABELS;
  if (wording === "story") return STORY_SAVE_LABELS;
  if (wording === "chart") return CHART_SAVE_LABELS;
  if (wording === "whiteboard") return WHITEBOARD_SAVE_LABELS;
  return wording ? DOCUMENT_SAVE_LABELS : SAVE_LABELS;
}

/**
 * The open document is held as plain text: true for Markdown (kind `doc`), "image" for an Image
 * asset's descriptor (DG-145), false for a diagram.
 */
export function useHeldMarkdown(): SaveWording {
  return useManagedEditing((s): SaveWording => {
    if (!s.loaded) return false;
    const kind = s.loaded.document.kind;
    if (kind === "project") return "project";
    if (kind === "product") return "product";
    if (
      kind === "theme" ||
      kind === "document-design" ||
      kind === "design-package"
    )
      return "design";
    if (kind === "story") return "story";
    if (kind === "chart") return "chart";
    if (kind === "whiteboard") return "whiteboard";
    const format = sourceFormat(kind);
    return format === "descriptor" ? "image" : format === "markdown";
  });
}

/** The status line's words for a state; exported for the render tests. */
export function statusWords(
  status: SaveStatus,
  markdown: SaveWording = false,
): string {
  const labels = saveLabels(markdown);
  switch (status.kind) {
    case "saved":
      return labels.saved;
    case "pending":
      return labels.pending;
    case "saving":
      return labels.saving;
    case "invalid":
    case "failed":
      return `${labels.notSaved} ${status.message}`;
    case "read-only":
      return `${labels.readOnly} ${status.message}`;
    case "conflict":
      return `${labels.notSaved} ${labels.conflictTitle}.`;
  }
}

function StatusIcon({ status }: { status: SaveStatus }) {
  const className = "size-4 shrink-0";
  switch (status.kind) {
    case "saved":
      return <Check aria-hidden="true" className={className} />;
    case "pending":
      return <CloudUpload aria-hidden="true" className={className} />;
    case "saving":
      return (
        <Loader2
          aria-hidden="true"
          className={`${className} motion-safe:animate-spin`}
        />
      );
    default:
      return <AlertTriangle aria-hidden="true" className={className} />;
  }
}

/** Download exactly what the open document's editor shows (a document as Markdown). */
export function downloadCurrent(title: string) {
  const { loaded } = managedEditing().store.get();
  const format = loaded !== null ? sourceFormat(loaded.document.kind) : "yaml";
  const markdown = format === "markdown";
  const base =
    title.replace(/[\\/:*?"<>|]+/g, "-").trim() ||
    (markdown
      ? "document"
      : loaded?.document.kind === "project"
        ? "project"
        : loaded?.document.kind === "product"
          ? "product"
          : loaded?.document.kind === "theme" ||
              loaded?.document.kind === "document-design" ||
              loaded?.document.kind === "design-package"
            ? "design"
            : loaded?.document.kind === "chart"
              ? "chart"
              : loaded?.document.kind === "whiteboard"
                ? "whiteboard"
                : format === "descriptor"
                  ? "image"
                  : "diagram");
  // Only the file name differs: the text is saved exactly as shown.
  downloadYaml(heldText(), `${base}${markdown ? ".md" : ".yaml"}`);
}

/** The header's status line: a polite live region, with actions when a save failed. */
export function SaveStatusLine({ title }: { title: string }) {
  const status = useManagedEditing((s) => s.status);
  const markdown = useHeldMarkdown();
  const problem = status.kind === "failed" || status.kind === "invalid";
  return (
    <div
      data-slot="managed-save-status"
      data-status={status.kind}
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
    >
      <Text
        variant="meta"
        tone={problem || status.kind === "read-only" ? undefined : "muted"}
        role="status"
        aria-live="polite"
        className="inline-flex min-w-0 items-center gap-1.5"
      >
        <StatusIcon status={status} />
        <span className="min-w-0">{statusWords(status, markdown)}</span>
      </Text>
      {status.kind === "failed" ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => void managedEditing().saveNow()}
        >
          {SAVE_LABELS.retry}
        </Button>
      ) : null}
      {problem || status.kind === "read-only" ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => downloadCurrent(title)}
        >
          <Download aria-hidden="true" />
          {SAVE_LABELS.download}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Below the top bar while a save of document `documentId` failed or stopped (the bar shows only
 * "Not saved"): what happened, Retry, and a download of exactly what is on screen. Text with
 * errors is not a banner: it came and went as the person typed and moved the whole page
 * (owner report 2026-10-10); the top bar's problem list says it instead (`InvalidSaveNote`).
 * DG-534: a whiteboard has no problem list and is never typed as text, so a save the server
 * refused is shown here too, with the server's words: they name the object that is the cause.
 */
export function SaveProblemBanner({
  documentId,
  title,
}: {
  documentId: string;
  title: string;
}) {
  const status = useManagedEditing((s) =>
    s.documentId === documentId ? s.status : null,
  );
  const markdown = useHeldMarkdown();
  if (
    status === null ||
    (status.kind !== "failed" &&
      status.kind !== "read-only" &&
      !(status.kind === "invalid" && markdown === "whiteboard"))
  )
    return null;
  return (
    <div
      data-slot="managed-save-problem"
      data-status={status.kind}
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-warning bg-muted px-3 py-2"
    >
      <Text
        variant="meta"
        role="alert"
        className="inline-flex min-w-0 flex-1 items-center gap-1.5"
      >
        <StatusIcon status={status} />
        <span className="min-w-0">{statusWords(status, markdown)}</span>
      </Text>
      <div className="flex flex-wrap gap-2">
        {status.kind === "failed" ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void managedEditing().saveNow()}
          >
            {SAVE_LABELS.retry}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => downloadCurrent(title)}
        >
          <Download aria-hidden="true" />
          {SAVE_LABELS.download}
        </Button>
      </div>
    </div>
  );
}

/**
 * Inside the top bar's problem list while document `documentId` is not saved because its text
 * has errors: why, and a download of exactly what is on screen.
 */
export function InvalidSaveNote({
  documentId,
  title,
}: {
  documentId: string;
  title: string;
}) {
  const invalid = useManagedEditing((s) =>
    s.documentId === documentId && s.status.kind === "invalid"
      ? s.status
      : null,
  );
  const own = useManagedEditing(
    (s) => s.loaded?.document.visibility === "private",
  );
  const markdown = useHeldMarkdown();
  const labels = saveLabels(markdown);
  if (!invalid) return null;
  // DG-557: a private draft can be refused too, and is never told about shared documents. A
  // document's named lines are not its front matter. A diagram's list is the browser's own check.
  const named = !!invalid.problems;
  let note = labels.invalidNote;
  if (markdown === false && own) note = SAVE_LABELS.listedInvalidNote;
  else if (markdown === true && named) note = SAVE_LABELS.listedInvalidNote;
  else if (own && (markdown === true || markdown === "story"))
    note = named
      ? SAVE_LABELS.listedInvalidNote
      : SAVE_LABELS.unnamedInvalidNote;
  return (
    <div
      data-slot="managed-invalid-note"
      className="flex flex-col items-start gap-1.5 border-t px-3 py-2"
    >
      <Text variant="meta" className="inline-flex items-start gap-1.5">
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{note}</span>
      </Text>
      <Button size="sm" variant="ghost" onClick={() => downloadCurrent(title)}>
        <Download aria-hidden="true" />
        {SAVE_LABELS.download}
      </Button>
    </div>
  );
}

/** Shown above the editor while a conflict waits for the person's decision. */
/** Their saved version beside my text; mounted only while the comparison is open. */
function Comparison({ theirs }: { theirs: string }) {
  const mine = useHeldText();
  return (
    <YamlDiff before={theirs} after={mine} label={SAVE_LABELS.compareLabel} />
  );
}

export function ConflictBanner() {
  const status = useManagedEditing((s) => s.status);
  const [comparing, setComparing] = useState(false);
  const wording = useHeldMarkdown();
  const labels = saveLabels(wording);
  // DG-534: a phone only reads a whiteboard, so the version is chosen on a larger screen; the
  // banner keeps the edits safe with a download instead of Keep mine and Use theirs.
  const phone = useIsMobile();
  const title = useManagedEditing((s) => s.loaded?.document.title ?? "");
  if (status.kind !== "conflict") return null;
  if (phone && wording === "whiteboard")
    return (
      <div
        role="alert"
        data-slot="managed-conflict"
        className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-warning bg-muted px-3 py-2"
      >
        <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
        <Text className="min-w-0 flex-1 font-medium">
          {WHITEBOARD_LABELS.phoneConflict}
        </Text>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => downloadCurrent(title)}
        >
          <Download aria-hidden="true" />
          {SAVE_LABELS.download}
        </Button>
      </div>
    );
  const theirs = status.theirs.yaml;
  return (
    <div
      role="alert"
      data-slot="managed-conflict"
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-warning bg-muted px-3 py-2"
    >
      <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text className="font-medium">{labels.conflictTitle}</Text>
        <Text variant="meta" tone="muted">
          {labels.conflictBody}
        </Text>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          aria-haspopup="dialog"
          onClick={() => setComparing(true)}
        >
          {SAVE_LABELS.compare}
        </Button>
        <Button size="sm" onClick={() => void managedEditing().keepMine()}>
          {SAVE_LABELS.keepMine}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => managedEditing().useTheirs()}
        >
          {SAVE_LABELS.useTheirs}
        </Button>
      </div>
      <Dialog open={comparing} onOpenChange={setComparing}>
        <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{SAVE_LABELS.compareTitle}</DialogTitle>
            <DialogDescription>
              {SAVE_LABELS.compareDescription}
            </DialogDescription>
          </DialogHeader>
          {comparing ? <Comparison theirs={theirs} /> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setComparing(false)}>
              {SAVE_LABELS.close}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setComparing(false);
                managedEditing().useTheirs();
              }}
            >
              {SAVE_LABELS.useTheirs}
            </Button>
            <Button
              onClick={() => {
                setComparing(false);
                void managedEditing().keepMine();
              }}
            >
              {SAVE_LABELS.keepMine}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
