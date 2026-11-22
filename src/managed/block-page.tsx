/**
 * DG-165 part 3b: one block of a Markdown document's Blocks, opened alone at
 * `#m/doc/<documentId>/block/<blockId>`.
 *
 * The page reads the block (`getBlock`: a writer gets its latest version and ETag, a reader the
 * version the current publication pins, without one), draws it with the drawing every document
 * surface shares (`DocumentBlockView`, part 3a), and lets a writer edit its YAML definition.
 * The drawing follows the text as it is typed: the definition is checked with the kind's own
 * schema (the server's, run here too), and its problems are listed at their line. Save sends the
 * whole definition under the block's ETag: a 412 shows a reload message and keeps the text (never
 * a silent overwrite), a 422 lists the server's problems at their lines. After a save the
 * document's preview forgets the block (`forgetDocumentBlock`), so it draws the new version.
 * Back to document returns to the document page. A reader sees the drawing and the definition
 * read-only, and no write control.
 *
 * DG-165 part 6: a writer edits the definition with a form per kind (`block-form.tsx`) or as
 * YAML (the Form / YAML switch). Both edit one draft, the definition text: a form edit rewrites
 * the YAML and keeps the rest of it, a YAML edit redraws the form, and the drawing and the
 * problems follow either; in the form a problem shows at its field. While the draft is unsaved,
 * leaving the page by a link (Back to document, a sidebar row) or, where the browser has the
 * Navigation API, by another address asks first, and closing or reloading the tab asks the
 * browser's question (`block-form-guard.ts`); Save and Discard changes end it. The browser's
 * own Back is held only where its history move can be cancelled.
 *
 * DG-165 part 8b: a diagram view's drawing is the figure of its `::diagram`, its target read from
 * the references answer of the document revision the block was read on (`BlockDetail.revisionId`:
 * the head for a writer, the publication's for a reader), the answer the document's own preview
 * reads. A target that answer does not hold (one just typed, before the document pins it) draws
 * the figure's unresolved state.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Code2, PanelsTopLeft, Pencil, Trash2 } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Dialog,
  Label,
  StatePanel,
  Text,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { navigate } from "../routes/use-hash";
import { isManagedApiError, managedErrorMessage } from "./client";
import type { BlockDetail, BlockProblem } from "./document-blocks";
import {
  BLOCK_KIND_LABELS,
  documentHref,
  draftOf,
  offsetOfLine,
  problemLines,
  saveFailureOf,
  type BlockSaveFailure,
} from "./block-page-model";
import { DeleteBlockDialog, RenameBlockDialog } from "./block-dialogs";
import { BlockForm } from "./block-form";
import { armLeaveGuard, type LeaveGuard } from "./block-form-guard";
import { readForm } from "./block-form-model";
import { blocksActions, useDocumentBlocks } from "./blocks-store";
import {
  DocumentBlockView,
  forgetDocumentBlock,
  type DocumentBlockState,
} from "./figures/document-block";
import { DiagramViewFigure } from "./figures/document-embed";
import { PageGrid } from "./page-grid";
import { managedClient } from "./store";
import {
  useDocumentReferences,
  type ReferencesSource,
} from "./use-document-references";

export const BLOCK_PAGE_LABELS = {
  back: "Back to document",
  loading: "Opening the block…",
  failed: "This block could not be opened",
  retry: "Try again",
  definition: "Definition (YAML)",
  definitionHeading: "Definition",
  definitionHelp:
    "The drawing follows the text as you type. Atlas checks it again when you save.",
  formHelp:
    "The drawing follows the form as you edit it. Atlas checks it again when you save.",
  editWith: "Edit with",
  form: "Form",
  yaml: "YAML",
  leaveTitle: "Discard your changes?",
  leaveDescription:
    "This block's changes are not saved. Leaving the page discards them.",
  keepEditing: "Keep editing",
  readOnly: "You can view this block but not change it.",
  drawing: "Drawing",
  save: "Save",
  saving: "Saving…",
  saved: "Block saved",
  unsaved: "Not saved",
  upToDate: "Saved",
  rename: "Rename…",
  delete: "Delete…",
  reload: "Reload",
  discard: "Discard changes",
  problems: "Problems",
  problemsCount: (n: number) =>
    n === 1 ? "1 problem in the definition" : `${n} problems in the definition`,
  wholeDefinition: "Whole definition",
  line: (n: number) => `Line ${n}`,
  version: (n: number) => `Version ${n}`,
  deleted:
    "This block was deleted. The document's older versions still show it.",
  saveRefused: "The block was not saved",
} as const;

type Loaded = { block: BlockDetail; etag: string | null };
type EditorView = "form" | "yaml";

function useBlock(documentId: string, blockId: string) {
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error"; message: string }
    | ({ status: "ready" } & Loaded)
  >({ status: "loading" });
  const [ticket, setTicket] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setState({ status: "loading" });
    managedClient()
      .getBlock(documentId, blockId, { signal: request.signal })
      .then(({ value, etag }) => {
        if (!request.signal.aborted)
          setState({ status: "ready", block: value, etag });
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        setState({ status: "error", message: managedErrorMessage(error) });
      });
    return () => request.abort();
  }, [documentId, blockId, ticket]);
  const reload = useCallback(() => setTicket((n) => n + 1), []);
  return { state, setState, reload };
}

export function DocumentBlockPage({
  documentId,
  blockId,
}: {
  documentId: string;
  blockId: string;
}) {
  const { state, setState, reload } = useBlock(documentId, blockId);
  const listing = useDocumentBlocks(documentId);
  // The Form / YAML choice outlives a save or a reload (each draws a fresh editor).
  const [view, setView] = useState<EditorView>("form");
  useEffect(() => {
    void blocksActions.load(documentId);
  }, [documentId]);

  if (state.status === "loading")
    return (
      <PageGrid data-slot="block-page" data-state="loading">
        <BackLink documentId={documentId} />
        <StatePanel kind="loading" title={BLOCK_PAGE_LABELS.loading} />
      </PageGrid>
    );
  if (state.status === "error")
    return (
      <PageGrid data-slot="block-page" data-state="error">
        <BackLink documentId={documentId} />
        <StatePanel
          kind="error"
          title={BLOCK_PAGE_LABELS.failed}
          description={state.message}
          actions={
            <Button variant="outline" onClick={reload}>
              {BLOCK_PAGE_LABELS.retry}
            </Button>
          }
        />
      </PageGrid>
    );
  // A writer's live block carries its ETag; the listing's hint drops a read-only session.
  const canWrite =
    state.etag !== null &&
    !state.block.deleted &&
    (listing.listing?.canWrite ?? true);
  return (
    <BlockEditor
      key={`${state.block.id}:${state.block.revision.id}`}
      documentId={documentId}
      loaded={state}
      canWrite={canWrite}
      view={view}
      onView={setView}
      onSaved={(next) => setState({ status: "ready", ...next })}
      onReload={reload}
    />
  );
}

function BackLink({ documentId }: { documentId: string }) {
  return (
    <div>
      <Button variant="ghost" size="sm" asChild>
        <a href={documentHref(documentId)} data-slot="block-back">
          <ArrowLeft aria-hidden="true" />
          {BLOCK_PAGE_LABELS.back}
        </a>
      </Button>
    </div>
  );
}

function BlockEditor({
  documentId,
  loaded,
  canWrite,
  view,
  onView: setView,
  onSaved,
  onReload,
}: {
  documentId: string;
  loaded: Loaded;
  canWrite: boolean;
  view: EditorView;
  onView: (view: EditorView) => void;
  onSaved: (next: Loaded) => void;
  onReload: () => void;
}) {
  const { block } = loaded;
  const [text, setText] = useState(block.definition);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<BlockSaveFailure | null>(null);
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const inFlight = useRef(false);
  const dirty = text !== block.definition;
  const dirtyNow = useRef(dirty);
  dirtyNow.current = dirty;
  const guard = useRef<LeaveGuard | null>(null);

  // Leaving with an unsaved draft asks first; a saved block (a new key) arms a fresh guard.
  useEffect(() => {
    const armed = armLeaveGuard({
      win: window,
      here: window.location.hash,
      dirty: () => dirtyNow.current,
      ask: setLeaving,
    });
    guard.current = armed;
    return () => {
      armed.disarm();
      if (guard.current === armed) guard.current = null;
    };
  }, []);

  const draft = useMemo(() => draftOf(block.kind, text), [block.kind, text]);
  // The server's problems while the text is the one it refused, else the draft's own.
  const refused =
    failure?.kind === "invalid" && failure.problems.length > 0
      ? failure.problems
      : null;
  const problems: BlockProblem[] = refused ?? draft.problems;
  const placed = useMemo(() => problemLines(text, problems), [text, problems]);
  const formShown = useMemo(() => readForm(text).ok, [text]);
  // The line list is the YAML view's, and the form's when the text is not a form.
  const linesShown = view === "yaml" || !formShown;
  // Only a diagram view asks for the revision's references: its target is there.
  const referencesSource = useMemo<ReferencesSource | undefined>(
    () =>
      block.kind === "diagram-view"
        ? {
            client: managedClient(),
            documentId,
            revisionId: block.revisionId,
          }
        : undefined,
    [block.kind, documentId, block.revisionId],
  );
  const references = useDocumentReferences(referencesSource, "live");
  const drawn: DocumentBlockState = draft.drawing
    ? {
        status: "ready",
        title: block.title,
        kind: block.kind,
        drawing: draft.drawing,
      }
    : { status: "unavailable" };

  const save = async () => {
    if (!canWrite || !loaded.etag || inFlight.current || !dirty) return;
    inFlight.current = true;
    setSaving(true);
    setFailure(null);
    try {
      const saved = await managedClient().updateBlock(
        documentId,
        block.id,
        text,
        loaded.etag,
      );
      forgetDocumentBlock(documentId, block.id);
      void blocksActions.invalidate(documentId);
      toast.success(BLOCK_PAGE_LABELS.saved);
      onSaved({
        block: { ...saved.value, revisionId: block.revisionId },
        etag: saved.etag,
      });
    } catch (error) {
      setFailure(saveFailureOf(error));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const goToLine = (line: number) => {
    const focusLine = () => {
      const element = area.current;
      if (!element) return;
      const at = offsetOfLine(element.value, line);
      element.focus();
      element.setSelectionRange(at, at);
    };
    if (view === "yaml") focusLine();
    else {
      setView("yaml");
      requestAnimationFrame(focusLine);
    }
  };

  const edit = (next: string) => {
    setText(next);
    if (failure?.kind === "invalid") setFailure(null);
  };

  return (
    <PageGrid
      data-slot="block-page"
      data-state="ready"
      data-block-id={block.id}
      data-block-kind={block.kind}
      data-can-write={canWrite ? "true" : "false"}
      columnClassName="gap-4"
    >
      <BackLink documentId={documentId} />
      <header className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-title break-words" data-slot="block-title">
            {block.title}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{BLOCK_KIND_LABELS[block.kind]}</Badge>
            <Text tone="muted" variant="meta">
              {BLOCK_PAGE_LABELS.version(block.revision.number)}
            </Text>
          </div>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDialog("rename")}
              data-slot="block-rename"
            >
              <Pencil aria-hidden="true" />
              {BLOCK_PAGE_LABELS.rename}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDialog("delete")}
              data-slot="block-delete"
            >
              <Trash2 aria-hidden="true" />
              {BLOCK_PAGE_LABELS.delete}
            </Button>
          </div>
        ) : null}
      </header>

      {block.deleted ? (
        <Alert>
          <AlertDescription>{BLOCK_PAGE_LABELS.deleted}</AlertDescription>
        </Alert>
      ) : !canWrite ? (
        <Text tone="muted" data-slot="block-read-only">
          {BLOCK_PAGE_LABELS.readOnly}
        </Text>
      ) : null}

      {failure ? (
        <Alert
          variant="destructive"
          role="alert"
          data-slot="block-save-failure"
          data-failure={failure.kind}
        >
          <AlertTitle>{BLOCK_PAGE_LABELS.saveRefused}</AlertTitle>
          <AlertDescription>
            <p>{failure.message}</p>
            {failure.kind === "stale" ? (
              <div className="mt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onReload}
                  data-slot="block-reload"
                >
                  {BLOCK_PAGE_LABELS.reload}
                </Button>
              </div>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section
          aria-labelledby="block-drawing-heading"
          className="flex min-w-0 flex-col gap-2 lg:order-2"
        >
          <h2 id="block-drawing-heading" className="text-heading">
            {BLOCK_PAGE_LABELS.drawing}
          </h2>
          <div
            className="min-w-0 overflow-x-auto rounded-md border border-border bg-card p-3"
            data-slot="block-page-drawing"
          >
            <DocumentBlockView
              blockId={block.id}
              state={drawn}
              source={{ kind: "document" }}
              diagram={(model) => (
                <DiagramViewFigure
                  model={model}
                  offset={0}
                  references={references}
                />
              )}
            />
          </div>
        </section>
        <section
          aria-labelledby="block-definition-heading"
          className="flex min-w-0 flex-col gap-2 lg:order-1"
          onKeyDown={(event) => {
            if (
              view === "form" &&
              (event.metaKey || event.ctrlKey) &&
              event.key === "s"
            ) {
              event.preventDefault();
              void save();
            }
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="block-definition-heading" className="text-heading">
              {BLOCK_PAGE_LABELS.definitionHeading}
            </h2>
            <ToggleGroup
              type="single"
              variant="segmented"
              size="sm"
              aria-label={BLOCK_PAGE_LABELS.editWith}
              value={view}
              onValueChange={(next) => {
                if (next === "form" || next === "yaml") setView(next);
              }}
              data-slot="block-editor-view"
            >
              <ToggleGroupItem value="form" data-view="form">
                <PanelsTopLeft aria-hidden="true" />
                {BLOCK_PAGE_LABELS.form}
              </ToggleGroupItem>
              <ToggleGroupItem value="yaml" data-view="yaml">
                <Code2 aria-hidden="true" />
                {BLOCK_PAGE_LABELS.yaml}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {canWrite ? (
            <Text tone="muted" variant="meta" id="block-definition-help">
              {view === "form"
                ? BLOCK_PAGE_LABELS.formHelp
                : BLOCK_PAGE_LABELS.definitionHelp}
            </Text>
          ) : null}
          {view === "form" ? (
            <BlockForm
              kind={block.kind}
              text={text}
              problems={problems}
              readOnly={!canWrite}
              documentId={documentId}
              onChange={edit}
            />
          ) : (
            <>
              <Label htmlFor="block-definition" className="sr-only">
                {BLOCK_PAGE_LABELS.definition}
              </Label>
              <Textarea
                ref={area}
                id="block-definition"
                data-slot="block-definition"
                value={text}
                readOnly={!canWrite}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                rows={16}
                aria-invalid={problems.length > 0 || undefined}
                aria-describedby={
                  cn(
                    canWrite && "block-definition-help",
                    problems.length > 0 && "block-problems",
                  ) || undefined
                }
                onChange={(event) => edit(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === "s") {
                    event.preventDefault();
                    void save();
                  }
                }}
                className="min-h-64 font-mono text-meta"
              />
            </>
          )}
          {linesShown && placed.length > 0 ? (
            <div
              id="block-problems"
              data-slot="block-problems"
              data-source={refused ? "server" : "draft"}
              className="flex flex-col gap-1"
            >
              <Text variant="meta" className="font-medium text-destructive">
                {BLOCK_PAGE_LABELS.problemsCount(placed.length)}
              </Text>
              <ul className="flex flex-col gap-1">
                {placed.map((problem, index) => (
                  <li
                    key={`${problem.path}:${index}`}
                    data-problem-path={problem.path}
                    data-problem-line={problem.line ?? ""}
                    className="text-meta"
                  >
                    {problem.line !== null ? (
                      <button
                        type="button"
                        className="me-1 rounded-sm font-medium text-foreground underline underline-offset-2 focus-ring"
                        onClick={() => goToLine(problem.line!)}
                      >
                        {BLOCK_PAGE_LABELS.line(problem.line)}
                      </button>
                    ) : (
                      <span className="me-1 font-medium">
                        {BLOCK_PAGE_LABELS.wholeDefinition}
                      </span>
                    )}
                    {problem.path ? (
                      <code className="me-1 text-muted-foreground">
                        {problem.path}
                      </code>
                    ) : null}
                    <span>{problem.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {canWrite ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() => void save()}
                disabled={!dirty || saving}
                aria-busy={saving || undefined}
                data-slot="block-save"
              >
                {saving ? BLOCK_PAGE_LABELS.saving : BLOCK_PAGE_LABELS.save}
              </Button>
              {dirty ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setText(block.definition);
                    setFailure(null);
                  }}
                  disabled={saving}
                >
                  {BLOCK_PAGE_LABELS.discard}
                </Button>
              ) : null}
              <Text
                tone="muted"
                variant="meta"
                role="status"
                data-slot="block-save-state"
                className={cn(dirty && "text-foreground")}
              >
                {dirty ? BLOCK_PAGE_LABELS.unsaved : BLOCK_PAGE_LABELS.upToDate}
              </Text>
            </div>
          ) : null}
        </section>
      </div>

      {dialog === "rename" ? (
        <RenameBlockDialog
          documentId={documentId}
          block={{ ...block, ...(loaded.etag ? { etag: loaded.etag } : {}) }}
          onClose={() => setDialog(null)}
          onRenamed={(summary, etag) =>
            onSaved({ block: { ...block, ...summary }, etag })
          }
        />
      ) : null}
      {dialog === "delete" ? (
        <DeleteBlockDialog
          documentId={documentId}
          block={{ ...block, ...(loaded.etag ? { etag: loaded.etag } : {}) }}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            // The block is gone, and its draft with it: nothing is left to ask about.
            guard.current?.disarm();
            navigate({ kind: "managed", view: "document", id: documentId });
          }}
        />
      ) : null}
      <Dialog
        open={leaving !== null}
        onOpenChange={(open) => {
          if (!open) setLeaving(null);
        }}
      >
        <DialogShell
          size="sm"
          variant="destructive"
          data-slot="block-leave"
          title={BLOCK_PAGE_LABELS.leaveTitle}
          description={BLOCK_PAGE_LABELS.leaveDescription}
          secondary={{
            label: BLOCK_PAGE_LABELS.keepEditing,
            slot: "block-leave-keep",
          }}
          primary={{
            label: BLOCK_PAGE_LABELS.discard,
            slot: "block-leave-discard",
            onClick: () => {
              const target = leaving;
              setLeaving(null);
              if (target !== null) guard.current?.leave(target);
            },
          }}
        />
      </Dialog>
    </PageGrid>
  );
}

/** Whether an error is the block's own 404 (an unknown, deleted or unreadable block). */
export function isMissingBlock(error: unknown): boolean {
  return isManagedApiError(error) && error.status === 404;
}
