/**
 * DG-542 (slice B2): the "Export whiteboard" dialog. Opened from the bar's Export (the whole
 * board) or from the editor's quick menu (the selection). A PNG of one place, or a PDF of the
 * frames and steps the person picks, in the order they arrange the preview's pages.
 *
 * The preview is drawn from the board already on screen, in the chosen theme, at once: the file
 * itself comes from the server (`runBoardExport`). It stays open while the file is made, with
 * Cancel aborting the request, and on a failure it says why and offers to try again. A server
 * without a render service says so once; the dialog then stops offering Export in this tab.
 *
 * Under 600 px wide the board offers no export, and the dialog closes if the window narrows.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Checkbox,
  Dialog,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ToggleGroup,
  ToggleGroupItem,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { focusSoon } from "../../shell/focus";
import { createStore } from "../../state/create-store";
import { saveBlob } from "../../io/export";
import { managedClient } from "../../managed/store";
import {
  exportPngSize,
  holdsPlacedItem,
  WHITEBOARD_PLACED_NOTE,
} from "../../spec/whiteboard-export.mjs";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { schemeAttributes } from "../../themes/app-theme";
import { sceneOfText, type Scene } from "../scene";
import { BoardExportPicture } from "./board-export-picture";
import {
  BOARD_EXPORT_LABELS as L,
  boardExportChoices,
  movePage,
  pdfPagesProblem,
  pdfRequest,
  pngRequest,
  pngTargetBox,
  runBoardExport,
  selectionBox,
  type BoardExportChoice,
  type BoardExportDeps,
  type BoardExportScale,
  type BoardExportTheme,
  type BoardPngTarget,
} from "./board-export";

/** The live dependencies: the hosted client, the browser download and the app's toast. */
function liveDeps(): BoardExportDeps {
  return {
    client: managedClient(),
    saveBlob,
    done: (message) => void toast.success(message),
  };
}

interface Opened {
  readonly boardId: string;
  /** The editor's selection when opened from the quick menu, else empty. */
  readonly selection: readonly string[];
}

const dialogStore = createStore<{ open: Opened | null }>({ open: null });

/** The control that opened the dialog; focus returns there when it closes. */
let trigger: HTMLElement | null = null;

/** This server answered that it has no render service: said once per tab. */
let unavailable = false;

/**
 * Opens the dialog for `boardId`, with the editor's selection when there is one. Focus returns to
 * `opener` when it closes (else to what had focus): a menu item is gone by then, so a menu passes
 * the control that opened the menu.
 */
export function openBoardExportDialog(
  boardId: string,
  selection: readonly string[] = [],
  opener?: HTMLElement | null,
): void {
  trigger =
    opener ??
    (typeof document !== "undefined"
      ? (document.activeElement as HTMLElement | null)
      : null);
  dialogStore.set({ open: { boardId, selection: [...selection] } });
}

function closeDialog() {
  dialogStore.set({ open: null });
}

const openState = () => dialogStore.get().open;

/** Which board the dialog is open for, and on which objects (for tests and the page). */
export const boardExportOpened = (): Opened | null => openState();

const NARROW = "(width < 600px)";
const isNarrow = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia &&
  window.matchMedia(NARROW).matches;
function subscribeNarrow(listener: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const query = window.matchMedia(NARROW);
  query.addEventListener?.("change", listener);
  return () => query.removeEventListener?.("change", listener);
}

/** Whether the board is too narrow to offer an export (under 600 px). */
export function useNarrowBoard(): boolean {
  return useSyncExternalStore(subscribeNarrow, isNarrow, () => false);
}

/** The scheme the page is drawn in now: the dialog's first theme. */
function currentTheme(): BoardExportTheme {
  return typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-color-scheme") === "dark"
    ? "dark"
    : "light";
}

type Format = "png" | "pdf";
type Status =
  | { kind: "idle" }
  | { kind: "exporting" }
  | { kind: "failed"; message: string };

/** A4 landscape, as the PDF prints each page. */
const SHEET_RATIO = "297 / 210";

/** The value of the PNG target select: the selection, the board or `frame:<id>`. */
function targetValue(target: BoardPngTarget): string {
  return target.kind === "frame" ? `frame:${target.id}` : target.kind;
}

export function BoardExportDialog({
  boardId,
  text,
}: {
  readonly boardId: string;
  /** The board's text as it is on screen; read only while the dialog is open. */
  readonly text: string;
}) {
  const opened = useSyncExternalStore(
    dialogStore.subscribe,
    openState,
    openState,
  );
  const narrow = useNarrowBoard();
  const wanted = opened !== null && opened.boardId === boardId;
  const scene = useMemo(() => {
    if (!wanted) return null;
    const result = sceneOfText(text);
    return result.ok ? result.scene : null;
  }, [wanted, text]);
  const open = wanted && scene !== null;

  useEffect(() => {
    if (wanted && narrow) closeDialog();
  }, [wanted, narrow]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeDialog();
      }}
    >
      {open && opened && scene ? (
        <BoardExportBody
          key={`${opened.boardId}:${opened.selection.join(",")}`}
          boardId={boardId}
          scene={scene}
          selection={opened.selection}
        />
      ) : null}
    </Dialog>
  );
}

function BoardExportBody({
  boardId,
  scene,
  selection,
}: {
  readonly boardId: string;
  readonly scene: Scene;
  readonly selection: readonly string[];
}) {
  const id = useId();
  const choices = useMemo(() => boardExportChoices(scene), [scene]);
  const frames = choices.filter((c) => c.type === "frame");
  const chosenBox = useMemo(
    () => selectionBox(scene, selection),
    [scene, selection],
  );
  const [format, setFormat] = useState<Format>("png");
  const [target, setTarget] = useState<BoardPngTarget>(() =>
    chosenBox ? { kind: "selection", box: chosenBox } : { kind: "board" },
  );
  const [scale, setScale] = useState<BoardExportScale>(2);
  const [theme, setTheme] = useState<BoardExportTheme>(currentTheme);
  const [pages, setPages] = useState<readonly string[]>([]);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [announce, setAnnounce] = useState("");
  const [stopped, setStopped] = useState(unavailable);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const byToken = useMemo(
    () => new Map(choices.map((c) => [c.token, c])),
    [choices],
  );
  // A page that left the board (it was edited meanwhile) leaves the list too.
  const ordered = pages
    .map((token) => byToken.get(token))
    .filter((c): c is BoardExportChoice => !!c);
  const pngBox = pngTargetBox(scene, target);
  const problem =
    format === "pdf"
      ? pdfPagesProblem(ordered.length)
      : pngBox
        ? null
        : L.empty;
  const exporting = status.kind === "exporting";

  const submit = async () => {
    if (problem || exporting || stopped) return;
    const input =
      format === "png"
        ? pngRequest(target, theme, scale)
        : pdfRequest(ordered, theme);
    const controller = new AbortController();
    abort.current = controller;
    setStatus({ kind: "exporting" });
    const outcome = await runBoardExport(
      boardId,
      input,
      liveDeps(),
      controller.signal,
    );
    if (abort.current !== controller) return;
    abort.current = null;
    if (outcome.kind === "saved") {
      closeDialog();
      return;
    }
    if (outcome.kind === "cancelled") {
      setStatus({ kind: "idle" });
      return;
    }
    if (outcome.reason === "unavailable") {
      unavailable = true;
      setStopped(true);
    }
    setStatus({ kind: "failed", message: outcome.message });
  };

  const toggle = (token: string, on: boolean) =>
    setPages((current) =>
      on
        ? current.includes(token)
          ? current
          : [...current, token]
        : current.filter((t) => t !== token),
    );

  const allChosen = choices.length > 0 && ordered.length === choices.length;
  const move = (from: number, to: number) => {
    if (to < 0 || to >= ordered.length || from === to) return;
    const next = movePage(ordered, from, to);
    setPages(next.map((c) => c.token));
    setAnnounce(L.moved(ordered[from]!.title, to + 1, next.length));
  };

  const footer = stopped
    ? L.unavailable
    : status.kind === "failed"
      ? status.message
      : format === "pdf"
        ? problem
        : null;

  return (
    <DialogShell
      size="xl"
      data-slot="board-export-dialog"
      title={L.dialogTitle}
      description={L.dialogDescription}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        focusSoon(() => (trigger?.isConnected ? trigger : null));
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      primary={{
        label: exporting
          ? L.exporting
          : status.kind === "failed" && !stopped
            ? L.retry
            : L.confirm,
        disabled: !!problem,
        // Pressed, the button keeps the focus: while it exports (busy) and once the server says
        // it cannot export (announced, `submit` refuses), never `disabled` under the finger.
        ariaDisabled: stopped,
        busy: exporting,
        slot: "board-export-confirm",
      }}
      secondary={{
        label: L.cancel,
        closes: !exporting,
        onClick: () => {
          if (exporting) abort.current?.abort();
        },
      }}
      // The line is always there, so the footer keeps its layout and the pressed Export button
      // its focus when a message arrives; the message itself is new (an alert is announced).
      footerStart={
        <span data-slot="board-export-status-line">
          {footer ? (
            <span
              role={status.kind === "failed" || stopped ? "alert" : undefined}
              data-slot="board-export-status"
              className="text-caption text-muted-foreground"
            >
              {footer}
            </span>
          ) : null}
        </span>
      }
      bodyClassName="grid gap-6 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]"
    >
      <div
        className="flex min-w-0 flex-col gap-4"
        data-slot="board-export-options"
      >
        <Field label={L.format}>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={format}
            aria-label={L.format}
            data-slot="board-export-format"
            className="justify-start"
            disabled={exporting}
            onValueChange={(value) => {
              if (value === "png" || value === "pdf") setFormat(value);
            }}
          >
            <ToggleGroupItem value="png">{L.png}</ToggleGroupItem>
            <ToggleGroupItem value="pdf">{L.pdf}</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        {format === "png" ? (
          <>
            <Field label={L.target} htmlFor={`${id}-target`}>
              <Select
                value={targetValue(target)}
                disabled={exporting}
                onValueChange={(value) => {
                  if (value === "selection" && chosenBox)
                    setTarget({ kind: "selection", box: chosenBox });
                  else if (value === "board") setTarget({ kind: "board" });
                  else if (value.startsWith("frame:"))
                    setTarget({ kind: "frame", id: value.slice(6) });
                }}
              >
                <SelectTrigger
                  id={`${id}-target`}
                  data-slot="board-export-target"
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {chosenBox ? (
                    <SelectItem value="selection">{L.selection}</SelectItem>
                  ) : null}
                  <SelectItem value="board">{L.board}</SelectItem>
                  {frames.map((frame) => (
                    <SelectItem key={frame.id} value={`frame:${frame.id}`}>
                      {frame.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={L.scale}>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                value={String(scale)}
                aria-label={L.scale}
                data-slot="board-export-scale"
                className="justify-start"
                disabled={exporting}
                onValueChange={(value) => {
                  const next = Number(value);
                  if (next === 1 || next === 2 || next === 3) setScale(next);
                }}
              >
                {([1, 2, 3] as const).map((n) => (
                  <ToggleGroupItem key={n} value={String(n)}>
                    {L.scaleOption(n)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
          </>
        ) : (
          <fieldset
            className="flex min-w-0 flex-col gap-2"
            data-slot="board-export-pages"
            disabled={exporting}
          >
            <legend className="mb-2 text-label">{L.pages}</legend>
            {choices.length === 0 ? (
              <p className="text-body text-muted-foreground">{L.noPages}</p>
            ) : (
              <>
                <CheckRow
                  id={`${id}-all`}
                  label={L.selectAll}
                  slot="board-export-select-all"
                  checked={allChosen}
                  onChange={(on) =>
                    setPages(on ? choices.map((c) => c.token) : [])
                  }
                />
                {choices.map((choice) => (
                  <CheckRow
                    key={choice.token}
                    id={`${id}-${choice.token}`}
                    label={choice.title}
                    hint={choice.type === "frame" ? L.frame : L.step}
                    slot="board-export-page-choice"
                    token={choice.token}
                    checked={pages.includes(choice.token)}
                    onChange={(on) => toggle(choice.token, on)}
                  />
                ))}
              </>
            )}
          </fieldset>
        )}
        <Field label={L.theme}>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={theme}
            aria-label={L.theme}
            data-slot="board-export-theme"
            className="justify-start"
            disabled={exporting}
            onValueChange={(value) => {
              if (value === "light" || value === "dark") setTheme(value);
            }}
          >
            <ToggleGroupItem value="light">{L.light}</ToggleGroupItem>
            <ToggleGroupItem value="dark">{L.dark}</ToggleGroupItem>
          </ToggleGroup>
        </Field>
      </div>
      <section
        aria-label={L.preview}
        data-slot="board-export-preview"
        data-theme-choice={theme}
        className="flex min-w-0 flex-col gap-3"
      >
        {format === "png" ? (
          pngBox ? (
            <PngPreview
              scene={scene}
              box={pngBox}
              theme={theme}
              scale={scale}
            />
          ) : (
            <p className="text-body text-muted-foreground">{L.empty}</p>
          )
        ) : ordered.length === 0 ? (
          <p className="text-body text-muted-foreground">{L.noPages}</p>
        ) : (
          <PdfPreview
            scene={scene}
            pages={ordered}
            theme={theme}
            onMove={move}
            disabled={exporting}
          />
        )}
        {holdsPlacedItem(scene.board) ? (
          <p
            className="text-caption text-muted-foreground"
            data-slot="board-export-placed-note"
          >
            {WHITEBOARD_PLACED_NOTE}
          </p>
        ) : null}
        <p
          aria-live="polite"
          className="sr-only"
          data-slot="board-export-announce"
        >
          {announce}
        </p>
      </section>
    </DialogShell>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  readonly label: string;
  readonly htmlFor?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {htmlFor ? (
        <Label htmlFor={htmlFor}>{label}</Label>
      ) : (
        <span className="text-label">{label}</span>
      )}
      {children}
    </div>
  );
}

function CheckRow({
  id,
  label,
  hint,
  slot,
  token,
  checked,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly slot: string;
  readonly token?: string;
  readonly checked: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  return (
    <span
      className="flex min-w-0 items-center gap-2"
      data-slot={slot}
      data-page={token}
    >
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <Label htmlFor={id} className="min-w-0 flex-1 font-normal break-words">
        {label}
      </Label>
      {hint ? (
        <span className="text-caption text-muted-foreground">{hint}</span>
      ) : null}
    </span>
  );
}

function PngPreview({
  scene,
  box,
  theme,
  scale,
}: {
  readonly scene: Scene;
  readonly box: Rect;
  readonly theme: BoardExportTheme;
  readonly scale: BoardExportScale;
}) {
  const size = exportPngSize(box, scale);
  return (
    <>
      <div
        {...schemeAttributes(theme)}
        data-slot="board-export-png-preview"
        className="overflow-hidden rounded-md bg-canvas text-foreground"
        style={{
          aspectRatio: `${size.width} / ${size.height}`,
          maxHeight: "24rem",
        }}
      >
        <BoardExportPicture
          scene={scene}
          box={box}
          className="block size-full"
        />
      </div>
      <p
        className="text-caption text-muted-foreground"
        data-slot="board-export-size"
      >
        {L.pixelSize(size.width, size.height)}
      </p>
    </>
  );
}

function PdfPreview({
  scene,
  pages,
  theme,
  onMove,
  disabled,
}: {
  readonly scene: Scene;
  readonly pages: readonly BoardExportChoice[];
  readonly theme: BoardExportTheme;
  readonly onMove: (from: number, to: number) => void;
  readonly disabled: boolean;
}) {
  const dragged = useRef<number | null>(null);
  const keyMove = (at: number) => (event: KeyboardEvent<HTMLLIElement>) => {
    if (!event.altKey || disabled) return;
    // React clears `currentTarget` once the handler returns: read the list now.
    const list = event.currentTarget.parentElement;
    const step =
      event.key === "ArrowUp" || event.key === "ArrowLeft"
        ? -1
        : event.key === "ArrowDown" || event.key === "ArrowRight"
          ? 1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    onMove(at, at + step);
    // The moved page keeps the focus at its new place.
    focusSoon(() => (list?.children[at + step] as HTMLElement) ?? null);
  };
  const drop = (at: number) => (event: DragEvent<HTMLLIElement>) => {
    event.preventDefault();
    const from = dragged.current;
    dragged.current = null;
    if (from !== null && !disabled) onMove(from, at);
  };
  return (
    <>
      <p className="text-caption text-muted-foreground">{L.moveHint}</p>
      {/* DG-542: the list scrolls by whole rows, so no page is shown cut off at its top. */}
      <ol
        data-slot="board-export-sheets"
        className="grid max-h-[28rem] snap-y snap-mandatory grid-cols-2 gap-3 overflow-auto"
      >
        {pages.map((page, at) => (
          <li
            key={page.token}
            tabIndex={0}
            draggable={!disabled}
            data-slot="board-export-sheet-preview"
            data-page={page.token}
            aria-label={`${L.pageNumber(at + 1)}: ${page.title}`}
            onKeyDown={keyMove(at)}
            onDragStart={(event) => {
              dragged.current = at;
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", page.token);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={drop(at)}
            className="flex min-w-0 cursor-grab snap-start flex-col gap-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div
              {...schemeAttributes(theme)}
              className="flex flex-col gap-1 overflow-hidden rounded-md bg-background p-2 text-foreground"
              style={{ aspectRatio: SHEET_RATIO }}
            >
              <span className="truncate text-caption font-semibold">
                {page.title}
              </span>
              <BoardExportPicture
                scene={scene}
                box={page.box}
                className="block min-h-0 w-full flex-1 bg-canvas"
              />
              {page.caption ? (
                <span className="truncate text-caption text-muted-foreground">
                  {page.caption}
                </span>
              ) : null}
            </div>
            <span className="text-caption text-muted-foreground">
              {L.pageNumber(at + 1)}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}
