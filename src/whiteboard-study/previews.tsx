/**
 * DG-532 study (candidate A): live previews of governed placements, the two types milestone 1
 * names: a diagram (its compiled picture, drawn by the same read-only canvas as the Home and
 * Explorer cards) and a document excerpt (the document's first lines on the Explorer's page
 * miniature). Read through the hosted read routes the cards already use: `GET
 * /api/v1/documents/{id}` (or the publication for a reader), then the head's render snapshot or
 * revision text. No new route, no write.
 *
 * A placement stores only the asset ID, part, resolution and box (DG-533 invariant 6); the title
 * and kind a tile shows come from the read, or, before it answers, from `rememberAssetHint`
 * (what the picker already knew), held in memory and never in the board.
 *
 * Loads are asynchronous, at most `PREVIEW_CONCURRENCY` at once, shared by every tile of an
 * asset and kept for the page's life; a tile renders its loading state at once and never waits.
 * Failure is a state of the tile (DG-537 wording), never a dialog. `data-preview` on the tile
 * names the state (`loading`, `ready`, `error`, `restricted`, `missing`, `unsupported`) for the
 * timing harness.
 */
import { useEffect, useSyncExternalStore } from "react";
import { FileWarning, Lock, RotateCw } from "lucide-react";
import { Button, cn } from "@elabs-ai/components-ui";
import { CompiledPreview } from "../interaction/component-preview";
import { DocumentCoverPage } from "../home/document-cover";
import {
  documentCoverInfo,
  documentCoverParts,
} from "../home/asset-cover-model";
import { markdownExcerpt } from "../explorer/card-preview-text";
import { kindIcon } from "../managed/asset-kinds";
import type { DocumentKind } from "../managed/guards";
import { isAbort, isManagedApiError } from "../managed/client";
import { readDocumentOrPublished } from "../managed/published-read";
import { managedClient } from "../managed/store";
import {
  createLimiter,
  readManagedSource,
} from "../managed/use-managed-compiled";
import { compileText, type CompiledDiagram } from "../state/compile-text";
import type { WbPlacement } from "./model";

export const PREVIEW_LABELS = {
  failed: "This preview could not be loaded.",
  retry: "Try again",
  restricted: "You do not have access to this item.",
  missing: "This item is no longer available.",
  unsupported: "No preview for this kind in the study.",
  approved: "Approved version",
} as const;

/** How many preview reads run at once (each is a document read, then one or two text reads). */
export const PREVIEW_CONCURRENCY = 4;
const limiter = createLimiter(PREVIEW_CONCURRENCY);

/** The two preview types of milestone 1. */
export type PreviewType = "diagram" | "excerpt";

export function previewTypeOf(kind: DocumentKind): PreviewType | null {
  if (kind === "doc") return "excerpt";
  if (kind === "diagram" || kind === "component") return "diagram";
  return null;
}

export type PreviewState =
  | { status: "loading" }
  | {
      status: "ready";
      title: string;
      kind: DocumentKind;
      preview:
        | { type: "diagram"; compiled: CompiledDiagram }
        | {
            type: "excerpt";
            text: string;
            info: ReturnType<typeof documentCoverInfo>;
          };
    }
  | { status: "unsupported"; title: string; kind: DocumentKind }
  | { status: "error" | "restricted" | "missing" };

interface Hint {
  title: string;
  kind: DocumentKind;
}

const hints = new Map<string, Hint>();
const states = new Map<string, PreviewState>();
const listeners = new Set<() => void>();

/**
 * The surface's preview session: one controller for every read while the study surface is
 * mounted. `endPreviewSession` (on unmount) aborts the reads still running and forgets the
 * results; the next read starts a new session.
 */
let session: AbortController | null = null;

function sessionController(): AbortController {
  session ??= new AbortController();
  return session;
}

/** Aborts every preview read of the current session and clears what it loaded. */
export function endPreviewSession(): void {
  session?.abort();
  session = null;
  clearPreviews();
}

/** What a tile shows before its read answers (the picker's own knowledge); memory only. */
export function rememberAssetHint(asset: string, hint: Hint): void {
  hints.set(asset, hint);
}

function publish(asset: string, state: PreviewState): void {
  states.set(asset, state);
  for (const listener of listeners) listener();
}

async function readPreview(
  asset: string,
  signal: AbortSignal,
): Promise<PreviewState> {
  const client = managedClient();
  try {
    const read = await readDocumentOrPublished(client, asset, signal);
    const listing =
      read.source === "head" ? read.document : read.published.document;
    hints.set(asset, { title: listing.title, kind: listing.kind });
    const type = previewTypeOf(listing.kind);
    if (!type)
      return {
        status: "unsupported",
        title: listing.title,
        kind: listing.kind,
      };
    const source = await readManagedSource(listing, signal, client);
    const base = { status: "ready", title: listing.title, kind: listing.kind };
    if (type === "excerpt")
      return {
        ...base,
        status: "ready",
        preview: {
          type,
          text: markdownExcerpt(source.yaml, { title: listing.title }),
          info: documentCoverInfo(source.yaml),
        },
      };
    return {
      ...base,
      status: "ready",
      preview: {
        type,
        compiled: compileText(source.yaml, {
          files: source.files,
          catalog: source.catalog,
        }),
      },
    };
  } catch (error) {
    if (!isAbort(error) && isManagedApiError(error)) {
      if (error.status === 403) return { status: "restricted" };
      if (error.status === 404) return { status: "missing" };
    }
    return { status: "error" };
  }
}

/** Starts (or restarts, after a failure) the read of an asset's preview. */
export function loadPreview(asset: string, retry = false): void {
  const current = states.get(asset);
  if (current && !(retry && current.status === "error")) return;
  publish(asset, { status: "loading" });
  const { signal } = sessionController();
  void limiter
    .run(() => readPreview(asset, signal), signal)
    .then(
      (state) => {
        // A read of an ended session never writes into the next one.
        if (!signal.aborted) publish(asset, state);
      },
      () => {
        if (!signal.aborted) publish(asset, { status: "error" });
      },
    );
}

function usePreviewState(asset: string): PreviewState {
  useEffect(() => loadPreview(asset), [asset]);
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => states.get(asset) ?? LOADING,
  );
}

const LOADING: PreviewState = { status: "loading" };

/** The tile a placement draws inside its node: title bar and preview, or its state. */
export function PlacementTile({ placement }: { placement: WbPlacement }) {
  const state = usePreviewState(placement.asset);
  const hint = hints.get(placement.asset);
  const title =
    state.status === "ready" || state.status === "unsupported"
      ? state.title
      : hint?.title;
  const kind =
    state.status === "ready" || state.status === "unsupported"
      ? state.kind
      : hint?.kind;
  const Icon = kind ? kindIcon(kind) : null;
  const hidden = state.status === "restricted";
  // Pictures stay inert: a nested canvas must not take the board's drag, wheel or focus.
  return (
    <div
      data-preview={state.status}
      className={cn(
        "relative flex h-full w-full flex-col overflow-hidden rounded-md bg-surface-elevated shadow-ring-sm",
        hidden &&
          "bg-[repeating-linear-gradient(135deg,var(--color-muted)_0_6px,transparent_6px_12px)]",
      )}
    >
      {state.status === "loading" ? (
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-muted"
        >
          <div className="h-full w-1/3 bg-primary motion-safe:animate-pulse" />
        </div>
      ) : null}
      <div className="pointer-events-none relative min-h-0 flex-1 overflow-hidden">
        {state.status === "ready" && state.preview.type === "diagram" ? (
          <CompiledPreview
            compiled={state.preview.compiled}
            title={state.title}
            identity={`wb-placement:${placement.asset}`}
            className="h-full rounded-none"
          />
        ) : state.status === "ready" && state.preview.type === "excerpt" ? (
          <DocumentCoverPage
            compact
            parts={documentCoverParts({
              title: state.title,
              assetKindId: state.kind,
              info: state.preview.info,
              text: state.preview.text,
            })}
          />
        ) : state.status === "loading" ? (
          <div className="flex h-full items-center justify-center">
            {Icon ? <Icon className="size-8 text-muted-foreground" /> : null}
          </div>
        ) : (
          <TileMessage state={state} />
        )}
      </div>
      {state.status === "error" ? (
        <div className="flex justify-center pb-3">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="nodrag nopan"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              loadPreview(placement.asset, true);
            }}
          >
            <RotateCw />
            {PREVIEW_LABELS.retry}
          </Button>
        </div>
      ) : null}
      {hidden ? null : (
        <div className="flex h-8 shrink-0 items-center gap-1.5 border-t border-border px-2 text-xs text-foreground">
          {Icon ? (
            <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          ) : null}
          <span className="truncate">{title ?? placement.asset}</span>
          {placement.resolution === "approved" ? (
            <span className="ml-auto shrink-0 rounded-sm bg-muted px-1 text-muted-foreground">
              {PREVIEW_LABELS.approved}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}

function TileMessage({ state }: { state: PreviewState }) {
  const text =
    state.status === "restricted"
      ? PREVIEW_LABELS.restricted
      : state.status === "missing"
        ? PREVIEW_LABELS.missing
        : state.status === "unsupported"
          ? PREVIEW_LABELS.unsupported
          : PREVIEW_LABELS.failed;
  const Icon = state.status === "restricted" ? Lock : FileWarning;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-xs text-muted-foreground">
      <Icon className="size-5" />
      <span>{text}</span>
    </div>
  );
}

/** Test seam and study reset: forget every preview read and hint. */
export function clearPreviews(): void {
  states.clear();
  hints.clear();
  for (const listener of listeners) listener();
}

/** The tile size a new placement gets, board units (16-unit grid). */
export function placementSize(type: PreviewType | null): {
  w: number;
  h: number;
} {
  return type === "excerpt" ? { w: 320, h: 400 } : { w: 480, h: 320 };
}
