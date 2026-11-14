/**
 * DG-95 E5 — the ERD view-mode switch: All columns, Keys or Names.
 *
 * View state only: no URL part, no file text, no undo entry. The authored `detail:` (else
 * `columns`) is what a file shows; a choice made here overrides it for that one document
 * (keyed like the view-mode overrides, `overrideDocKey`: a workspace path or a share link's own
 * id) until the page reloads. Choosing the authored detail clears the choice.
 *
 * The file wins for good once its own `detail:` changes. This module watches every compile
 * (`diagramStore`, as `view-overrides-store.ts` does) and drops a document's choice the moment its
 * authored detail differs from the last one seen for that document (kept per document, also
 * across compiles that are not an ERD), so a round
 * trip (columns → keys → columns) never brings a stale choice back. A choice also remembers the
 * authored detail it was made over (`over`): reopened after an edit made elsewhere, a document
 * whose detail is no longer that one shows the file's.
 *
 * Kept apart from `lens-store.ts`, `sequence-lens-store.ts` and `marketecture-lens-store.ts`, so
 * a tab switch between kinds never leaks one kind's state into another. The editor's live view
 * and drill-down previews draw the authored detail; the canvas and the published viewer draw
 * this choice, so the published picture equals the canvas picture for the same view mode.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { diagramStore } from "../state/diagram-store";
import { overrideDocKey } from "../state/override-key";
import { parseRoute } from "../routes/use-hash";
import { ERD_DETAILS, type ErdDetail } from "../spec/flow-spec/erd";

export type { ErdDetail };

interface Choice {
  /** What this viewer chose. */
  detail: ErdDetail;
  /** The file's own detail when the choice was made: a different one drops the choice. */
  over: ErdDetail;
}

export const erdDetailStore = createStore<{
  choices: Readonly<Record<string, Choice>>;
}>({ choices: {} });

/** What is drawn: the choice while it was made over the file's current detail, else the file's. */
export function effectiveErdDetail(
  choice: Choice | undefined,
  authored: ErdDetail,
): ErdDetail {
  return choice && choice.over === authored ? choice.detail : authored;
}

export const erdDetailActions = {
  /** Show `detail` for the document `key` whose file says `authored`. */
  set(key: string, detail: ErdDetail, authored: ErdDetail) {
    const { choices } = erdDetailStore.get();
    const current = choices[key];
    if (detail === authored) {
      if (!current) return;
      const next = { ...choices };
      delete next[key];
      erdDetailStore.set({ choices: next });
      return;
    }
    if (current?.detail === detail && current.over === authored) return;
    erdDetailStore.set({
      choices: { ...choices, [key]: { detail, over: authored } },
    });
  },
  /** The next mode in the switch's order (All columns → Keys → Names → All columns). */
  cycle(key: string, authored: ErdDetail) {
    const shown = effectiveErdDetail(
      erdDetailStore.get().choices[key],
      authored,
    );
    const next =
      ERD_DETAILS[(ERD_DETAILS.indexOf(shown) + 1) % ERD_DETAILS.length]!;
    erdDetailActions.set(key, next, authored);
  },
};

/** The detail drawn for document `key` whose file says `authored`. */
export function useErdDetail(key: string, authored: ErdDetail): ErdDetail {
  return useSyncExternalStore(erdDetailStore.subscribe, () =>
    effectiveErdDetail(erdDetailStore.get().choices[key], authored),
  );
}

/**
 * The shown document's key and its file's detail, read from the stores (the keyboard shortcut
 * and the controls use it). `null` when the shown document is not a drawn ERD.
 */
export function shownErdDocument(): {
  key: string;
  authored: ErdDetail;
} | null {
  const { path, drawn } = diagramStore.get();
  const erd = drawn.erd;
  if (!erd) return null;
  // No window in Node (tests): no share link to tell documents apart by.
  const hash = typeof window === "undefined" ? "" : window.location.hash;
  const route = parseRoute(hash);
  return {
    key: overrideDocKey(path, route.kind === "doc" ? route.share : undefined),
    authored: erd.detail,
  };
}

/**
 * Per document (its key), the authored detail at its last ERD compile: what a change is measured
 * from. Kept through compiles that are not an ERD (refine 2: a kind detour to architecture and
 * back must not forget that the detail moved in between).
 */
const baseline = new Map<string, ErdDetail>();

function dropChoice(key: string) {
  const { choices } = erdDetailStore.get();
  if (!choices[key]) return;
  const next = { ...choices };
  delete next[key];
  erdDetailStore.set({ choices: next });
}

/** Every compile: the shown document's authored detail changed → its choice is dropped. */
diagramStore.subscribe(() => {
  const shown = shownErdDocument();
  if (!shown) return;
  const before = baseline.get(shown.key);
  if (before !== undefined && before !== shown.authored) dropChoice(shown.key);
  baseline.set(shown.key, shown.authored);
});
