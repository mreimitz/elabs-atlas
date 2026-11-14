/**
 * DG-196: the chart editor's preview, drawn exactly as the page draws it (`ChartDrawing`), at
 * full, half or card width and in the light, dark or print theme. Its title, subtitle and
 * source lines are buttons that open the field that edits them; its bars, slices, points and
 * a scale's segments open the section that edits them.
 */
import { cn } from "@elabs-ai/components-ui";
import type {
  ChartDatapointClickHandler,
  ChartSelectionStatesResolver,
} from "@elabs-ai/components-charts";
import type { ChartModel } from "../../blocks/brand-blocks";
import { ChartDrawing } from "../../blocks/chart-block";
import { Choices } from "./controls";
import { CHART_EDITOR_LABELS as L } from "./labels";
import type { Draft, Theme, Width } from "./model";
import { schemeAttributes } from "../../../themes/app-theme";

export type PreviewPart = "title" | "dek" | "source";

const WIDTH_CLASS: Record<Width, string> = {
  full: "max-w-[720px]",
  half: "max-w-[360px]",
  card: "max-w-[300px]",
};

/** The width and theme choices, beside the preview's label. */
export function PreviewActions({
  width,
  onWidth,
  theme,
  onTheme,
}: {
  width: Width;
  onWidth: (width: Width) => void;
  theme: Theme;
  onTheme: (theme: Theme) => void;
}) {
  return (
    <>
      <Choices
        name="width"
        label="Width"
        value={width}
        options={(["full", "half", "card"] as const).map((v) => ({
          value: v,
          label: L.width[v],
        }))}
        onChange={onWidth}
      />
      <Choices
        name="theme"
        label="Theme"
        value={theme}
        options={(["light", "dark", "print"] as const).map((v) => ({
          value: v,
          label: L.theme[v],
        }))}
        onChange={onTheme}
      />
    </>
  );
}

export function ChartPreview({
  draft,
  model,
  width,
  theme,
  textSelected,
  onPart,
  onDatapointClick,
  selectionStates,
}: {
  draft: Draft;
  model: ChartModel;
  width: Width;
  theme: Theme;
  /** Title & text is the section open: its lines are drawn selected. */
  textSelected: boolean;
  onPart: (part: PreviewPart) => void;
  onDatapointClick: ChartDatapointClickHandler;
  selectionStates: ChartSelectionStatesResolver | undefined;
}) {
  const textLine = (
    key: PreviewPart,
    text: string,
    placeholder: string,
    className: string,
  ) => (
    <button
      type="button"
      data-preview-part={key}
      onClick={() => onPart(key)}
      className={cn(
        "focus-ring rounded-sm text-left hover:bg-surface-muted",
        textSelected && "ring-1 ring-ring",
        !text && "text-muted-foreground/60 italic",
        className,
      )}
    >
      {text || placeholder}
    </button>
  );
  return (
    <div
      {...schemeAttributes(theme === "dark" ? "dark" : "light")}
      data-print-preview={theme === "print" || undefined}
      data-slot="atlas-chart-editor-stage"
      className={cn(
        "flex min-h-0 flex-1 items-start justify-center rounded-md border border-border p-6",
        theme === "print"
          ? "bg-white text-black"
          : "bg-background text-foreground",
      )}
    >
      <figure
        data-preview=""
        data-decoration={theme === "print" ? "10" : undefined}
        className={cn("m-0 flex w-full flex-col gap-2", WIDTH_CLASS[width])}
      >
        {textLine(
          "title",
          draft.title,
          L.fields.title,
          "text-body font-semibold",
        )}
        {textLine(
          "dek",
          draft.head.dek ?? "",
          L.fields.dek,
          "text-caption text-muted-foreground",
        )}
        {model.problem ? (
          <p role="note" className="text-caption text-muted-foreground">
            {model.problem}
          </p>
        ) : (
          <ChartDrawing
            model={model}
            onDatapointClick={onDatapointClick}
            selectionStates={selectionStates}
          />
        )}
        <figcaption className="flex flex-col gap-0.5 text-caption text-muted-foreground">
          {draft.caption ? <span>{draft.caption}</span> : null}
          {textLine(
            "source",
            draft.head.source ? `Source: ${draft.head.source}` : "",
            L.fields.source,
            "",
          )}
          {draft.head.method ? (
            <span data-part="method">{draft.head.method}</span>
          ) : null}
        </figcaption>
      </figure>
    </div>
  );
}
