import { useMemo, useSyncExternalStore } from "react";
import { LayoutTemplate } from "lucide-react";
import { DiffEditor } from "@elabs-ai/components-editor";
import {
  Dialog,
  DropdownMenuItem,
  Text,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { historyActions } from "../state/history";
import { createStore } from "../state/create-store";
import { diagramStore, editActions, useDiagram } from "../state/diagram-store";
import { currentMode, useDocMode } from "../shell/mode-store";
import { lensStore, useLens } from "../shell/lens-store";
import { currentComponentFiles } from "../state/component-files";
import { catalogVersion } from "../catalog/catalog-bundle";
import { DialogShell } from "../shell/dialog-shell";
import { useResolvedStyle } from "../style/react-style";
import type { ResolvedStyle } from "../style/types";
import { visualSnapshot } from "./snapshot";
import { materializeVisual } from "./materialize";

/**
 * The visual layout preview: what saving a visual layout would write, shown as a diff before it
 * is applied. DG-164 S2: it opens from a menu entry only (the edit bar's Layout menu, the compact
 * bar's options menu); `VisualLayoutControls` renders the dialog and stays mounted.
 */
const LABELS = {
  action: "Visual layout preview…",
  title: "Save a visual layout",
  reset: "Rebuild the visual layout",
  description:
    "Review the layout before saving. You can then customize its boxes, lanes and processes in YAML.",
  resetDescription:
    "This replaces the hand-tuned visual layout with a fresh layout from the technical diagram. Review the changes before applying.",
  stale:
    "The diagram changed. Close this preview and open it again to review the latest layout.",
  unchanged: "The visual layout already matches the diagram.",
  cancel: "Cancel",
  apply: "Apply layout",
  preview: "Visual layout changes",
} as const;
interface Preview {
  original: string;
  modified: string;
  path: string | null;
  load: number;
  files: ReturnType<typeof currentComponentFiles>;
  catalog: number;
  replace: boolean;
  styleKey: string;
  error?: string;
}
const previewStore = createStore<{ preview: Preview | null }>({
  preview: null,
});
const close = () => previewStore.set({ preview: null });
function editable() {
  const lens = lensStore.get();
  return (
    currentMode() === "edit" &&
    lens.position === 0 &&
    lens.target === "technical"
  );
}
/** What opened the preview, so focus goes back there when it closes. */
let lastOpener: HTMLElement | null = null;
/** The control that opened the preview; a menu item stands for the trigger of its menu. */
function openerOf(source: HTMLElement | null): HTMLElement | null {
  const menu = source?.closest<HTMLElement>('[role="menu"]');
  const trigger = menu?.getAttribute("aria-labelledby");
  return (trigger ? document.getElementById(trigger) : null) ?? source;
}
/** What saving a visual layout would write now, or null when the diagram cannot have one. */
function previewOf(style: ResolvedStyle): Preview | null {
  const current = diagramStore.get();
  if (
    !editable() ||
    !current.compiled.ok ||
    current.compiledText !== current.text ||
    !current.compiled.ast
  )
    return null;
  const ast = current.compiled.ast;
  const derived = visualSnapshot(
    { ...ast, visual: undefined },
    style.hero,
    style.visual,
  );
  const problem = derived.issues.find((issue) => issue.severity === "error");
  const result = problem
    ? { ok: false as const, reason: problem.message }
    : materializeVisual(current.text, derived.lens);
  return {
    original: current.text,
    modified: result.ok ? result.text : current.text,
    path: current.path,
    load: current.loadCount,
    files: currentComponentFiles(),
    catalog: catalogVersion(),
    replace: ast.visual !== undefined,
    styleKey: JSON.stringify([style.hero, style.visual]),
    ...(!result.ok ? { error: result.reason } : {}),
  };
}
function requestPreview(style: ResolvedStyle, source: HTMLElement | null) {
  const preview = previewOf(style);
  if (!preview) return;
  lastOpener = openerOf(source);
  previewStore.set({ preview });
}
/**
 * DG-164 S2: the entry is disabled, with its reason under it, when the preview would change
 * nothing. A menu renders its items only while it is open, so the preview is worked out then.
 */
export function VisualLayoutMenuItem({
  disabled = false,
}: {
  disabled?: boolean;
}) {
  const style = useResolvedStyle(useDiagram((s) => s.drawn.ast));
  const ready = useDiagram((s) => s.compiled.ok && s.compiledText === s.text);
  const text = useDiagram((s) => s.text);
  const unchanged = useMemo(() => {
    if (disabled || !ready) return false;
    const preview = previewOf(style);
    return (
      preview !== null &&
      !preview.error &&
      preview.original === preview.modified
    );
    // `text` stands for the diagram the preview reads from its store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, ready, style, text]);
  return (
    <DropdownMenuItem
      disabled={disabled || !ready || unchanged}
      data-slot="visual-layout-preview"
      onSelect={(event) =>
        requestPreview(style, event.currentTarget as HTMLElement)
      }
    >
      <LayoutTemplate aria-hidden="true" />
      {unchanged ? (
        // The disabled-with-reason entry, as More's (`ManagedFileMenuItems`).
        <span className="flex flex-col">
          <span>{LABELS.action}</span>
          <span className="text-meta text-muted-foreground">
            {LABELS.unchanged}
          </span>
        </span>
      ) : (
        LABELS.action
      )}
    </DropdownMenuItem>
  );
}
/** The preview dialog. Always mounted: the menu entries open it. */
export function VisualLayoutControls() {
  const { preview } = useSyncExternalStore(
    previewStore.subscribe,
    previewStore.get,
  );
  const state = useDiagram((s) => s);
  const style = useResolvedStyle(state.drawn.ast);
  const mode = useDocMode();
  const position = useLens((s) => s.position);
  const mobile = useIsMobile();
  const stale =
    preview !== null &&
    (preview.styleKey !== JSON.stringify([style.hero, style.visual]) ||
      state.text !== preview.original ||
      state.path !== preview.path ||
      state.loadCount !== preview.load ||
      currentComponentFiles() !== preview.files ||
      catalogVersion() !== preview.catalog ||
      mode !== "edit" ||
      position !== 0);
  const changed = preview && preview.original !== preview.modified;
  const apply = () => {
    if (!preview || stale || !editable()) return;
    const applied = historyActions.transaction(() =>
      editActions.applyEdit((text) =>
        text === preview.original ? preview.modified : null,
      ),
    );
    if (applied) close();
  };
  return (
    <>
      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogShell
          size="xl"
          title={preview?.replace ? LABELS.reset : LABELS.title}
          description={
            preview?.replace ? LABELS.resetDescription : LABELS.description
          }
          bodyClassName="flex flex-col gap-4"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            lastOpener?.focus();
          }}
          secondary={{ label: LABELS.cancel }}
          primary={{
            label: LABELS.apply,
            disabled: stale || !!preview?.error || !changed,
            onClick: apply,
          }}
        >
          {preview ? (
            <DiffEditor
              original={preview.original}
              modified={preview.modified}
              language="yaml"
              readOnly
              renderSideBySide={!mobile}
              height="min(55dvh, 32rem)"
              ariaLabel={LABELS.preview}
            />
          ) : null}
          {stale || preview?.error || !changed ? (
            <Text role="status" variant="meta">
              {stale ? LABELS.stale : (preview?.error ?? LABELS.unchanged)}
            </Text>
          ) : null}
        </DialogShell>
      </Dialog>
    </>
  );
}
