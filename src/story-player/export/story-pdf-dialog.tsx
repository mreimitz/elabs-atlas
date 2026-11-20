/**
 * DG-226 (owner decision 2026-11-20): the top bar's "Export story as PDF" dialog. It asks which
 * route to print, the main route chosen first (or the route the story page has chosen), of the
 * version the person is viewing (`storyShownVersion`), and hands the choice to
 * `downloadStoryPdf`. "Download PDF" beside a route on the story page skips this dialog.
 *
 * Opened from a menu item, so it returns focus to the control that opened it
 * (`storyPdfTrigger`): the menu is gone by the time it closes.
 */
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import {
  Badge,
  Dialog,
  RadioGroup,
  RadioGroupItem,
  StatePanel,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { focusSoon } from "../../shell/focus";
import { createStore } from "../../state/create-store";
import { saveBlob } from "../../io/export";
import { managedClient } from "../../managed/store";
import { managedErrorMessage } from "../../managed/client";
import { fetchStoryManifest } from "../page/manifest-client";
import { storyShownVersion } from "../page/story-launch";
import {
  downloadStoryPdf,
  STORY_PDF_LABELS,
  storyPdfRoutes,
  storyPdfVersion,
  storyPdfVersionName,
  type StoryPdfDeps,
  type StoryPdfRoute,
  type StoryPdfVersion,
} from "./story-pdf";

/** The live dependencies: the hosted client, the browser download and the app's toasts. */
export function liveStoryPdfDeps(): StoryPdfDeps {
  return {
    client: managedClient(),
    saveBlob,
    toast: {
      loading: (message) => toast.loading(message),
      success: (message, options) => void toast.success(message, options),
      error: (message, options) => void toast.error(message, options),
    },
    message: managedErrorMessage,
  };
}

const dialogStore = createStore<{ storyId: string | null }>({
  storyId: null,
});

/** The control that opened the dialog (the Export button or the compact options menu). */
let trigger: HTMLElement | null = null;

/** The ref of the control that opens the dialog; focus returns there when it closes. */
export function storyPdfTrigger(node: HTMLElement | null): void {
  trigger = node;
}

/** Opens the dialog for `storyId` (the menu item's action). */
export function openStoryPdfDialog(storyId: string): void {
  dialogStore.set({ storyId });
}

function closeDialog() {
  dialogStore.set({ storyId: null });
}

const openStory = () => dialogStore.get().storyId;

type Load =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ready";
      version: StoryPdfVersion;
      routes: StoryPdfRoute[];
      selected: string | null;
    };

/** What the dialog lists: the shown version's routes, the page's chosen route selected. */
async function readChoice(storyId: string, signal: AbortSignal) {
  const shown = await storyShownVersion(storyId);
  const view = shown?.view ?? "publication-live";
  const version = storyPdfVersion(view, shown?.revisionId);
  const manifest =
    shown?.manifest ??
    (version.kind === "unsupported"
      ? null
      : await fetchStoryManifest(storyId, {
          signal,
          ...(version.kind === "draft"
            ? { view: "revision-live" as const }
            : {}),
        }));
  const routes = manifest ? storyPdfRoutes(manifest) : [];
  const chosen = routes.find((r) => r.id === shown?.routeId);
  return {
    version,
    routes,
    selected: (chosen ?? routes[0])?.id ?? null,
  };
}

export function StoryPdfDialog() {
  const storyId = useSyncExternalStore(
    dialogStore.subscribe,
    openStory,
    openStory,
  );
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const base = useId();

  useEffect(() => {
    if (!storyId) return;
    const abort = new AbortController();
    setLoad({ kind: "loading" });
    readChoice(storyId, abort.signal).then(
      (choice) => {
        if (!abort.signal.aborted) setLoad({ kind: "ready", ...choice });
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        setLoad({
          kind: "failed",
          message:
            error instanceof Error && error.message
              ? managedErrorMessage(error)
              : STORY_PDF_LABELS.failed,
        });
      },
    );
    return () => abort.abort();
  }, [storyId]);

  const ready = load.kind === "ready" ? load : null;
  const route = ready?.routes.find((r) => r.id === ready.selected) ?? null;
  const exportable =
    ready !== null && ready.version.kind !== "unsupported" && route !== null;
  const versionName = ready ? storyPdfVersionName(ready.version) : null;

  return (
    <Dialog
      open={storyId !== null}
      onOpenChange={(next) => {
        if (!next) closeDialog();
      }}
    >
      <DialogShell
        size="sm"
        data-slot="story-pdf-dialog"
        title={STORY_PDF_LABELS.dialogTitle}
        description={STORY_PDF_LABELS.dialogDescription}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusSoon(() => trigger);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!storyId || !ready || !route) return;
          closeDialog();
          void downloadStoryPdf(
            storyId,
            ready.version,
            route,
            liveStoryPdfDeps(),
          );
        }}
        primary={{
          label: STORY_PDF_LABELS.confirm,
          disabled: !exportable,
          slot: "story-pdf-confirm",
        }}
        footerStart={
          versionName ? (
            <span
              data-slot="story-pdf-version"
              className="text-caption text-muted-foreground"
            >
              {STORY_PDF_LABELS.version(versionName)}
            </span>
          ) : null
        }
      >
        {load.kind === "loading" ? (
          <StatePanel kind="loading" title={STORY_PDF_LABELS.loading} />
        ) : load.kind === "failed" ? (
          <StatePanel
            kind="error"
            title={STORY_PDF_LABELS.failed}
            description={load.message}
          />
        ) : load.version.kind === "unsupported" ? (
          <p className="text-body text-muted-foreground">
            {STORY_PDF_LABELS.unsupported}
          </p>
        ) : load.routes.length === 0 ? (
          <p className="text-body text-muted-foreground">
            {STORY_PDF_LABELS.noRoutes}
          </p>
        ) : (
          <RadioGroup
            value={load.selected ?? ""}
            onValueChange={(selected) =>
              setLoad((current) =>
                current.kind === "ready" ? { ...current, selected } : current,
              )
            }
            aria-label={STORY_PDF_LABELS.route}
            data-slot="story-pdf-routes"
            className="gap-0 overflow-hidden rounded-lg border border-border"
          >
            {load.routes.map((line, index) => {
              const id = `${base}-${index}`;
              const checked = line.id === load.selected;
              return (
                <label
                  key={line.id}
                  htmlFor={id}
                  data-slot="story-pdf-route"
                  data-route={line.id}
                  data-state={checked ? "checked" : "unchecked"}
                  className="flex min-w-0 cursor-pointer items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0 hover:bg-muted data-[state=checked]:bg-muted"
                >
                  <RadioGroupItem
                    id={id}
                    value={line.id}
                    className="shrink-0"
                  />
                  <span className="min-w-0 flex-1 text-body break-words">
                    {line.title}
                  </span>
                  {line.main && line.title !== STORY_PDF_LABELS.mainRoute ? (
                    <Badge variant="secondary">
                      {STORY_PDF_LABELS.mainRoute}
                    </Badge>
                  ) : null}
                </label>
              );
            })}
          </RadioGroup>
        )}
      </DialogShell>
    </Dialog>
  );
}
