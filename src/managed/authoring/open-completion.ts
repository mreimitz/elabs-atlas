/**
 * DG-139/DG-160: open Monaco's suggest widget, or ask it for a new list while it is open.
 * Typing a query in a reference (`::diagram{ref="Zephyrg"}`) must search that query, not just
 * filter the first list: the first list holds at most 50 items, so a person with many documents
 * never saw a match the search would find. Monaco's `editor.action.triggerSuggest` is ignored
 * while the widget is visible (its precondition requires `!suggestWidgetVisible`), so a retrigger
 * goes to the suggest controller, which cancels the open request and makes a new one without
 * closing the widget (`retrigger: true`). React-free.
 */
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";

/** Monaco's suggest controller contribution (`SuggestController.ID`). */
export const SUGGEST_CONTROLLER = "editor.contrib.suggestController";

/** The part of the suggest controller this uses; not in Monaco's public types. */
interface SuggestControllerLike {
  model?: {
    trigger?: (options: { auto: boolean; retrigger: boolean }) => void;
  };
}

export type CompletionEditor = Pick<
  MonacoCodeEditor,
  "trigger" | "getContribution"
>;

/** Open the suggest widget, or re-request its items when it is already open. */
export function openCompletion(editor: CompletionEditor, source: string): void {
  const controller = editor.getContribution(
    SUGGEST_CONTROLLER,
  ) as SuggestControllerLike | null;
  const model = controller?.model;
  if (typeof model?.trigger === "function") {
    model.trigger({ auto: false, retrigger: true });
    return;
  }
  editor.trigger(source, "editor.action.triggerSuggest", {});
}
