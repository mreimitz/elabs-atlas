/**
 * DG-139 step 3: draws the title decorations in an editor with Monaco's public decorations API
 * (`after` injected text: never part of the model, never saved). The editor is a structural
 * subset of Monaco's, so a stub can stand in for it in tests.
 */
import type { DocumentReferences } from "../document-embeds";
import { titleDecorations } from "./title-decorations";

export interface DecorationEditor {
  getModel(): { getValue(): string } | null;
  createDecorationsCollection(): {
    // `never`: Monaco's own parameter type is accepted without importing it here.
    set(decorations: never): unknown;
    clear(): void;
  };
  onDidChangeModelContent(listener: () => void): { dispose(): void };
  onDidChangeModel(listener: () => void): { dispose(): void };
}

export interface DecorationSource {
  references(): DocumentReferences | null;
  titles(): ReadonlyMap<string, string>;
  /** Typing rests this long before the titles are recomputed. */
  delay: number;
}

export interface TitleDrawing {
  /** Draw now (new references or titles). */
  redraw(): void;
  /** Stop listening and remove every decoration. */
  dispose(): void;
}

export function attachTitleDecorations(
  editor: DecorationEditor,
  source: DecorationSource,
): TitleDrawing {
  const collection = editor.createDecorationsCollection();
  let handle: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const draw = () => {
    handle = undefined;
    if (disposed) return;
    const model = editor.getModel();
    if (!model) return collection.clear();
    const found = titleDecorations({
      text: model.getValue(),
      references: source.references(),
      inserted: source.titles(),
    });
    // Plain objects of Monaco's IModelDeltaDecoration shape.
    const decorations = found.map((item) => ({
      range: {
        startLineNumber: item.line,
        startColumn: item.column,
        endLineNumber: item.line,
        endColumn: item.column,
      },
      options: {
        showIfCollapsed: true,
        after: {
          content: item.text,
          inlineClassName: "atlas-reference-title",
          // The class has a margin; Monaco's monospace fast path must measure it.
          inlineClassNameAffectsLetterSpacing: true,
        },
      },
    }));
    collection.set(decorations as never);
  };
  const soon = () => {
    if (handle !== undefined) clearTimeout(handle);
    handle = setTimeout(draw, source.delay);
  };
  const typing = editor.onDidChangeModelContent(soon);
  const swapping = editor.onDidChangeModel(draw);
  draw();
  return {
    redraw: draw,
    dispose() {
      disposed = true;
      if (handle !== undefined) clearTimeout(handle);
      typing.dispose();
      swapping.dispose();
      collection.clear();
    },
  };
}
