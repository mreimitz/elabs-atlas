/**
 * DG-95 E5 — the ERD view-mode switch: All columns | Keys | Names, wired to
 * `erd-detail-store.ts`. The lens control's look (a segmented group with a sliding indicator)
 * and key (`L`, which cycles the three), in the top bar, the compact bar's options menu and the
 * published viewer's header. View-only: nothing here reaches the document, which the group says
 * through `aria-describedby`; `ErdDetailAnnouncer` says each change in a polite live region,
 * whichever control (or the key) made it.
 */
import { useEffect, useId, useRef, useState } from "react";
import { KeyRound, PanelTop, Rows3 } from "lucide-react";
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  TooltipProvider,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import { useDiagram } from "../state/diagram-store";
import { overrideDocKey } from "../state/override-key";
import { useRoute } from "../routes/use-hash";
import { ERD_DETAILS, type ErdDetail } from "../spec/flow-spec/erd";
import { erdDetailActions, useErdDetail } from "./erd-detail-store";
import { WithTooltip } from "./with-tooltip";

/** The control's strings, in one place (`conventions/i18n-strings`). */
export const ERD_DETAIL_LABELS = {
  group: "Detail",
  viewOnly: "Changes the view only; the file is not edited.",
  columns: "All columns",
  columnsTip: "All columns: every column of every table (L)",
  keys: "Keys",
  keysTip: "Keys: primary keys, foreign keys and related columns (L)",
  names: "Names",
  namesTip: "Names: table names only (L)",
  announce: {
    columns: "Showing all columns.",
    keys: "Showing keys and related columns.",
    names: "Showing table names only.",
  },
} as const satisfies Record<string, unknown>;

const ICONS = { columns: Rows3, keys: KeyRound, names: PanelTop } as const;
const TIPS = {
  columns: ERD_DETAIL_LABELS.columnsTip,
  keys: ERD_DETAIL_LABELS.keysTip,
  names: ERD_DETAIL_LABELS.namesTip,
} as const;
/** The indicator's offset per mode: one cell per step. */
const SLIDE = {
  columns: "translate-x-0",
  keys: "translate-x-full",
  names: "translate-x-[200%]",
} as const;

/** The group's keys: a step through the modes (wrapping), or the first or last mode. */
const DETAIL_KEYS: Readonly<Record<string, number | "first" | "last">> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
  Home: "first",
  End: "last",
};

const isDetail = (value: string): value is ErdDetail =>
  (ERD_DETAILS as readonly string[]).includes(value);

/** The shown ERD document's key, its authored detail and the detail drawn; null off an ERD. */
function useShownErd(): {
  key: string;
  authored: ErdDetail;
  detail: ErdDetail;
} | null {
  const authored = useDiagram((s) => s.drawn.erd?.detail);
  const path = useDiagram((s) => s.path);
  const route = useRoute();
  const key = overrideDocKey(
    path,
    route.kind === "doc" ? route.share : undefined,
  );
  const detail = useErdDetail(key, authored ?? "columns");
  return authored === undefined ? null : { key, authored, detail };
}

/** The wide bar's (and the viewer's) segmented All columns | Keys | Names. */
export function ErdDetailToggle({ shortcut = true }: { shortcut?: boolean }) {
  const shown = useShownErd();
  const noteId = useId();
  if (!shown) return null;
  const { key, authored, detail } = shown;
  return (
    <TooltipProvider>
      <div
        data-slot="lens-control"
        data-kind-lens="erd"
        className="flex items-center gap-1.5"
      >
        <div className="relative">
          <span
            aria-hidden="true"
            data-slot="lens-indicator"
            data-lens={detail}
            className={cn(
              "pointer-events-none absolute inset-y-1 start-1 w-[calc((100%-0.5rem)/3)] rounded-md bg-surface-elevated shadow-sm transition-transform duration-base ease-standard motion-reduce:transition-none",
              SLIDE[detail],
            )}
          />
          <ToggleGroup
            type="single"
            variant="segmented"
            size="sm"
            aria-label={ERD_DETAIL_LABELS.group}
            aria-describedby={noteId}
            value={detail}
            onValueChange={(value) =>
              value &&
              isDetail(value) &&
              erdDetailActions.set(key, value, authored)
            }
            className="relative grid grid-cols-3"
            data-slot="erd-detail-control"
            // Refine 1: a radio group moves and chooses with the arrow keys (Left/Right, wrapping)
            // and Home/End, focus following the choice. Handled here, before the toggle's own
            // roving focus, which did not move in this group (the other kinds' segmented toggles
            // are a shared follow-up).
            onKeyDownCapture={(event) => {
              const step = DETAIL_KEYS[event.key];
              if (step === undefined) return;
              // Refine 2: a modified key is someone else's shortcut (Alt+Left is the browser's
              // Back, Cmd+Left a line start, Shift+Home a selection): let it through untouched.
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              if (event.shiftKey && typeof step !== "number") return;
              event.preventDefault();
              event.stopPropagation();
              const at = ERD_DETAILS.indexOf(detail);
              const n = ERD_DETAILS.length;
              const next =
                step === "first"
                  ? ERD_DETAILS[0]
                  : step === "last"
                    ? ERD_DETAILS[n - 1]
                    : ERD_DETAILS[(at + step + n) % n];
              if (!next) return;
              erdDetailActions.set(key, next, authored);
              event.currentTarget
                .querySelector<HTMLElement>(`[data-erd-detail="${next}"]`)
                ?.focus();
            }}
          >
            {ERD_DETAILS.map((mode) => {
              const Icon = ICONS[mode];
              const item = (
                <ToggleGroupItem
                  key={mode}
                  value={mode}
                  aria-keyshortcuts={shortcut ? "L" : undefined}
                  data-erd-detail={mode}
                  className="size-8 min-w-8 p-0 aria-checked:bg-transparent aria-checked:shadow-none"
                >
                  <Icon aria-hidden="true" />
                  <span className="sr-only">{ERD_DETAIL_LABELS[mode]}</span>
                </ToggleGroupItem>
              );
              return (
                <WithTooltip
                  key={mode}
                  label={shortcut ? TIPS[mode] : TIPS[mode].replace(" (L)", "")}
                >
                  {item}
                </WithTooltip>
              );
            })}
          </ToggleGroup>
        </div>
        <span id={noteId} className="sr-only">
          {ERD_DETAIL_LABELS.viewOnly}
        </span>
      </div>
    </TooltipProvider>
  );
}

/** The compact bar's All columns | Keys | Names entry (see `LensMenuItems` in top-bar.tsx). */
export function ErdDetailMenuItems() {
  const shown = useShownErd();
  if (!shown) return null;
  const { key, authored, detail } = shown;
  return (
    <>
      <DropdownMenuLabel>{ERD_DETAIL_LABELS.group}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={ERD_DETAIL_LABELS.group}
        value={detail}
        onValueChange={(value) =>
          isDetail(value) && erdDetailActions.set(key, value, authored)
        }
      >
        {ERD_DETAILS.map((mode) => (
          <DropdownMenuRadioItem key={mode} value={mode}>
            {ERD_DETAIL_LABELS[mode]}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}

/**
 * Says the new view mode in a polite live region whenever the drawn detail of the shown ERD
 * changes for the same document (a control, the `L` key, or the file's own `detail:` edited).
 * Silent when a document opens. Always mounted on an ERD page, so the compact menu and the key
 * are announced too.
 */
export function ErdDetailAnnouncer() {
  const shown = useShownErd();
  const [message, setMessage] = useState("");
  const last = useRef<{ key: string; detail: ErdDetail } | null>(null);
  const key = shown?.key;
  const detail = shown?.detail;
  useEffect(() => {
    if (key === undefined || detail === undefined) {
      last.current = null;
      return;
    }
    const previous = last.current;
    last.current = { key, detail };
    if (previous?.key === key && previous.detail !== detail)
      setMessage(ERD_DETAIL_LABELS.announce[detail]);
    else if (previous?.key !== key) setMessage("");
  }, [key, detail]);
  return (
    <span
      role="status"
      aria-live="polite"
      className="sr-only"
      data-slot="erd-detail-status"
    >
      {message}
    </span>
  );
}
