/** DG-140 D3: the quiet hint box a document's guidance is drawn in (brand tokens only). */
import type { ReactNode } from "react";
import { Lightbulb } from "lucide-react";
import { Text } from "@elabs-ai/components-ui";

export function GuidanceBlock({ children }: { children?: ReactNode }) {
  return (
    <aside
      role="note"
      aria-label="Guidance"
      data-slot="document-guidance"
      className="my-4 flex gap-3 rounded-md border border-dashed border-border bg-muted/40 px-4 py-3 text-body text-muted-foreground"
    >
      <Lightbulb aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Text variant="eyebrow" tone="muted">
          Guidance
        </Text>
        {children}
      </div>
    </aside>
  );
}
