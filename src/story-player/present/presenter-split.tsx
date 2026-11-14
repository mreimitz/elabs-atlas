/** Presenter-local layout only: no story, navigation or audience state is stored here. */
import { useRef, type ComponentRef, type ReactNode } from "react";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@elabs-ai/components-ui";

const SPLITS = {
  columns: {
    direction: "horizontal",
    label: "Resize slide and notes columns",
    start: "scene-column",
    end: "notes-column",
    initial: 60,
    minimum: [30, 30],
  },
  "current-map": {
    direction: "vertical",
    label: "Resize current slide and story map",
    start: "current",
    end: "map",
    initial: 60,
    minimum: [30, 20],
  },
  "previews-notes": {
    direction: "vertical",
    label: "Resize scene previews and notes",
    start: "previews",
    end: "notes",
    initial: 40,
    minimum: [25, 30],
  },
} as const;

/**
 * Keep the exact same host elements across the phone breakpoint. In compact mode the
 * wrappers stop participating in layout, rather than unmounting the live scene and media.
 * The library retains the desktop ratios in this mounted presentation only; nothing is
 * persisted, so a new presentation starts with the defaults.
 */
export function PresenterSplit({
  name,
  phone,
  start,
  end,
}: {
  name: keyof typeof SPLITS;
  phone: boolean;
  start: ReactNode;
  end: ReactNode;
}) {
  const config = SPLITS[name];
  const group = useRef<ComponentRef<typeof ResizablePanelGroup>>(null);
  const compact = phone ? { display: "contents" } : undefined;
  return (
    <ResizablePanelGroup
      ref={group}
      direction={config.direction}
      data-present-split={name}
      className="min-h-0 min-w-0"
      style={compact}
    >
      <ResizablePanel
        id={`present-${config.start}`}
        order={1}
        data-present-panel={config.start}
        defaultSize={config.initial}
        minSize={config.minimum[0]}
        className="min-h-0 min-w-0"
        style={compact}
      >
        {start}
      </ResizablePanel>
      <ResizableHandle
        data-present-resize={name}
        aria-label={config.label}
        aria-orientation={
          config.direction === "horizontal" ? "vertical" : "horizontal"
        }
        aria-description="Drag or use arrow keys to resize. Double-click to reset."
        disabled={phone}
        tabIndex={phone ? -1 : 0}
        aria-hidden={phone || undefined}
        withHandle
        className="mx-2 shrink-0 hover:ring-2 hover:ring-ring data-[resize-handle-state=drag]:ring-2 data-[resize-handle-state=drag]:ring-ring data-[panel-group-direction=vertical]:mx-0 data-[panel-group-direction=vertical]:my-2 max-sm:hidden"
        onDoubleClick={() =>
          group.current?.setLayout([config.initial, 100 - config.initial])
        }
      />
      <ResizablePanel
        id={`present-${config.end}`}
        order={2}
        data-present-panel={config.end}
        defaultSize={100 - config.initial}
        minSize={config.minimum[1]}
        className="min-h-0 min-w-0"
        style={compact}
      >
        {end}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
