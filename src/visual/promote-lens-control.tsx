/**
 * DG-93 D4b — the "Promote lens to marketecture diagram" action: one menu item, in the wide bar's
 * More menu and the compact bar's options menu (DG-284, owner decision 2026-11-01: the toolbar
 * icon left the canvas controls). It reads the visual lens exactly as the canvas
 * draws it (`visualSnapshot`, the file's style), writes a **new** marketecture file next to the
 * source with `createUniqueFile` (never an overwrite: `-2`, `-3`, … when the name is taken) and
 * opens it. The source document, its text and its history are never touched, so the action is
 * available in Edit and View and in either lens; it needs a compiled, current architecture file
 * that has a path (an untitled draft has no folder and nothing a tile could reference).
 *
 * DG-111 step 4: the write is a `PromoteTarget`. A workspace file gets the local target below; a
 * hosted document gets `hostedPromoteTarget`, which creates a new document pinned to the
 * source's saved revision. The control, its gates and `promoteLens` are the same for both.
 */
import { PresentationIcon } from "lucide-react";
import { DropdownMenuItem, toast } from "@elabs-ai/components-ui";
import { diagramStore, useDiagram } from "../state/diagram-store";
import { isManagedPath } from "../state/managed-path";
import { diagramKind } from "../spec/dialect/types";
import { useResolvedStyle } from "../style/react-style";
import type { ResolvedStyle } from "../style/types";
import { ICON_NAMES } from "../icons/icon-names";
import { createUniqueFile } from "../workspace/client";
import { workspaceActions } from "../workspace/workspace-store";
import { openDoc } from "../shell/mode-store";
import { focusDocTab } from "../shell/focus";
import { useRoute } from "../routes/use-hash";
import {
  managedDocumentStore,
  useShownManagedDocument,
  type ShownManagedDocument,
} from "../managed/document-store";
import { hostedPromoteTarget } from "../managed/promote-target";
import { visualSnapshot } from "./snapshot";
import { PROMOTE_UI, promoteLens, type PromoteTarget } from "./promote-lens";

const LABELS = {
  failed: "Could not promote the lens",
  created: (path: string) => `Created ${path}`,
} as const;

/** Local mode: a new workspace file next to the source (`-2`, `-3`, … when the name is taken). */
function localTarget(path: string, title: string | undefined): PromoteTarget {
  return {
    sourcePath: path,
    title,
    async write(result) {
      const created = await createUniqueFile(
        result.folder,
        result.stem,
        result.text,
      );
      void workspaceActions.refreshTree().catch(() => undefined);
      return { path: created, label: created };
    },
  };
}

/** Where the shown document's promotion goes, or null when it cannot be written now. */
function targetFor(
  path: string,
  text: string,
  title: string | undefined,
  shown: ShownManagedDocument | null,
): PromoteTarget | null {
  if (!isManagedPath(path)) return localTarget(path, title);
  return hostedPromoteTarget(shown?.path === path ? shown : null, text, title);
}

/** Whether the shown document can be promoted now. */
function usePromotable(): boolean {
  const route = useRoute();
  const drilling = route.kind === "doc" && Boolean(route.into?.length);
  const shown = useShownManagedDocument(useDiagram((s) => s.path));
  return useDiagram(
    (s) =>
      !drilling &&
      s.path !== null &&
      s.compiled.ok &&
      s.compiledText === s.text &&
      s.compiled.ast !== null &&
      diagramKind(s.compiled.ast) === "architecture" &&
      targetFor(s.path, s.text, s.compiled.ast.title, shown) !== null,
  );
}

/** Promote the shown document's lens; resolves once the new file is open (or a toast says why). */
export async function promoteCurrentLens(style: ResolvedStyle): Promise<void> {
  const current = diagramStore.get();
  const ast = current.compiled.ast;
  if (
    !current.path ||
    !ast ||
    !current.compiled.ok ||
    current.compiledText !== current.text ||
    diagramKind(ast) !== "architecture"
  )
    return;
  const target = targetFor(
    current.path,
    current.text,
    ast.title,
    managedDocumentStore.get().shown,
  );
  if (!target) return;
  try {
    const { lens } = visualSnapshot(ast, style.hero, style.visual);
    const result = lens
      ? promoteLens(
          {
            lens,
            sourcePath: target.sourcePath,
            title: target.title,
            description: ast.description,
          },
          ICON_NAMES,
        )
      : null;
    if (!result) {
      toast.error(LABELS.failed, { description: PROMOTE_UI.unavailable });
      return;
    }
    const { path, label } = await target.write(result);
    toast.success(LABELS.created(label));
    openDoc(path, { mode: "edit" });
    focusDocTab(path);
  } catch (error) {
    toast.error(LABELS.failed, {
      description: error instanceof Error ? error.message : String(error),
    });
  }
}

export function PromoteLensMenuItem() {
  const style = useResolvedStyle(useDiagram((s) => s.drawn.ast));
  const promotable = usePromotable();
  return (
    <DropdownMenuItem
      disabled={!promotable}
      data-slot="promote-lens-item"
      onSelect={() => void promoteCurrentLens(style)}
    >
      <PresentationIcon aria-hidden="true" />
      {PROMOTE_UI.action}
    </DropdownMenuItem>
  );
}
