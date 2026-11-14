/**
 * DG-160 (owner decision): the `@` menu of the Markdown source editor. It is the visual editor's
 * menu (`MentionPopover`: the same list, order and labels, from the same reads,
 * `useMentionResults`), standing at the `@` in Monaco; the focus stays in the editor, whose keys
 * reach the list first. Choosing writes the picker's directive (`insertSourceMention`) as one undo step;
 * Escape keeps the typed text and keeps the menu closed for that `@word` until it goes.
 */
import { useEffect, useReducer, useRef, useState } from "react";
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";
import { MentionPopover } from "../../document-editor/mention-menu";
import { useMentionResults } from "../reference-picker/use-mentions";
import {
  insertSourceMention,
  mentionAt,
  type SourceMention,
} from "./source-mention";

export function SourceMentionMenu({
  editor,
  selfId,
  source,
}: {
  editor: MonacoCodeEditor;
  selfId: string | null;
  /** The edit source the insert is written with. */
  source: string;
}) {
  const [run, setRun] = useState<SourceMention | null>(null);
  // The `@` whose menu Escape closed, until the run at the caret is another one.
  const dismissed = useRef<{ line: number; from: number } | null>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    const update = () => {
      const next = mentionAt(editor);
      const closed = dismissed.current;
      if (
        closed &&
        (!next || next.line !== closed.line || next.from !== closed.from)
      )
        dismissed.current = null;
      setRun(next && !dismissed.current ? next : null);
    };
    const typing = editor.onDidChangeModelContent(update);
    const moving = editor.onDidChangeCursorPosition(update);
    // The menu follows the `@` when the editor scrolls.
    const scrolling = editor.onDidScrollChange(redraw);
    update();
    return () => {
      typing.dispose();
      moving.dispose();
      scrolling.dispose();
      setRun(null);
    };
  }, [editor]);

  const query = run ? run.query : null;
  const results = useMentionResults(query, selfId);
  let keyTarget: HTMLElement | null = null;
  let rect: DOMRect | null = null;
  if (run) {
    keyTarget = editor.getDomNode();
    const at = editor.getScrolledVisiblePosition({
      lineNumber: run.line,
      column: run.from,
    });
    const box = keyTarget?.getBoundingClientRect();
    if (at && box)
      rect = new DOMRect(box.left + at.left, box.top + at.top, 1, at.height);
  }
  return (
    <MentionPopover
      query={query}
      results={results}
      keyTarget={keyTarget}
      rect={rect}
      onChoose={(spec) => {
        setRun(null);
        insertSourceMention(editor, spec, source);
      }}
      onClose={() => {
        if (run) dismissed.current = { line: run.line, from: run.from };
        setRun(null);
      }}
    />
  );
}
