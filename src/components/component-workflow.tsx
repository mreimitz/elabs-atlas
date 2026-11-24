import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  Input,
  Text,
} from "@elabs-ai/components-ui";
import { Boxes, Upload } from "lucide-react";
import type { CatalogEntry } from "../catalog/catalog-entry";
import { DialogShell } from "../shell/dialog-shell";
import { PUBLISH_COPY } from "../shell/copy";
import { CreateDialog, type CreateDialogProps } from "../home/create-dialog";
import { currentCatalog } from "../catalog/catalog-bundle";
import {
  workspaceActions,
  workspaceStore,
  useWorkspace,
} from "../workspace/workspace-store";
import { onServerEvent, onWorkspaceEvent } from "../workspace/live-reload";
import {
  componentRequest,
  componentStatus,
  replacementReview,
  type ComponentStatus,
  type ReplacementReview,
} from "./client";

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
function ErrorText({ error }: { error: string }) {
  return error ? (
    <Text role="alert" className="whitespace-pre-wrap">
      {error}
    </Text>
  ) : null;
}

/**
 * What Catalog's "Create component" preselects in the Create dialog: a component in `folder`
 * (locally `""`, the `components/` base; in hosted mode the Components folder's ID), named and
 * described as the entry, linked back to it by its full reference and icon. Local and hosted
 * mode both start from this, so both write the same `component` block.
 */
export function componentFromEntry(
  entry: CatalogEntry,
  folder = "",
): NonNullable<CreateDialogProps["initial"]> {
  return {
    role: "component",
    folder,
    name: entry.label,
    description: entry.description ?? "",
    link: {
      catalog: `catalog/${entry.name}`,
      icon: entry.icon,
      label: entry.label,
    },
  };
}

/**
 * Catalog's "Create component": the Create dialog, so a component made from an entry gets the same
 * choices as any other (kind, folder, starter). It starts under Components with the entry's name
 * and description, and the new file links back to the entry (`component.catalog` and its icon).
 * Hosted mode (DG-110) passes the Components folder's ID and its own dialog, which saves to the
 * managed server; the button and the prefill are the same.
 */
export function CreateComponentButton({
  entry,
  folder = "",
  dialog: View = CreateDialog,
  variant = "outline",
}: {
  entry: CatalogEntry;
  /** The entry panel's primary action is the filled button (DG-190). */
  variant?: "outline" | "default";
  folder?: string;
  dialog?: ComponentType<Omit<CreateDialogProps, "target">>;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        variant={variant}
        size="sm"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Boxes aria-hidden="true" />
        Create component
      </Button>
      <View
        open={open}
        onOpenChange={setOpen}
        returnFocus={() => button.current}
        initial={componentFromEntry(entry, folder)}
      />
    </>
  );
}

/**
 * What the badge and the Publish dialog show: local mode's component status, or a hosted
 * component document's (DG-110 step 3). Same fields, same meaning.
 */
export interface PublicationStatus {
  componentState: "draft" | "published";
  hasPublished: boolean;
  catalogRef: string | null;
}
export interface ReviewOccurrence {
  key: string;
  id: string;
  title: string;
  ref: string;
  blocked: string | null;
}
/** One file (local) or document (hosted) with catalog occurrences, shown as one group. */
export interface ReviewFile {
  id: string;
  title: string;
  /** A second line under the title: the local file path; hosted documents have none. */
  detail: string | null;
  kind: string;
  occurrences: ReviewOccurrence[];
}
export interface ReplaceOutcome {
  written: { label: string; count: number }[];
  failed: { label: string; error: string }[];
}
/** A replacement review; `replace` writes only the selected occurrences of its revisions. */
export interface ReviewModel {
  source: string;
  /** The reference a replacement writes. */
  target: string;
  files: ReviewFile[];
  problems: { label: string; error: string }[];
  /** False when the search stopped early: never presented as complete. */
  complete: boolean;
  replace(
    selection: { file: string; keys: string[] }[],
  ): Promise<ReplaceOutcome>;
}
/**
 * Where the Publish control reads and writes. Local mode passes the workspace API; hosted mode
 * the managed server (`src/managed/component-publication.tsx`). One control for both.
 */
export interface PublicationSource {
  status(): Promise<PublicationStatus>;
  /** Calls `refresh` when the status may have changed elsewhere; returns the unsubscribe. */
  subscribe(refresh: () => void): () => void;
  /** Saves, links `catalogRef` and publishes. `"submitted"`: proposed, awaiting approval. */
  publish(catalogRef: string): Promise<PublicationStatus | "submitted">;
  /**
   * The whole review, never a partial list presented as complete. `signal` aborts when the
   * review closes, so a source that loads it page by page (hosted) stops loading.
   */
  review(signal?: AbortSignal): Promise<ReviewModel>;
  /** After a replacement wrote files. */
  replaced?(): void;
}
export const PUBLISH_LABELS = {
  button: PUBLISH_COPY.component,
  buttonLabel: PUBLISH_COPY.componentTitle,
  title: PUBLISH_COPY.componentTitle,
  description:
    "Save and publish a stable version. Reused instances show its diagram in the details preview.",
  action: "Publish and review replacements",
  busy: "Publishing…",
};
export type PublicationLabels = Record<keyof typeof PUBLISH_LABELS, string>;

/** The status line and error list of a replacement's (possibly partial) result. */
export function replaceSummary(outcome: ReplaceOutcome): {
  result: string;
  error: string;
} {
  return {
    result: `Replaced ${outcome.written.reduce((n, f) => n + f.count, 0)} occurrence(s) in ${outcome.written.length} file(s).`,
    error: outcome.failed.map((f) => `${f.label}: ${f.error}`).join("\n"),
  };
}

const keyOf = (file: string, key: string) => JSON.stringify([file, key]);

/** The review's groups: one per file, every checkbox as `selected` says (none at first). */
export function ReplacementList({
  review,
  selected,
  busy,
  onToggle,
}: {
  review: ReviewModel;
  selected: ReadonlySet<string>;
  busy: boolean;
  onToggle: (file: string, key: string, checked: boolean) => void;
}) {
  return (
    <>
      <Text variant="code" className="break-all">
        {review.source} → {review.target}
      </Text>
      <div className="max-h-80 overflow-y-auto divide-y divide-border">
        {review.files.map((file) => (
          <fieldset key={file.id} className="flex flex-col gap-3 py-4">
            <legend className="pt-3 font-medium">{file.title}</legend>
            {file.detail ? (
              <Text variant="code" className="break-all" tone="muted">
                {file.detail}
              </Text>
            ) : null}
            {file.kind === "component" ? (
              <Text variant="caption" tone="muted">
                Changes become a draft; an existing release stays unchanged.
              </Text>
            ) : null}
            {file.occurrences.map((o) => (
              <label key={o.key} className="flex items-start gap-3">
                <Checkbox
                  disabled={busy || Boolean(o.blocked)}
                  checked={selected.has(keyOf(file.id, o.key))}
                  onCheckedChange={(checked) =>
                    onToggle(file.id, o.key, checked === true)
                  }
                />
                <span>
                  {o.title}{" "}
                  <span className="text-muted-foreground">({o.id})</span>
                  {o.blocked ? (
                    <span className="block text-muted-foreground">
                      {o.blocked}
                    </span>
                  ) : null}
                </span>
              </label>
            ))}
          </fieldset>
        ))}
        {!review.files.length ? (
          <Text>No eligible catalog occurrences remain.</Text>
        ) : null}
      </div>
      {review.problems.length || !review.complete ? (
        <Text role="status">
          Some files could not be searched
          {review.problems.length
            ? `: ${review.problems.map((p) => `${p.label}: ${p.error}`).join("; ")}`
            : "."}
        </Text>
      ) : null}
    </>
  );
}

/** The review's state: loaded while `enabled`, aborted and cleared when it is not. */
function useReplacementReview(
  load: (signal?: AbortSignal) => Promise<ReviewModel>,
  onReplaced: (() => void) | undefined,
  enabled: boolean,
) {
  const [review, setReview] = useState<ReviewModel | null>(null),
    [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState("");
  // Aborted when the review closes: a review loaded page by page stops loading.
  const open = useRef<AbortController | null>(null);
  async function refresh() {
    setReview(await load(open.current?.signal));
    setSelected(new Set());
  }
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    open.current = controller;
    void load(controller.signal)
      .then((v) => {
        if (!controller.signal.aborted) setReview(v);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e));
      });
    return () => {
      controller.abort();
      setReview(null);
      setSelected(new Set());
      setError("");
      setResult("");
    };
  }, [load, enabled]);
  async function replace() {
    if (!review) return;
    setBusy(true);
    setError("");
    setResult("");
    try {
      const files = review.files
        .map((f) => ({
          file: f.id,
          keys: f.occurrences
            .filter((o) => selected.has(keyOf(f.id, o.key)))
            .map((o) => o.key),
        }))
        .filter((f) => f.keys.length);
      const summary = replaceSummary(await review.replace(files));
      setResult(summary.result);
      setError(summary.error);
      onReplaced?.();
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return {
    review,
    selected,
    error,
    busy,
    result,
    replace,
    toggle(file: string, key: string, checked: boolean) {
      setSelected((previous) => {
        const next = new Set(previous);
        if (checked) next.add(keyOf(file, key));
        else next.delete(keyOf(file, key));
        return next;
      });
    },
    retry() {
      void refresh()
        .then(() => setError(""))
        .catch((e) => setError(message(e)));
    },
  };
}

/** The review step's body; its Replace action is the dialog's primary action. */
function ReplacementChecklist({
  state,
}: {
  state: ReturnType<typeof useReplacementReview>;
}) {
  const { review, selected, error, busy, result } = state;
  return (
    <div className="flex flex-col gap-4">
      <Text>
        The component is published. Choose catalog occurrences to replace.
        Unchecked items keep their catalog reference.
      </Text>
      {review ? (
        <ReplacementList
          review={review}
          selected={selected}
          busy={busy}
          onToggle={state.toggle}
        />
      ) : (
        <Text role="status">Searching workspace…</Text>
      )}
      <ErrorText error={error} />
      {result ? <Text role="status">{result}</Text> : null}
      {error ? (
        <Button variant="outline" disabled={busy} onClick={state.retry}>
          Refresh review
        </Button>
      ) : null}
    </div>
  );
}

const localStatus = (v: ComponentStatus): PublicationStatus => ({
  componentState: v.componentState,
  hasPublished: v.hasPublished,
  catalogRef: v.catalogRef ?? null,
});

/** Local mode's source: the workspace component API for the file at `path`. */
export function localPublicationSource(path: string): PublicationSource {
  return {
    status: async () => localStatus(await componentStatus(path)),
    subscribe(refresh) {
      const off = onServerEvent("component", refresh);
      const offFile = onWorkspaceEvent((e) => {
        if (e.path === path) refresh();
      });
      return () => {
        off();
        offFile();
      };
    },
    async publish(catalogRef) {
      const saved = await workspaceActions.saveNow();
      if (
        !["saved", "skipped"].includes(saved.kind) ||
        workspaceStore.get().dirty ||
        workspaceStore.get().current?.path !== path
      )
        throw new Error(
          "Save this component and resolve any file conflict before publishing.",
        );
      let latest = await componentStatus(path);
      if (catalogRef && catalogRef !== latest.catalogRef)
        latest = await componentRequest<ComponentStatus>("link", {
          path,
          catalogRef,
          revision: latest.revision,
        });
      const released = await componentRequest<ComponentStatus>("publish", {
        path,
        revision: latest.revision,
      });
      void workspaceActions.refreshTree();
      return localStatus(released);
    },
    review: async () => localReview(path, await replacementReview(path)),
    replaced: () => void workspaceActions.refreshTree(),
  };
}

/** Local mode's review as the shared list shows it; `replace` posts local mode's body. */
export function localReview(
  path: string,
  review: ReplacementReview,
): ReviewModel {
  const byPath = new Map(review.files.map((f) => [f.path, f]));
  return {
    source: review.source,
    target: `ws/${path.replace(/\.ya?ml$/i, "")}`,
    files: review.files.map((f) => ({
      id: f.path,
      title: f.title,
      detail: f.path,
      kind: f.kind,
      occurrences: f.occurrences,
    })),
    problems: review.problems.map((p) => ({ label: p.path, error: p.error })),
    complete: true,
    async replace(selection) {
      const outcome = await componentRequest<{
        written: { path: string; count: number }[];
        failed: { path: string; error: string }[];
      }>("replace", {
        path,
        publishedAt: review.publishedAt,
        files: selection.map((s) => ({
          path: s.file,
          revision: byPath.get(s.file)?.revision ?? "",
          keys: s.keys,
        })),
      });
      return {
        written: outcome.written.map((w) => ({
          label: w.path,
          count: w.count,
        })),
        failed: outcome.failed.map((f) => ({ label: f.path, error: f.error })),
      };
    },
  };
}

export function ComponentPublicationControls() {
  const current = useWorkspace((s) => s.current),
    dirty = useWorkspace((s) => s.dirty),
    savedAt = useWorkspace((s) => s.savedAt);
  const path = current?.path?.startsWith("components/") ? current.path : null;
  const source = useMemo(
    () => (path ? localPublicationSource(path) : null),
    [path],
  );
  return path && source ? (
    <PublicationControl
      key={path}
      source={source}
      dirty={dirty}
      version={savedAt}
    />
  ) : null;
}

/**
 * The Draft/Published badge and the Publish button with its dialog: publish, then review
 * catalog occurrences. `version` changes when the document was saved (the status is read
 * again); `canPublish` false shows the badge only.
 */
export function PublicationControl({
  source,
  dirty,
  version,
  labels = PUBLISH_LABELS,
  canPublish = true,
}: {
  source: PublicationSource;
  dirty: boolean;
  version: unknown;
  labels?: PublicationLabels;
  canPublish?: boolean;
}) {
  const [meta, setMeta] = useState<PublicationStatus | null>(null),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [published, setPublished] = useState(false);
  const [catalogRef, setCatalogRef] = useState("");
  // The Publish button opens the dialog and gets focus back when it closes.
  const publishButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void source
        .status()
        .then((v) => {
          if (active) {
            setMeta(v);
            setCatalogRef(v.catalogRef ?? "");
          }
        })
        .catch((e) => {
          if (active) setError(message(e));
        });
    };
    refresh();
    const off = source.subscribe(refresh);
    return () => {
      active = false;
      off();
    };
  }, [source, version]);
  const load = useCallback(
    (signal?: AbortSignal) => source.review(signal),
    [source],
  );
  const review = useReplacementReview(load, source.replaced, open && published);
  async function publish() {
    setBusy(true);
    setError("");
    try {
      const released = await source.publish(catalogRef);
      if (released === "submitted") setOpen(false);
      else {
        setMeta(released);
        setPublished(true);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {/* DG-454: a state mark is a filled badge; Publish is a gray plate (`ui-controls.md`). */}
      <Badge variant="secondary">
        {dirty || meta?.componentState !== "published" ? "Draft" : "Published"}
      </Badge>
      {canPublish ? (
        <Button
          ref={publishButton}
          size="sm"
          aria-label={labels.buttonLabel}
          variant="secondary"
          onClick={() => {
            setPublished(false);
            setError("");
            setOpen(true);
          }}
        >
          <Upload aria-hidden="true" />
          {labels.button}
        </Button>
      ) : null}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        {published ? (
          <DialogShell
            size="lg"
            title={published ? "Review replacements" : labels.title}
            description={
              published
                ? "Replace only the occurrences you select."
                : labels.description
            }
            // Opened by the Publish button, which is no `DialogTrigger`.
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              publishButton.current?.focus();
            }}
            secondary={{ label: "Close" }}
            primary={{
              label: review.busy
                ? "Replacing…"
                : `Replace ${review.selected.size} selected occurrences`,
              disabled: !review.review || !review.selected.size,
              busy: review.busy,
              onClick: () => void review.replace(),
            }}
          >
            <ReplacementChecklist state={review} />
          </DialogShell>
        ) : (
          <DialogShell
            size="lg"
            title={published ? "Review replacements" : labels.title}
            description={
              published
                ? "Replace only the occurrences you select."
                : labels.description
            }
            // Opened by the Publish button, which is no `DialogTrigger`.
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              publishButton.current?.focus();
            }}
            secondary={{ label: "Cancel", disabled: busy }}
            // DG-189: Cancel, Review existing replacements and Publish in one footer row.
            actions={
              meta?.hasPublished
                ? [
                    {
                      label: "Review existing replacements",
                      disabled: busy,
                      onClick: () => setPublished(true),
                    },
                  ]
                : undefined
            }
            primary={{
              label: busy ? labels.busy : labels.action,
              disabled: !catalogRef,
              busy,
              onClick: () => void publish(),
            }}
          >
            <div className="flex flex-col gap-4">
              <Text>
                {meta?.hasPublished
                  ? "Other diagrams continue to use the last published version while you edit. Publishing updates those component references."
                  : "This component is currently a draft. Draft references are marked Draft until publication."}
              </Text>
              <CatalogReferenceField
                value={catalogRef}
                onChange={setCatalogRef}
              />
              <Text variant="caption" tone="muted">
                Add diagram content before publishing. Referenced components
                must have a published version.
              </Text>
              <ErrorText error={error} />
            </div>
          </DialogShell>
        )}
      </Dialog>
    </>
  );
}
function CatalogReferenceField({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <label className="flex flex-col gap-2">
      Source catalog reference
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        list={id}
        placeholder="catalog/vendor/folder/item"
      />
      <datalist id={id}>
        {Array.from(new Set(currentCatalog().values()))
          .filter((e) => e.vendor !== "lucide")
          .map((e) => (
            <option key={e.name} value={`catalog/${e.name}`}>
              {e.label}
            </option>
          ))}
      </datalist>
    </label>
  );
}
