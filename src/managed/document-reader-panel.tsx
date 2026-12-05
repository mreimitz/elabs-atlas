import type { CSSProperties, ReactNode } from "react";
import { X } from "lucide-react";
import { IconButton, useCollapsiblePanel } from "@elabs-ai/components-ui";

/** Reading-specific chrome over the same published collapse primitive as the inspectors. */
export function DocumentReaderPanel({
  open,
  width = "18rem",
  header,
  footer,
  closeLabel,
  onClose,
  children,
}: {
  open: boolean;
  width?: string;
  header: ReactNode;
  footer: ReactNode;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useCollapsiblePanel({
    side: "right",
    containerPosition: "inset",
    open,
    widthClassName: "w-(--document-panel-width)",
    spacerCollapsedClassName: "group-data-[state=collapsed]:w-0",
    containerSlideClassNames: {
      left: "left-0 group-data-[state=collapsed]:left-[calc(var(--document-panel-width)*-1)]",
      right:
        "right-0 group-data-[state=collapsed]:right-[calc(var(--document-panel-width)*-1)]",
    },
  });
  return (
    <div
      data-slot="document-reader-panel"
      className="group relative h-full overflow-hidden"
      style={{ "--document-panel-width": width } as CSSProperties}
      inert={!open}
      {...panel.attrs}
    >
      <div className={panel.spacerClassName} />
      <div
        data-slot="document-panel-container"
        className={panel.containerClassName}
      >
        <header data-slot="document-panel-header">
          {header}
          <IconButton
            label={closeLabel}
            icon={<X aria-hidden="true" />}
            size="icon-sm"
            variant="ghost"
            data-slot="document-panel-close"
            onClick={onClose}
          />
        </header>
        <div data-slot="document-panel-body">{children}</div>
        {footer}
      </div>
    </div>
  );
}
