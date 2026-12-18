/**
 * DG-293 map cards and DG-226 history: a scene's schematic (the sketch card's preview band),
 * drawn from the `CardPreview` that `card-preview.ts` decides from the scene's own data. The
 * map's preview band draws it when no thumbnail is given; the history and compare scene tiles
 * draw it when the DG-226 thumbnail service gives no picture (a failed or unavailable render).
 *
 * The one drawing for both: the studio map (src/story-studio/studio-map.tsx) imports it, so the
 * map card and the history tile show a scene the same way.
 */
import { cn } from "@elabs-ai/components-ui";
import {
  ChartLine,
  CircleCheck,
  Image as ImageIcon,
  Lock,
  Play,
  Shapes,
  Unlink,
} from "lucide-react";
import type { CardPreview } from "./card-preview";

/**
 * A scene's schematic, drawn in the band's own 292×134 box from the scene's data (the mockup's
 * `.slide-mini`, box-wire-centre and browser frame). A section's band shows the same drawing
 * scaled down for each member.
 */
export function CardSchematic({ preview }: { preview: CardPreview }) {
  switch (preview.kind) {
    case "slide":
      return (
        <div
          data-slot="studio-schematic"
          data-schematic="slide"
          className="flex h-full flex-col items-start justify-center gap-1.5 overflow-hidden bg-card px-5 py-3 *:shrink-0"
        >
          {preview.kicker ? (
            <span className="max-w-full truncate text-eyebrow text-muted-foreground uppercase">
              {preview.kicker}
            </span>
          ) : null}
          <strong
            data-slot="studio-schematic-title"
            className="line-clamp-2 max-w-[20ch] font-semibold text-foreground text-subtitle leading-tight"
          >
            {preview.title ?? ""}
          </strong>
          {preview.lede ? (
            <span className="line-clamp-1 max-w-[35ch] text-caption text-muted-foreground leading-snug">
              {preview.lede}
            </span>
          ) : null}
          <span
            aria-hidden="true"
            className="mt-1 h-1 w-10 rounded-full bg-primary"
          />
        </div>
      );
    case "diagram":
      return (
        <div
          data-slot="studio-schematic"
          data-schematic="diagram"
          className="relative flex h-full flex-col items-center justify-center gap-2"
        >
          <div className="relative flex items-center gap-6">
            <span
              aria-hidden="true"
              className="absolute inset-x-4 top-1/2 h-0.5 -translate-y-1/2 bg-muted-foreground/60"
            />
            {preview.boxes.map((label, i) => (
              <span
                key={i}
                data-slot="studio-schematic-box"
                data-focal={i === 1 || undefined}
                className={cn(
                  "relative flex h-9 w-16 items-center justify-center truncate rounded-sm border px-1 font-semibold text-caption",
                  i === 1
                    ? "border-primary bg-primary text-primary-foreground"
                    : label
                      ? "border-border bg-card text-foreground"
                      : "border-dashed border-muted-foreground/60 bg-muted",
                )}
              >
                <span className="truncate">{label}</span>
              </span>
            ))}
          </div>
          <CircleCheck aria-hidden="true" className="size-5 text-primary" />
        </div>
      );
    case "document":
      return (
        <div
          data-slot="studio-schematic"
          data-schematic="document"
          className="flex h-full items-center justify-center"
        >
          <div className="flex h-24 w-40 flex-col gap-1.5 rounded-sm border bg-card px-3 py-2.5">
            {preview.heading ? (
              <span className="truncate font-semibold text-caption">
                {preview.heading}
              </span>
            ) : (
              <span className="h-2 w-2/3 rounded-full bg-foreground/60" />
            )}
            {[100, 92, 96, 70].map((w) => (
              <span
                key={w}
                className="h-1.5 rounded-full bg-muted-foreground/30"
                style={{ width: `${w}%` }}
              />
            ))}
          </div>
        </div>
      );
    case "demo":
      return (
        <div
          data-slot="studio-schematic"
          data-schematic="demo"
          className="flex h-full flex-col"
        >
          <div className="flex h-6 shrink-0 items-center gap-1 border-b bg-card px-3">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                aria-hidden="true"
                className="size-1.5 rounded-full bg-muted-foreground/60"
              />
            ))}
            <span
              data-slot="studio-schematic-host"
              className="ml-2 min-w-0 truncate text-caption text-muted-foreground"
            >
              {preview.host ?? ""}
            </span>
          </div>
          <div className="grid flex-1 grid-cols-3 gap-2 px-5 py-3">
            {[60, 40, 55].map((h, i) => (
              <div key={i} className="flex flex-col justify-between gap-2">
                <span className="h-5 rounded-sm border bg-card" />
                <span
                  className="rounded-sm bg-primary/30"
                  style={{ height: `${h}%` }}
                />
              </div>
            ))}
          </div>
        </div>
      );
    case "media": {
      const Icon = {
        chart: ChartLine,
        whiteboard: Shapes,
        image: ImageIcon,
        video: Play,
      }[preview.media];
      return (
        <div
          data-slot="studio-schematic"
          data-schematic={preview.media}
          className="flex h-full items-center justify-center"
        >
          <span className="flex h-20 w-32 items-center justify-center rounded-sm border bg-card text-muted-foreground">
            <Icon aria-hidden="true" className="size-6" />
          </span>
        </div>
      );
    }
    case "source-unavailable":
      return (
        <div
          data-slot="studio-schematic"
          data-schematic="source-unavailable"
          className="flex h-full items-center justify-center text-muted-foreground"
        >
          <Unlink aria-hidden="true" className="size-5" />
        </div>
      );
    default:
      return (
        <div
          data-slot="studio-schematic"
          data-schematic="unavailable"
          className="flex h-full items-center justify-center text-muted-foreground"
        >
          <Lock aria-hidden="true" className="size-5" />
        </div>
      );
  }
}
