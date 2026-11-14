import { Text } from "@elabs-ai/components-ui";
import { CompiledPreview } from "../interaction/component-preview";
import type { CompiledDiagram } from "../state/compile-text";
import { CoverFrame } from "./landing-parts";
import { usePreviewVisible } from "./use-preview-visible";

/** Cards use the same compiler, layout families and node/edge renderers as the diagram. */
export function DiagramCardPreview({
  compiled,
  title,
  identity,
  loading = false,
  compact = false,
}: {
  compiled: CompiledDiagram | null;
  title: string;
  identity: string;
  loading?: boolean;
  /** The explorer's smaller cards (DG-153): a shorter cover. */
  compact?: boolean;
}) {
  const { ref, visible } = usePreviewVisible();
  return (
    <CoverFrame compact={compact}>
      <div
        ref={ref}
        data-slot="diagram-card-preview"
        className={compact ? "h-32 w-full" : "h-48 w-full"}
      >
        {visible && !loading ? (
          <CompiledPreview
            compiled={compiled}
            title={title}
            identity={identity}
            className="h-full rounded-none"
          />
        ) : (
          <div className="flex h-full items-center justify-center p-4">
            <Text variant="meta" tone="muted">
              Loading diagram preview…
            </Text>
          </div>
        )}
      </div>
    </CoverFrame>
  );
}
