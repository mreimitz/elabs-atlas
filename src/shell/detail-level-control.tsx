/**
 * DG-234 — the technical lens's detail switch: Faithful | Balanced | Simplified, wired to
 * `detail-level-store.ts`. The lens control's look (a segmented group with a sliding
 * indicator), beside the lens control in the top bar, in the compact bar's options menu and in
 * the published viewer's header. No key of its own (`L` stays the lens key); the arrow keys and
 * Home/End move within the group. Disabled while the visual lens shows, which keeps the level
 * for the way back. View-only: nothing here reaches the document, which the group says through
 * `aria-describedby`; `DetailLevelAnnouncer` says each change in a polite live region.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Rows2, Rows3, Rows4 } from "lucide-react";
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  TooltipProvider,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import { useLens } from "./lens-store";
import {
  DETAIL_LEVELS,
  detailLevelActions,
  useDetailLevel,
  type DetailLevel,
} from "./detail-level-store";
import { isDetailLevel } from "../spec/compile/detail-level";
import { WithTooltip } from "./with-tooltip";

/** The control's strings, in one place (`conventions/i18n-strings`). */
export const DETAIL_LEVEL_LABELS = {
  group: "Detail level",
  viewOnly: "Changes the view only; the file is not edited.",
  faithful: "Faithful",
  faithfulTip: "Faithful: every element and label as written",
  balanced: "Balanced",
  balancedTip: "Balanced: the deepest zones folded to at most 12 elements",
  simplified: "Simplified",
  simplifiedTip:
    "Simplified: at most 7 elements, no subtitles, one word per flow",
  announce: {
    faithful: "Showing every element as written.",
    balanced: "Showing a balanced overview.",
    simplified: "Showing a simplified overview.",
  },
} as const satisfies Record<string, unknown>;

const ICONS = { faithful: Rows4, balanced: Rows3, simplified: Rows2 } as const;
const TIPS = {
  faithful: DETAIL_LEVEL_LABELS.faithfulTip,
  balanced: DETAIL_LEVEL_LABELS.balancedTip,
  simplified: DETAIL_LEVEL_LABELS.simplifiedTip,
} as const;
/** The indicator's offset per level: one cell per step. */
const SLIDE = {
  faithful: "translate-x-0",
  balanced: "translate-x-full",
  simplified: "translate-x-[200%]",
} as const;

/** The group's keys: a step through the levels (wrapping), or the first or last level. */
const LEVEL_KEYS: Readonly<Record<string, number | "first" | "last">> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
  Home: "first",
  End: "last",
};

/** The wide bar's (and the viewer's) segmented Faithful | Balanced | Simplified. */
export function DetailLevelToggle() {
  const level = useDetailLevel();
  const visual = useLens((s) => s.target) === "visual";
  const noteId = useId();
  const set = (next: DetailLevel) => detailLevelActions.set(next);
  return (
    <TooltipProvider>
      <div
        data-slot="lens-control"
        data-kind-lens="detail"
        className="flex items-center gap-1.5"
      >
        <div className="relative">
          <span
            aria-hidden="true"
            data-slot="lens-indicator"
            data-lens={level}
            className={cn(
              "pointer-events-none absolute inset-y-1 start-1 w-[calc((100%-0.5rem)/3)] rounded-md bg-surface-elevated shadow-sm transition-transform duration-base ease-standard motion-reduce:transition-none",
              visual && "opacity-50",
              SLIDE[level],
            )}
          />
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            aria-label={DETAIL_LEVEL_LABELS.group}
            aria-describedby={noteId}
            value={level}
            disabled={visual}
            onValueChange={(value) =>
              value && isDetailLevel(value) && set(value)
            }
            className="relative grid grid-cols-3"
            data-slot="detail-level-control"
            // A radio group moves and chooses with the arrow keys (wrapping) and Home/End,
            // focus following the choice, as the ERD detail switch does.
            onKeyDownCapture={(event) => {
              const step = LEVEL_KEYS[event.key];
              if (step === undefined) return;
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              if (event.shiftKey && typeof step !== "number") return;
              event.preventDefault();
              event.stopPropagation();
              const at = DETAIL_LEVELS.indexOf(level);
              const n = DETAIL_LEVELS.length;
              const next =
                step === "first"
                  ? DETAIL_LEVELS[0]
                  : step === "last"
                    ? DETAIL_LEVELS[n - 1]
                    : DETAIL_LEVELS[(at + step + n) % n];
              if (!next) return;
              set(next);
              event.currentTarget
                .querySelector<HTMLElement>(`[data-detail-level="${next}"]`)
                ?.focus();
            }}
          >
            {DETAIL_LEVELS.map((mode) => {
              const Icon = ICONS[mode];
              return (
                <WithTooltip key={mode} label={TIPS[mode]}>
                  <ToggleGroupItem
                    value={mode}
                    data-detail-level={mode}
                    className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
                  >
                    <Icon aria-hidden="true" />
                    <span className="sr-only">{DETAIL_LEVEL_LABELS[mode]}</span>
                  </ToggleGroupItem>
                </WithTooltip>
              );
            })}
          </ToggleGroup>
        </div>
        <span id={noteId} className="sr-only">
          {DETAIL_LEVEL_LABELS.viewOnly}
        </span>
      </div>
    </TooltipProvider>
  );
}

/** The compact bar's Faithful | Balanced | Simplified entry (see `LensMenuItems`). */
export function DetailLevelMenuItems() {
  const level = useDetailLevel();
  const visual = useLens((s) => s.target) === "visual";
  return (
    <>
      <DropdownMenuLabel>{DETAIL_LEVEL_LABELS.group}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={DETAIL_LEVEL_LABELS.group}
        value={level}
        onValueChange={(value) =>
          isDetailLevel(value) && detailLevelActions.set(value)
        }
      >
        {DETAIL_LEVELS.map((mode) => (
          <DropdownMenuRadioItem key={mode} value={mode} disabled={visual}>
            {DETAIL_LEVEL_LABELS[mode]}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}

/** Says the new level in a polite live region whenever it changes (silent on first show). */
export function DetailLevelAnnouncer() {
  const level = useDetailLevel();
  const [message, setMessage] = useState("");
  const last = useRef<DetailLevel | null>(null);
  useEffect(() => {
    const previous = last.current;
    last.current = level;
    if (previous !== null && previous !== level)
      setMessage(DETAIL_LEVEL_LABELS.announce[level]);
  }, [level]);
  return (
    <span
      role="status"
      aria-live="polite"
      className="sr-only"
      data-slot="detail-level-status"
    >
      {message}
    </span>
  );
}
