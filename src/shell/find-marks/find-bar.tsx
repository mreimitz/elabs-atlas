/**
 * DG-484 step 7 (RS-38 contract 4 section 6a; build spec "After Open"): the find bar, top right
 * of the asset's pane while the shown tab has marks: the words, "n of m", previous, next and
 * clear. F3 and Shift+F3 step; Escape (the marks are a DG-186 app layer, `layer-stack.ts`),
 * clear or the first edit removes the marks and the route's `&find=`; leaving the tab keeps
 * them.
 *
 * `FindLayer` is mounted once in the workspace pane. It starts a tab's finding from the route's
 * `&find=` (a copied link), applies a tab's pending finding the first time Open tab's tab is
 * shown (`pending-finding.ts`), forgets the findings of closed tabs, and draws the shown tab's
 * marks (`use-find-marks.ts`).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { IconButton, TooltipProvider } from "@elabs-ai/components-ui";
import {
  navigate,
  parseRoute,
  useRoute,
  type Route,
} from "../../routes/use-hash";
import { externalDocumentStore } from "../../state/external-documents";
import { markdownTextStore } from "../../managed/editing/use-managed-editing";
import { HOME_TAB, modeStore, routeTabPath } from "../mode-store";
import { pendingFindings } from "../pending-finding";
import { openCommentThread } from "../search-modal/open-thread";
import { WORKSPACE_ID } from "../focus";
import { useLayer } from "../layer-stack";
import {
  findActions,
  findStore,
  sameWords,
  useFindSession,
} from "./find-store";
import { findTargetOf } from "./find-target";
import { useFindMarks } from "./use-find-marks";

export const FIND_BAR_LABELS = {
  region: "Find in this asset",
  count: (n: number, of: number) => `${n} of ${of}`,
  previous: "Previous finding (⇧F3)",
  next: "Next finding (F3)",
  clear: "Clear the marks (esc)",
};

/** The route of the shown tab, without its `&find=`. */
function withoutFind(route: Route): Route | null {
  if ((route.kind !== "doc" && route.kind !== "story") || !route.find)
    return null;
  const next = { ...route };
  delete next.find;
  return next;
}

/** Remove the marks of the tab at `path`, and the `&find=` of the route when it shows it. */
export function clearFinding(path: string): void {
  findActions.clear(path);
  const route = parseRoute(window.location.hash);
  if (routeTabPath(route) !== path) return;
  const next = withoutFind(route);
  if (next) navigate(next, { replace: true });
}

/** A key that belongs to a field or an editor, not to the asset's marks. */
function inEditable(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable=''], [contenteditable='true'], .monaco-editor",
    ),
  );
}

export function FindLayer() {
  const route = useRoute();
  const tabPath = routeTabPath(route);
  const path = tabPath === HOME_TAB ? null : tabPath;
  const routeFind =
    route.kind === "doc" || route.kind === "story" ? route.find : undefined;
  const findKey = routeFind?.join(" ") ?? "";
  const session = useFindSession(path);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const routeRef = useRef(route);
  routeRef.current = route;
  // The part the route names (a section, a focused element): the landing looks there first.
  const targetOf = useCallback(
    () =>
      root
        ? findTargetOf(root, routeRef.current, markdownTextStore.get())
        : null,
    [root],
  );
  const marks = useFindMarks(root, path, session, targetOf);
  const stepRef = useRef(marks.step);
  stepRef.current = marks.step;

  useEffect(() => {
    setRoot(document.getElementById(WORKSPACE_ID));
  }, []);

  // A link with `&find=` (a copied link, Back to it): its tab marks the words.
  useEffect(() => {
    if (path === null || findKey === "") return;
    const words = findKey.split(" ");
    const shown = findStore.get().byPath[path];
    if (!sameWords(shown?.words, words)) findActions.start(path, words);
  }, [path, findKey]);

  // Open tab's findings, applied the first time their tab is shown.
  useEffect(
    () =>
      pendingFindings.watch(
        {
          shownPath: () => routeTabPath(parseRoute(window.location.hash)),
          openPaths: () => modeStore.get().openPaths,
          subscribe: (listener) => {
            window.addEventListener("hashchange", listener);
            const stop = modeStore.subscribe(listener);
            return () => {
              window.removeEventListener("hashchange", listener);
              stop();
            };
          },
        },
        (tab, finding) => {
          // DG-486: a comment thread's Open tab lands on the thread, by its existing path.
          if (finding.thread) {
            openCommentThread(
              finding.thread.documentId,
              finding.thread.threadId,
              { replace: true },
            );
            return;
          }
          findActions.start(tab, finding.words);
          navigate(parseRoute(finding.link), { replace: true });
        },
      ),
    [],
  );

  // A closed tab forgets its finding; the first edit of an asset removes its marks.
  useEffect(() => {
    let open = modeStore.get().openPaths;
    const stopTabs = modeStore.subscribe(() => {
      const next = modeStore.get().openPaths;
      if (next === open) return;
      const closed = open.filter((tab) => !next.includes(tab));
      open = next;
      findActions.forget(closed);
    });
    let documents = externalDocumentStore.get().documents;
    const stopDocuments = externalDocumentStore.subscribe(() => {
      const next = externalDocumentStore.get().documents;
      const before = documents;
      documents = next;
      for (const tab of Object.keys(findStore.get().byPath))
        if (next[tab]?.dirty && !before[tab]?.dirty) clearFinding(tab);
    });
    return () => {
      stopTabs();
      stopDocuments();
    };
  }, []);

  const showing = path !== null && session !== null && marks.count > 0;

  // Typing into the asset's text is its first edit, before any save state changes.
  useEffect(() => {
    if (!root || path === null || session === null) return;
    const onInput = (event: Event) => {
      if (inEditable(event.target)) clearFinding(path);
    };
    root.addEventListener("beforeinput", onInput, true);
    return () => root.removeEventListener("beforeinput", onInput, true);
  }, [root, path, session]);

  // DG-186: the marks are an app layer. Escape closes the topmost open layer only (the shell's
  // keymap pops it): a panel or picture editing opened after the landing closes first, an open
  // dialog or menu keeps its own Escape, and the next Escape removes the marks. On a story the
  // reader takes the layer itself after its own map and selection (`story-escape.ts`).
  useLayer(showing && path !== null, "find-marks", () => {
    if (path !== null) clearFinding(path);
  });

  // F3 and Shift+F3 step.
  useEffect(() => {
    if (!showing || path === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "F3") return;
      event.preventDefault();
      stepRef.current(event.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [showing, path]);

  if (!showing) return null;
  return (
    <FindBar
      words={session.words}
      current={marks.current}
      count={marks.count}
      onStep={marks.step}
      onClear={() => clearFinding(path)}
    />
  );
}

export function FindBar({
  words,
  current,
  count,
  onStep,
  onClear,
}: {
  words: readonly string[];
  current: number;
  count: number;
  onStep: (delta: 1 | -1) => void;
  onClear: () => void;
}) {
  return (
    <TooltipProvider>
      {/* `top` stays auto: the bar sits at the pane's top (its static place in the flex pane),
          16 px down, while `right` reads the pane's positioned parent, whose right edge is the
          pane's. */}
      <div
        role="search"
        aria-label={FIND_BAR_LABELS.region}
        data-find-skip=""
        data-slot="find-bar"
        className="absolute end-6 z-20 mt-4 flex h-9 items-center gap-1 rounded-lg border border-border bg-popover ps-3 pe-1 text-popover-foreground shadow-popover"
      >
        <span className="max-w-[200px] truncate text-caption font-semibold">
          {words.join(" ")}
        </span>
        <span
          aria-live="polite"
          data-find-count=""
          className="ms-2 me-1 text-meta tabular-nums text-muted-foreground"
        >
          {FIND_BAR_LABELS.count(current + 1, count)}
        </span>
        <IconButton
          icon={<ChevronUp aria-hidden="true" />}
          label={FIND_BAR_LABELS.previous}
          variant="ghost"
          size="icon-sm"
          side="bottom"
          data-find-previous=""
          onClick={() => onStep(-1)}
        />
        <IconButton
          icon={<ChevronDown aria-hidden="true" />}
          label={FIND_BAR_LABELS.next}
          variant="ghost"
          size="icon-sm"
          side="bottom"
          data-find-next=""
          onClick={() => onStep(1)}
        />
        <IconButton
          icon={<X aria-hidden="true" />}
          label={FIND_BAR_LABELS.clear}
          variant="ghost"
          size="icon-sm"
          side="bottom"
          data-find-clear=""
          onClick={onClear}
        />
      </div>
    </TooltipProvider>
  );
}
