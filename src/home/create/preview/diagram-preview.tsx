/** DG-580: a new diagram, laid out and drawn as its canvas draws it. */
import { useMemo } from "react";
import { CompiledPreview } from "../../../interaction/component-preview";
import { compileText } from "../../../state/compile-text";
import { KindIllustration } from "../../kind-illustrations";
import { kindOfText } from "../../starters";
import { PreviewPicture, type PreviewProps } from "./picture";

export const EMPTY_CANVAS = "Opens as an empty canvas";

export default function DiagramPreview({
  text,
  name,
  onSettled,
}: PreviewProps) {
  const compiled = useMemo(() => {
    try {
      return compileText(text);
    } catch {
      return null;
    }
  }, [text]);
  const graph = compiled?.ok ? compiled.graph : null;
  // A name the drawing does not show leaves the drawing alone.
  const identity = useMemo(
    () => (graph ? JSON.stringify([graph.nodes, graph.edges]) : ""),
    [graph],
  );
  const empty = graph?.nodes.length === 0;
  return (
    <PreviewPicture
      type="diagram"
      text={text}
      failed={!graph}
      settled={
        empty ||
        ((root) =>
          root.querySelector(
            '[data-slot="component-preview-canvas"][data-ready="true"]',
          ) !== null)
      }
      onSettled={onSettled}
      className="bg-background"
    >
      {empty ? (
        <div className="absolute inset-0 grid place-content-center justify-items-center gap-4">
          <KindIllustration
            kind={kindOfText(text)}
            className="w-40 text-muted-foreground opacity-40"
          />
          <p className="text-caption text-muted-foreground">{EMPTY_CANVAS}</p>
        </div>
      ) : (
        <CompiledPreview
          compiled={compiled}
          title={name}
          identity={identity}
          className="h-full rounded-none"
        />
      )}
    </PreviewPicture>
  );
}
