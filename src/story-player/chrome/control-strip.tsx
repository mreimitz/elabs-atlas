/**
 * The story control strip (DG-289 scope 7; shared by DG-291's presenter and DG-292's Explore):
 * it draws the controller's available operations (`Navigator.available`) with the labels the
 * controller computed ("Next scene", "Return to Architecture", "Continue main story"), the key
 * of each from the story keyboard map, and the reader's progress ("4 of 6 main scenes visited",
 * revisits never counted). It holds no navigation state: every press calls `onOperation`.
 *
 * - Desktop: Back and Return, the scene title and progress, then Go to, Explore (one branch: a
 *   button; several: a labelled list, an unavailable branch listed with its title withheld),
 *   Continue main story, Continue and Map.
 * - Phone (under 640 px): Continue, Return and Map, the rest behind "More"; a Return that
 *   goes where Continue goes is shown once, as Continue.
 * - Short labels keep one row; long ones wrap the controls onto a second row.
 * - A frame scene adds "Leave frame", always visible: a cross-origin frame may swallow Escape.
 * - One scene: Continue is disabled ("End of story"). A story without routes: Story overview
 *   only. Long labels are cut with an ellipsis; the full text stays the accessible name.
 * - Placed before the stage in the tab order by its host, so a frame never traps the keyboard.
 * - DG-364: the reader's one bar below the scene passes its route dots as `rail` and draws the
 *   scene title in its bar above (`hideTitle`): the dots take the title's place, between Back
 *   and the next button, which names the next scene.
 *
 * `.claude/rules/ui-controls.md` (owner decision 2026-11-22), as the pad (`story-pad.tsx`) draws
 * it: Continue is the one accent control; Back, Return, Explore, Map and More are bare icons
 * (Explore on the gray plate, a detour waits; Map on it while open); a control that names a
 * destination the icon could not (Continue main story, Go to, a section, Story overview, Start
 * the main route, Leave frame) is a gray plate with its label. No borders, no key chips: each
 * control's name and shortcut are in its tooltip.
 */
import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  EllipsisVertical,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type {
  ExploreChoice,
  KeyOperation,
  Operation,
  OperationId,
  Progress,
} from "../navigation";
import { ariaKeysFor, keyNamesFor } from "./story-keys";

/** Below this width the strip shows Continue, Return and Map only (Tailwind's `sm`). */
export const STRIP_WIDE_QUERY = "(min-width: 640px)";
export const END_OF_STORY_LABEL = "End of story";
export const UNAVAILABLE_CHOICE_LABEL = "Unavailable";

export interface ControlStripProps {
  readonly operations: readonly Operation[];
  readonly sceneTitle: string;
  readonly progress?: Progress | null;
  /** The scene is an external frame: show "Leave frame" outside it. */
  readonly frameExit?: boolean;
  /** The story has no route (a stale manifest): Story overview only. */
  readonly routeless?: boolean;
  readonly mapOpen?: boolean;
  /** A one-line notice (a discarded session, the detour limit). */
  readonly notice?: string | null;
  /** The Explore list (several branches), controlled so `↓` can open it. */
  readonly exploreOpen?: boolean;
  onExploreOpenChange?(open: boolean): void;
  onOperation(operation: Operation, choice?: ExploreChoice): void;
  onMap(): void;
  onOverview?(): void;
  onLeaveFrame?(): void;
  /** DG-364: the route's dots, drawn where the title would be. */
  readonly rail?: ReactNode;
  /** DG-364: the host draws the scene title (and progress) itself. */
  readonly hideTitle?: boolean;
}

function useWide(): boolean {
  const query = () =>
    typeof window === "undefined" || typeof window.matchMedia !== "function"
      ? true
      : window.matchMedia(STRIP_WIDE_QUERY).matches;
  const [wide, setWide] = useState(query);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(STRIP_WIDE_QUERY);
    const update = () => setWide(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return wide;
}

/**
 * A control's tooltip: its name, then its shortcut (the one place the key is shown).
 *
 * `menuOpen` marks a menu's trigger. A closing menu hands focus back to its trigger, and that
 * focus is not a request for the tooltip: shown, it would take the next `Esc` (a tooltip closes
 * first), so `Esc` would no longer close the map or go back. The tooltip stays closed until the
 * pointer leaves the trigger or the focus moves on.
 */
function Tip({
  label,
  keyOp,
  menuOpen,
  children,
}: {
  readonly label: string;
  readonly keyOp?: KeyOperation;
  readonly menuOpen?: boolean;
  readonly children: ReactNode;
}) {
  const key = keyOp ? keyNamesFor(keyOp)[0] : undefined;
  const [open, setOpen] = useState(false);
  const quiet = useRef(false);
  const wasOpen = useRef(false);
  // A layout effect: it runs before the menu's focus scope hands the focus back.
  useLayoutEffect(() => {
    if (wasOpen.current && !menuOpen) quiet.current = true;
    wasOpen.current = Boolean(menuOpen);
  }, [menuOpen]);
  const wake = () => {
    quiet.current = false;
  };
  const control =
    menuOpen === undefined
      ? {}
      : {
          open: open && !menuOpen,
          onOpenChange: (next: boolean) => {
            if (next && quiet.current) return;
            setOpen(next);
          },
        };
  return (
    <Tooltip {...control}>
      <TooltipTrigger asChild onBlur={wake} onPointerLeave={wake}>
        {children}
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[24rem]">
        {label}
        {key ? (
          <span data-tooltip-shortcut className="ms-2 text-background/70">
            {key}
          </span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}

type ButtonProps = Omit<
  ComponentProps<typeof Button>,
  "children" | "variant" | "size"
>;

interface StripButtonProps extends ButtonProps {
  readonly slot: string;
  readonly label: string;
  readonly keyOp?: KeyOperation;
  /** A bare icon; without one, the label on the gray plate (or the accent). */
  readonly icon?: LucideIcon;
  readonly primary?: boolean;
  /** An icon on the gray plate: a detour waits, or the map is open. */
  readonly plate?: boolean;
  readonly grow?: boolean;
}

/** One strip control; forwards its ref so a menu or a tooltip can be its trigger. */
const StripButton = forwardRef<HTMLButtonElement, StripButtonProps>(
  function StripButton(
    {
      slot,
      label,
      keyOp,
      icon: Icon,
      primary,
      plate,
      grow,
      className,
      ...rest
    },
    ref,
  ) {
    const pressed = rest["aria-pressed"] === true;
    return (
      <Button
        ref={ref}
        type="button"
        variant={
          primary
            ? "default"
            : Icon && !plate && !pressed
              ? "ghost"
              : "secondary"
        }
        size={Icon ? "icon" : "default"}
        data-story-control={slot}
        aria-label={label}
        aria-keyshortcuts={keyOp ? ariaKeysFor(keyOp) || undefined : undefined}
        {...rest}
        className={cn(
          Icon ? "shrink-0" : "min-w-0",
          !Icon && (grow ? "flex-1 sm:flex-none" : "shrink-0"),
          className,
        )}
      >
        {Icon ? (
          <Icon aria-hidden="true" />
        ) : (
          <span className="min-w-0 max-w-[16rem] truncate">{label}</span>
        )}
      </Button>
    );
  },
);

interface ControlProps {
  readonly slot: string;
  readonly label: string;
  readonly keyOp?: KeyOperation;
  readonly icon?: LucideIcon;
  readonly primary?: boolean;
  readonly plate?: boolean;
  readonly disabled?: boolean;
  readonly pressed?: boolean;
  readonly grow?: boolean;
  readonly onClick?: () => void;
}

function Control({ label, keyOp, pressed, ...props }: ControlProps) {
  return (
    <Tip label={label} keyOp={keyOp}>
      <StripButton
        label={label}
        keyOp={keyOp}
        aria-pressed={pressed}
        {...props}
      />
    </Tip>
  );
}

const choiceLabel = (choice: ExploreChoice) =>
  choice.unavailable ? UNAVAILABLE_CHOICE_LABEL : choice.label;

export function ControlStrip({
  operations,
  sceneTitle,
  progress,
  frameExit,
  routeless,
  mapOpen,
  notice,
  exploreOpen,
  onExploreOpenChange,
  onOperation,
  onMap,
  onOverview,
  onLeaveFrame,
  rail,
  hideTitle,
}: ControlStripProps) {
  const wide = useWide();
  const [moreOpen, setMoreOpen] = useState(false);
  const find = (op: OperationId) => operations.find((o) => o.op === op);
  const all = (op: OperationId) => operations.filter((o) => o.op === op);
  const go = (operation: Operation, choice?: ExploreChoice) => () =>
    onOperation(operation, choice);

  const back = find("back");
  const ret = find("return");
  const explore = find("explore");
  const cont = find("continue");
  const main = find("continue-main");
  const overview = find("overview");
  const startMain = find("start-main-route");
  const gotos = all("goto");
  const sections = all("section-entry");
  const choices = explore?.choices ?? [];
  const severalBranches = choices.length > 1;

  // `↓` with several branches: the list opens where it lives (More on a phone).
  useEffect(() => {
    if (exploreOpen && !wide) setMoreOpen(true);
  }, [exploreOpen, wide]);

  const progressText =
    progress && progress.total > 0
      ? `${progress.visited} of ${progress.total} main scenes visited`
      : null;

  const title = hideTitle ? (
    rail ? (
      <div
        data-slot="story-control-rail"
        className="min-w-0 flex-1 basis-full sm:min-w-[10rem] sm:basis-0"
      >
        {rail}
      </div>
    ) : (
      <div className="min-w-0 flex-1" aria-hidden="true" />
    )
  ) : (
    <div className="min-w-0 flex-1 basis-full sm:min-w-[16rem] sm:basis-0">
      <p
        className="truncate text-body font-medium text-foreground"
        data-story-scene-title
        title={sceneTitle}
      >
        {sceneTitle}
      </p>
      {progressText ? (
        <p className="truncate text-meta text-muted-foreground">
          {progressText}
        </p>
      ) : null}
    </div>
  );

  const noticeLine = notice ? (
    <p
      role="status"
      className="basis-full truncate text-meta text-muted-foreground"
      title={notice}
    >
      {notice}
    </p>
  ) : null;

  const leaveFrame = frameExit ? (
    <Control
      slot="leave-frame"
      label="Leave frame"
      keyOp="leave-frame"
      onClick={onLeaveFrame}
    />
  ) : null;

  const mapControl = (
    <Control
      slot="map"
      label="Map"
      keyOp="map"
      icon={Workflow}
      pressed={Boolean(mapOpen)}
      onClick={onMap}
    />
  );

  const continueControl = (
    <Control
      slot="continue"
      label={cont?.label ?? END_OF_STORY_LABEL}
      keyOp="continue"
      primary
      grow
      disabled={!cont}
      onClick={cont ? go(cont) : undefined}
    />
  );

  // A Return that goes where Continue goes ("Return to …" at a branch end) is shown once, as
  // Continue, at every width: two controls with one name read as two actions. Up still returns.
  const returnDuplicates =
    ret && cont && cont.to === ret.to && cont.label === ret.label;
  const returnControl =
    ret && !returnDuplicates ? (
      <Control
        slot="return"
        label={ret.label}
        keyOp="return"
        icon={ArrowUp}
        onClick={go(ret)}
      />
    ) : null;

  const shell = (children: ReactNode) => (
    <nav
      aria-label="Story controls"
      data-slot="story-control-strip"
      data-layout={wide ? "wide" : "narrow"}
      className="flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-2 border-t border-border bg-background px-3 py-1.5"
    >
      <TooltipProvider>{children}</TooltipProvider>
    </nav>
  );

  const runOverview = overview ? go(overview) : onOverview;

  if (routeless)
    return shell(
      <>
        {title}
        {noticeLine}
        <Control
          slot="overview"
          label="Story overview"
          keyOp="overview"
          onClick={runOverview}
        />
      </>,
    );

  if (!wide) {
    const rest: { key: string; label: string; run: () => void }[] = [];
    if (back) rest.push({ key: "back", label: back.label, run: go(back) });
    if (main) rest.push({ key: "main", label: main.label, run: go(main) });
    for (const g of gotos)
      rest.push({ key: `goto-${g.edgeId}`, label: g.label, run: go(g) });
    for (const s of sections)
      rest.push({ key: `section-${s.to}`, label: s.label, run: go(s) });
    if (overview)
      rest.push({ key: "overview", label: overview.label, run: go(overview) });
    if (startMain)
      rest.push({ key: "start", label: startMain.label, run: go(startMain) });
    const open = moreOpen;
    const setOpen = (next: boolean) => {
      setMoreOpen(next);
      if (!next && exploreOpen) onExploreOpenChange?.(false);
    };
    return shell(
      <>
        {title}
        {noticeLine}
        <div className="flex w-full min-w-0 items-center gap-2">
          {leaveFrame}
          {returnControl}
          {continueControl}
          {mapControl}
          {rest.length || choices.length ? (
            <DropdownMenu open={open} onOpenChange={setOpen}>
              <Tip label="More story controls" menuOpen={open}>
                <DropdownMenuTrigger asChild>
                  <StripButton
                    slot="more"
                    label="More story controls"
                    icon={EllipsisVertical}
                  />
                </DropdownMenuTrigger>
              </Tip>
              <DropdownMenuContent align="end" className="max-w-[90vw]">
                {rest.map((item) => (
                  <DropdownMenuItem
                    key={item.key}
                    onSelect={item.run}
                    className="truncate"
                  >
                    {item.label}
                  </DropdownMenuItem>
                ))}
                {choices.length && explore ? (
                  <>
                    {rest.length ? <DropdownMenuSeparator /> : null}
                    <DropdownMenuLabel>Explore</DropdownMenuLabel>
                    {choices.map((choice) => (
                      <DropdownMenuItem
                        key={choice.edgeId}
                        disabled={choice.unavailable}
                        onSelect={go(explore, choice)}
                        className="truncate"
                      >
                        {choiceLabel(choice)}
                      </DropdownMenuItem>
                    ))}
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </>,
    );
  }

  return shell(
    <>
      {leaveFrame}
      {back ? (
        <Control
          slot="back"
          label={back.label}
          keyOp="back"
          icon={ArrowLeft}
          onClick={go(back)}
        />
      ) : null}
      {returnControl}
      {title}
      {noticeLine}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {overview ? (
          <Control
            slot="overview"
            label={overview.label}
            keyOp="overview"
            onClick={go(overview)}
          />
        ) : null}
        {startMain ? (
          <Control
            slot="start-main-route"
            label={startMain.label}
            onClick={go(startMain)}
          />
        ) : null}
        {sections.map((s) => (
          <Control
            key={s.to}
            slot="section-entry"
            label={s.label}
            onClick={go(s)}
          />
        ))}
        {gotos.map((g) => (
          <Control key={g.edgeId} slot="goto" label={g.label} onClick={go(g)} />
        ))}
        {explore && !severalBranches && choices[0] ? (
          <Control
            slot="explore"
            label={choiceLabel(choices[0])}
            keyOp="explore"
            icon={ArrowDown}
            plate={!choices[0].unavailable}
            disabled={choices[0].unavailable}
            onClick={go(explore, choices[0])}
          />
        ) : null}
        {explore && severalBranches ? (
          <DropdownMenu
            open={Boolean(exploreOpen)}
            onOpenChange={(next) => onExploreOpenChange?.(next)}
          >
            <Tip
              label={`Explore, ${choices.length} branches`}
              keyOp="explore"
              menuOpen={Boolean(exploreOpen)}
            >
              <DropdownMenuTrigger asChild>
                <StripButton
                  slot="explore"
                  label={`Explore, ${choices.length} branches`}
                  keyOp="explore"
                  icon={ArrowDown}
                  plate
                />
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end" className="max-w-[28rem]">
              <DropdownMenuLabel>Explore a branch</DropdownMenuLabel>
              {choices.map((choice) => (
                <DropdownMenuItem
                  key={choice.edgeId}
                  disabled={choice.unavailable}
                  onSelect={go(explore, choice)}
                  className="truncate"
                >
                  {choiceLabel(choice)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {main ? (
          <Control slot="continue-main" label={main.label} onClick={go(main)} />
        ) : null}
        {continueControl}
        {mapControl}
      </div>
    </>,
  );
}
