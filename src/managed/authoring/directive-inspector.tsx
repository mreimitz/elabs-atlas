/**
 * DG-139 step 7: the embed inspector bound to the source editor. It learns the caret and the
 * text from the editor's own events (cursor, content, model), and the resolver's references from
 * its parent (`directive-inspector-entry.tsx` reads them from the page). A story target's steps
 * come from DG-138's `useFigureStory`. Choosing a step applies the pure edit (`chooseStep`)
 * through the editor as one undo step; it never touches the text store, so autosave, the undo
 * stack and the preview see an ordinary edit. A read-only editor never edits.
 */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { DocumentReferences } from "../document-embeds";
import { useFigureStory } from "../figures/render-figure";
import { EmbedInspectorView } from "./inspector-view";
import { inspectImageAt } from "./image-inspector";
import { ImageInspectorView } from "./image-inspector-view";
import { PromoteImageDialog } from "./image-promote-dialog";
import { rewriteAttachedImage } from "./image-promote";
import { chooseStep, inspectAt, type InspectorStep } from "./inspector";

const SOURCE = "atlas-authoring-inspector";
/** How long caret movement and typing rest before the section is recomputed. */
export const INSPECTOR_DELAY_MS = 120;

/** The slice of Monaco's editor the inspector uses, so a stub can stand in for it. */
export interface InspectorEditor {
  getModel(): {
    getValue(): string;
    getOffsetAt(position: { lineNumber: number; column: number }): number;
    getPositionAt(offset: number): { lineNumber: number; column: number };
  } | null;
  getPosition(): { lineNumber: number; column: number } | null;
  onDidChangeCursorPosition(listener: () => void): { dispose(): void };
  onDidChangeModelContent(listener: () => void): { dispose(): void };
  onDidChangeModel(listener: () => void): { dispose(): void };
  pushUndoStop(): boolean;
  /** Takes focus back, as when a dialog opened from the inspector closes. */
  focus(): void;
  executeEdits(
    source: string,
    edits: {
      range: {
        startLineNumber: number;
        startColumn: number;
        endLineNumber: number;
        endColumn: number;
      };
      text: string;
    }[],
  ): boolean;
}

interface Caret {
  text: string;
  offset: number;
}

function caretOf(editor: InspectorEditor): Caret | null {
  const model = editor.getModel();
  const position = editor.getPosition();
  if (!model || !position) return null;
  return { text: model.getValue(), offset: model.getOffsetAt(position) };
}

/**
 * Makes the directive at the caret name step `id`: the pure edit, applied through the editor as
 * one undo step. Returns whether an edit was made.
 */
export function applyStep(
  editor: InspectorEditor,
  id: string,
  /** The directive the section shows; the edit is made only if the caret is still in it. */
  shown: { start: number; reference: string | null },
): boolean {
  const current = caretOf(editor);
  const model = editor.getModel();
  if (!current || !model) return false;
  const live = inspectAt(current.text, current.offset, null);
  if (
    !live ||
    live.restricted ||
    live.range[0] !== shown.start ||
    live.reference !== shown.reference
  )
    return false;
  const edit = chooseStep(current.text, current.offset, id);
  if (!edit) return false;
  const from = model.getPositionAt(edit.start);
  const to = model.getPositionAt(edit.end);
  editor.pushUndoStop();
  editor.executeEdits(SOURCE, [
    {
      range: {
        startLineNumber: from.lineNumber,
        startColumn: from.column,
        endLineNumber: to.lineNumber,
        endColumn: to.column,
      },
      text: edit.text,
    },
  ]);
  editor.pushUndoStop();
  return true;
}

function DirectiveInspectorBase({
  editor,
  readOnly,
  references,
  documentId = null,
  promotable = true,
}: {
  editor: InspectorEditor;
  readOnly: boolean;
  references: DocumentReferences | null;
  /** The document being edited; without it an attached image offers no promote. */
  documentId?: string | null;
  /** False for a private copy or draft, whose promote the server refuses: no button. */
  promotable?: boolean;
}) {
  const [caret, setCaret] = useState<Caret | null>(() => caretOf(editor));
  useEffect(() => {
    let handle: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      if (handle !== undefined) clearTimeout(handle);
      handle = setTimeout(() => {
        handle = undefined;
        setCaret(caretOf(editor));
      }, INSPECTOR_DELAY_MS);
    };
    setCaret(caretOf(editor));
    const listeners = [
      editor.onDidChangeCursorPosition(soon),
      editor.onDidChangeModelContent(soon),
      editor.onDidChangeModel(soon),
    ];
    return () => {
      if (handle !== undefined) clearTimeout(handle);
      for (const listener of listeners) listener.dispose();
    };
  }, [editor]);

  // One parse per caret and references; steps add a second only when they arrive.
  const bare = useMemo(
    () => (caret ? inspectAt(caret.text, caret.offset, references) : null),
    [caret, references],
  );
  const part = bare && !bare.restricted ? bare.part : null;
  const anchor = useRef<HTMLDivElement>(null);
  const story = useFigureStory(part, anchor);
  const steps = useMemo<InspectorStep[] | null>(
    () =>
      story.status === "ready"
        ? story.story.steps.map((step) => ({
            number: step.number,
            ...(step.id !== undefined ? { id: step.id } : {}),
            title: step.title,
          }))
        : null,
    [story],
  );
  const model = useMemo(
    () =>
      caret && bare && steps
        ? inspectAt(caret.text, caret.offset, references, steps)
        : bare,
    [caret, bare, references, steps],
  );

  // DG-145: the image under the caret; the promote dialog keeps the image it was opened for.
  const image = useMemo(
    () =>
      caret
        ? inspectImageAt(
            caret.text,
            caret.offset,
            references,
            readOnly || !promotable,
          )
        : null,
    [caret, references, readOnly, promotable],
  );
  const [promoting, setPromoting] = useState<{
    assetId: string;
    alt: string;
  } | null>(null);

  const choose = (id: string) => {
    if (readOnly || !model || model.restricted) return;
    applyStep(editor, id, {
      start: model.range[0],
      reference: model.reference,
    });
  };

  const imageView =
    image && image.kind === "workspace"
      ? image
      : image && image.kind === "attached" && documentId !== null
        ? image
        : null;
  if (!model && !imageView) return null;
  return (
    <>
      {imageView ? (
        <div className="mt-3 first:mt-0">
          <ImageInspectorView
            section={imageView}
            onPromote={() => {
              if (imageView.kind === "attached" && imageView.canPromote)
                setPromoting({
                  assetId: imageView.assetId,
                  alt: imageView.alt,
                });
            }}
          />
        </div>
      ) : null}
      {documentId !== null && promoting ? (
        <PromoteImageDialog
          open
          documentId={documentId}
          assetId={promoting.assetId}
          alt={promoting.alt}
          onOpenChange={(open) => {
            if (!open) setPromoting(null);
          }}
          onPromoted={(created) => {
            rewriteAttachedImage(editor, promoting.assetId, created.id);
          }}
          // Opened from the inspector's Promote button, which may be gone once the reference is
          // rewritten: focus goes back to the editor, as for the media upload dialog.
          returnFocus={() => editor.focus()}
        />
      ) : null}
      {model ? embedSection(model) : null}
    </>
  );

  function embedSection(model: NonNullable<typeof bare>) {
    return (
      <div ref={anchor} className="mt-3 first:mt-0">
        <EmbedInspectorView
          model={model}
          part={part}
          stepsState={
            story.status === "failed"
              ? "failed"
              : story.status === "ready"
                ? "ready"
                : "loading"
          }
          readOnly={readOnly}
          onChoose={choose}
        />
      </div>
    );
  }
}

export const DirectiveInspector = memo(DirectiveInspectorBase);
