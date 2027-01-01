/**
 * DG-308 — the feedback overlay: a full-screen dialog over the frozen picture of the screen.
 * The toolbar draws boxes, arrows and freehand pen strokes on it (Undo, Delete selected,
 * Cancel); each mark is numbered, takes one comment through the comment composer in its
 * feedback mode, and shows a chip beside it. The side card holds the type (Bug or Feature
 * request), the title, the list of marks (edit, remove) and Send. Send draws the marks into the
 * picture, uploads it and closes with a toast linking the GitHub issue (or saying it will appear
 * there shortly). Esc or Cancel with marks or text asks first.
 *
 * Drawing needs a pointer; everything else (type, title, the marks' comments, removing a mark,
 * Send, Cancel) works from the keyboard, and feedback without marks can be sent.
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  autoUpdate,
  flip,
  offset,
  shift,
  size as fitSize,
  useFloating,
} from "@floating-ui/react-dom";
import { ArrowUpRight, PenLine, Square, Trash2, Undo2, X } from "lucide-react";
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
  SegmentedField,
  Text,
  Textarea,
  toast,
  Toolbar,
  ToolbarButton,
  ToolbarSeparator,
  ToolbarToggleGroup,
  ToolbarToggleItem,
} from "@elabs-ai/components-ui";
import { CommentComposer } from "../comments/comment-composer";
import { CommentChip } from "../comments/marks/comment-chip";
import { personInk } from "../comments/marks/ink";
import type { MarkThread } from "../comments/marks/types";
import { managedErrorMessage } from "../managed/client";
import { PersonButton } from "../managed/person-card";
import { useManagedSession } from "../managed/session";
import type { Capture } from "./capture";
import {
  feedbackClient,
  FEEDBACK_LIMITS,
  type FeedbackKind,
  type FeedbackShape,
} from "./client";
import { feedbackContext, readReleaseVersion } from "./context";
import { BADGE, flattenToPng, resolveColor } from "./flatten";
import { FEEDBACK_LABELS } from "./labels";
import {
  addMark,
  badgeCenter,
  chipPosition,
  discardMark,
  EMPTY_MARKS,
  feedbackMarkPaths,
  isMeaningful,
  markBounds,
  MAX_MARKS,
  PEN_WIDTH,
  removeMark,
  setComment,
  submittedMarks,
  undo,
  type FeedbackMark,
  type MarksState,
  type Point,
} from "./marks";
import { FEEDBACK_OVERLAY_ATTRIBUTE } from "./modal-watch";

/** A comment chip's size, as the comment marks draw it. */
const CHIP = { width: 224, height: 64 } as const;
/** Below this picture width the chips would cover it; the side card lists the comments. */
const CHIPS_MIN_WIDTH = 560;
/** The text on a number badge. */
const ON_INK = "var(--card)";

let markSeed = 0;
function newMarkId(): string {
  markSeed += 1;
  return globalThis.crypto?.randomUUID?.() ?? `mark-${Date.now()}-${markSeed}`;
}

/**
 * The picture fitted into the stage's content box ("contain"), in CSS pixels. The stage is an
 * element in state, not a ref: the dialog's portal mounts its content after the overlay's own
 * first layout pass, so a ref would still be empty then.
 */
function useFittedSize(
  stage: HTMLElement | null,
  viewport: { width: number; height: number },
) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!stage) return;
    const fit = () => {
      const style = getComputedStyle(stage);
      const width =
        stage.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      const height =
        stage.clientHeight -
        parseFloat(style.paddingTop) -
        parseFloat(style.paddingBottom);
      const scale = Math.min(
        width / Math.max(viewport.width, 1),
        height / Math.max(viewport.height, 1),
      );
      setSize({
        width: Math.max(0, Math.floor(viewport.width * scale)),
        height: Math.max(0, Math.floor(viewport.height * scale)),
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage, viewport.width, viewport.height]);
  return size;
}

interface ComposerState {
  markId: string;
  /** A mark just drawn: closing its composer without a comment removes it. */
  fresh: boolean;
}

export function FeedbackOverlay({
  capture,
  onClose,
  returnFocus,
}: {
  capture: Capture;
  onClose: () => void;
  /** Where focus goes when the overlay closes (the element focused before it opened). */
  returnFocus: () => void;
}) {
  const subject = useManagedSession()?.subject ?? null;
  const ink = subject ? personInk(subject.id) : "var(--primary)";
  const viewport = capture.viewport;
  const [tool, setTool] = useState<FeedbackShape>("box");
  const [state, setState] = useState<MarksState>(EMPTY_MARKS);
  const [draft, setDraft] = useState<FeedbackMark | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const [kind, setKind] = useState<FeedbackKind>("bug");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [titleMissing, setTitleMissing] = useState(false);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const picture = useRef<HTMLDivElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const titleError = useId();
  const size = useFittedSize(stage, viewport);
  const scale = size.width / Math.max(viewport.width, 1);
  const marks = state.marks;
  const dirty =
    marks.length > 0 || title.trim() !== "" || description.trim() !== "";
  const full = marks.length >= MAX_MARKS;

  const close = useCallback(() => onClose(), [onClose]);
  const requestClose = () => {
    if (sending) return;
    if (dirty) setConfirming(true);
    else close();
  };

  /** Close the composer; a fresh mark that got no comment goes with it. */
  const closeComposer = useCallback(() => {
    setComposer((current) => {
      if (current?.fresh)
        setState((marks) => {
          const mark = marks.marks.find((m) => m.id === current.markId);
          return mark && mark.comment.trim() === ""
            ? discardMark(marks, current.markId)
            : marks;
        });
      return null;
    });
  }, []);

  // A mark that is gone (Undo, Remove) has no composer and no selection.
  useEffect(() => {
    if (composer && !marks.some((mark) => mark.id === composer.markId))
      setComposer(null);
    if (selected && !marks.some((mark) => mark.id === selected))
      setSelected(null);
  }, [marks, composer, selected]);

  function toViewport(event: PointerEvent<SVGSVGElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    const x =
      ((event.clientX - rect.left) / Math.max(rect.width, 1)) * viewport.width;
    const y =
      ((event.clientY - rect.top) / Math.max(rect.height, 1)) * viewport.height;
    return {
      x: Math.min(Math.max(x, 0), viewport.width),
      y: Math.min(Math.max(y, 0), viewport.height),
    };
  }

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || sending) return;
    if (composer) {
      closeComposer();
      return;
    }
    if (full) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toViewport(event);
    setDraft({
      id: newMarkId(),
      shape: tool,
      points: [point, point],
      comment: "",
    });
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    if (!draft) return;
    const point = toViewport(event);
    setDraft((current) =>
      current
        ? {
            ...current,
            points:
              current.shape === "pen"
                ? [...current.points, point]
                : [current.points[0]!, point],
          }
        : current,
    );
  }

  function onPointerUp(event: PointerEvent<SVGSVGElement>) {
    if (!draft) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    const done = draft;
    setDraft(null);
    if (!isMeaningful(done)) return;
    setState((current) => addMark(current, done));
    setSelected(done.id);
    setComposer({ markId: done.id, fresh: true });
  }

  function edit(markId: string) {
    setSelected(markId);
    setComposer({ markId, fresh: false });
  }

  function remove(markId: string) {
    setState((current) => removeMark(current, markId));
  }

  async function send() {
    if (sending) return;
    if (title.trim() === "") {
      setTitleMissing(true);
      titleField.current?.focus();
      return;
    }
    setSending(true);
    setProblem(null);
    try {
      const [screenshot, releaseVersion] = await Promise.all([
        flattenToPng(capture.url, marks, {
          viewport,
          ink: resolveColor(ink),
          onInk: resolveColor(ON_INK),
          maxBytes: FEEDBACK_LIMITS.screenshotBytes,
        }),
        readReleaseVersion(),
      ]);
      const sent = await feedbackClient().submit(
        {
          kind,
          title: title.trim(),
          description: description.trim(),
          marks: submittedMarks(marks),
          context: feedbackContext(window, capture, releaseVersion),
        },
        screenshot,
      );
      if (sent.issueUrl) {
        const url = sent.issueUrl;
        toast.success(FEEDBACK_LABELS.sentFiled(sent.issueNumber), {
          action: {
            label: FEEDBACK_LABELS.openIssue,
            onClick: () => window.open(url, "_blank", "noopener,noreferrer"),
          },
        });
      } else
        toast.success(FEEDBACK_LABELS.sentSaved, {
          description: FEEDBACK_LABELS.sentSavedDetail,
        });
      close();
    } catch (error) {
      setProblem(managedErrorMessage(error));
      setSending(false);
    }
  }

  const composing = composer
    ? (marks.find((mark) => mark.id === composer.markId) ?? null)
    : null;
  const composingNumber = composing ? marks.indexOf(composing) + 1 : 0;

  // The composer floats beside its mark on the picture; on a narrow screen it goes below or
  // above the mark and never wider or taller than the room left (it scrolls inside then).
  const { refs, floatingStyles } = useFloating({
    strategy: "fixed",
    placement: "right-start",
    middleware: [
      offset(12),
      flip({ padding: 8, fallbackPlacements: ["left-start", "bottom", "top"] }),
      shift({ padding: 8 }),
      fitSize({
        padding: 8,
        apply({ availableWidth, availableHeight, elements }) {
          Object.assign(elements.floating.style, {
            maxWidth: `${Math.max(0, availableWidth)}px`,
            maxHeight: `${Math.max(0, availableHeight)}px`,
          });
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  });
  useLayoutEffect(() => {
    if (!composing) {
      refs.setReference(null);
      return;
    }
    const bounds = markBounds(composing);
    refs.setReference({
      getBoundingClientRect: () => {
        const box = picture.current?.getBoundingClientRect();
        const left = (box?.left ?? 0) + bounds.x * scale;
        const top = (box?.top ?? 0) + bounds.y * scale;
        const width = Math.max(bounds.width * scale, 1);
        const height = Math.max(bounds.height * scale, 1);
        return {
          x: left,
          y: top,
          left,
          top,
          width,
          height,
          right: left + width,
          bottom: top + height,
        };
      },
    });
  }, [composing, refs, scale]);

  const author = useMemo(
    () => ({
      id: subject?.id ?? "",
      name: subject?.displayName ?? "",
    }),
    [subject?.id, subject?.displayName],
  );
  const createdAt = useMemo(() => new Date().toISOString(), []);
  const now = Date.now();
  const showChips = size.width >= CHIPS_MIN_WIDTH;

  const drawn = draft ? [...marks, draft] : marks;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent
        {...{ [FEEDBACK_OVERLAY_ATTRIBUTE]: "" }}
        data-slot="feedback-overlay"
        aria-labelledby={titleId}
        aria-describedby={undefined}
        className="inset-0 left-0 top-0 flex h-dvh max-h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 motion-reduce:animate-none! md:flex-row [&>[data-slot=dialog-close]]:hidden"
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          if (composer) closeComposer();
          else requestClose();
        }}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-muted">
          <Toolbar
            aria-label={FEEDBACK_LABELS.tools}
            className="flex flex-wrap items-center gap-1 border-b border-border bg-card px-2 py-1.5"
          >
            <ToolbarToggleGroup
              type="single"
              value={tool}
              onValueChange={(next) => {
                if (next) setTool(next as FeedbackShape);
              }}
              aria-label={FEEDBACK_LABELS.tools}
            >
              <ToolbarToggleItem value="box" data-tool="box">
                <Square aria-hidden="true" />
                {FEEDBACK_LABELS.box}
              </ToolbarToggleItem>
              <ToolbarToggleItem value="arrow" data-tool="arrow">
                <ArrowUpRight aria-hidden="true" />
                {FEEDBACK_LABELS.arrow}
              </ToolbarToggleItem>
              <ToolbarToggleItem value="pen" data-tool="pen">
                <PenLine aria-hidden="true" />
                {FEEDBACK_LABELS.pen}
              </ToolbarToggleItem>
            </ToolbarToggleGroup>
            <ToolbarSeparator className="mx-1 h-5" />
            <ToolbarButton
              variant="ghost"
              size="sm"
              disabled={state.past.length === 0 || sending}
              onClick={() => setState(undo)}
            >
              <Undo2 aria-hidden="true" />
              {FEEDBACK_LABELS.undo}
            </ToolbarButton>
            <ToolbarButton
              variant="ghost"
              size="sm"
              disabled={selected === null || sending}
              onClick={() => (selected ? remove(selected) : undefined)}
            >
              <Trash2 aria-hidden="true" />
              {FEEDBACK_LABELS.deleteSelected}
            </ToolbarButton>
            <span className="flex-1" />
            <ToolbarButton
              variant="ghost"
              size="sm"
              disabled={sending}
              onClick={requestClose}
            >
              <X aria-hidden="true" />
              {FEEDBACK_LABELS.cancel}
            </ToolbarButton>
          </Toolbar>
          <div
            ref={setStage}
            data-slot="feedback-stage"
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-2 md:p-4"
          >
            <div
              ref={picture}
              className="relative shadow-md"
              style={{ width: size.width, height: size.height }}
            >
              <img
                src={capture.url}
                alt={FEEDBACK_LABELS.picture}
                draggable={false}
                className="absolute inset-0 size-full select-none"
              />
              <svg
                data-slot="feedback-canvas"
                data-tool={tool}
                viewBox={`0 0 ${viewport.width} ${viewport.height}`}
                preserveAspectRatio="none"
                aria-hidden="true"
                className="absolute inset-0 size-full cursor-crosshair touch-none"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => setDraft(null)}
              >
                {drawn.map((mark, index) => {
                  const paths = feedbackMarkPaths(mark);
                  const isSelected = mark.id === selected;
                  const center = badgeCenter(mark, viewport, BADGE.radius + 2);
                  return (
                    <g
                      key={mark.id}
                      data-mark={mark.id}
                      data-shape={mark.shape}
                      data-selected={isSelected || undefined}
                    >
                      {isSelected
                        ? paths
                            .slice(0, 1)
                            .map((d) => (
                              <path
                                key="halo"
                                d={d}
                                fill="none"
                                stroke="var(--primary)"
                                strokeOpacity={0.3}
                                strokeWidth={PEN_WIDTH[0] * 3}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            ))
                        : null}
                      {paths.map((d, pass) => (
                        <path
                          key={pass}
                          d={d}
                          fill="none"
                          stroke={ink}
                          strokeOpacity={pass === 0 ? 1 : 0.7}
                          strokeWidth={PEN_WIDTH[pass === 0 ? 0 : 1]}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ))}
                      {mark === draft ? null : (
                        <g data-slot="feedback-badge">
                          <circle
                            cx={center.x}
                            cy={center.y}
                            r={BADGE.radius}
                            fill={ink}
                          />
                          <text
                            x={center.x}
                            y={center.y + 0.5}
                            fill={ON_INK}
                            fontSize={BADGE.font}
                            fontWeight={600}
                            textAnchor="middle"
                            dominantBaseline="central"
                          >
                            {index + 1}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </svg>
              {showChips ? (
                <div className="pointer-events-none absolute inset-0">
                  {marks.map((mark, index) => {
                    if (mark.comment.trim() === "") return null;
                    const scaled = {
                      ...mark,
                      points: mark.points.map((p) => ({
                        x: p.x * scale,
                        y: p.y * scale,
                      })),
                    };
                    const at = chipPosition(scaled, size, CHIP);
                    const thread: MarkThread = {
                      id: mark.id,
                      number: index + 1,
                      anchor: {
                        kind: "rect",
                        ...markBounds(mark),
                      } as unknown as MarkThread["anchor"],
                      authorId: author.id,
                      authorName: author.name,
                      firstLine: mark.comment.split("\n")[0] ?? "",
                      status: "open",
                      createdAt,
                    };
                    return (
                      <CommentChip
                        key={mark.id}
                        thread={thread}
                        x={at.x}
                        y={at.y}
                        width={CHIP.width}
                        height={CHIP.height}
                        focused={mark.id === selected}
                        now={now}
                        onOpen={edit}
                        onFocus={() => {}}
                      />
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>
        </div>
        <aside
          aria-labelledby={titleId}
          data-slot="feedback-side"
          className="flex max-h-[45dvh] w-full shrink-0 flex-col gap-4 overflow-y-auto border-t border-border bg-card p-4 md:max-h-none md:w-80 md:border-s md:border-t-0"
        >
          <div className="flex flex-col gap-1">
            <DialogTitle id={titleId}>{FEEDBACK_LABELS.title}</DialogTitle>
            <DialogDescription>{FEEDBACK_LABELS.description}</DialogDescription>
          </div>
          <SegmentedField
            label={FEEDBACK_LABELS.kind}
            value={kind}
            onValueChange={(next) => {
              if (next === "bug" || next === "feature") setKind(next);
            }}
            disabled={sending}
            options={[
              { value: "bug", label: FEEDBACK_LABELS.kinds.bug },
              { value: "feature", label: FEEDBACK_LABELS.kinds.feature },
            ]}
          />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${titleId}-field`}>
              {FEEDBACK_LABELS.titleField}
            </Label>
            <Input
              ref={titleField}
              id={`${titleId}-field`}
              value={title}
              maxLength={FEEDBACK_LIMITS.title}
              placeholder={FEEDBACK_LABELS.titlePlaceholder}
              aria-invalid={titleMissing || undefined}
              aria-describedby={titleMissing ? titleError : undefined}
              disabled={sending}
              onChange={(event) => {
                setTitle(event.target.value);
                if (event.target.value.trim()) setTitleMissing(false);
              }}
            />
            {titleMissing ? (
              <Text id={titleError} variant="meta" className="text-destructive">
                {FEEDBACK_LABELS.titleRequired}
              </Text>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${titleId}-description`}>
              {FEEDBACK_LABELS.descriptionField}
            </Label>
            <Textarea
              id={`${titleId}-description`}
              data-slot="feedback-description"
              value={description}
              maxLength={FEEDBACK_LIMITS.description}
              rows={4}
              placeholder={FEEDBACK_LABELS.descriptionPlaceholder}
              aria-describedby={`${titleId}-description-count`}
              disabled={sending}
              onChange={(event) => setDescription(event.target.value)}
            />
            <Text
              id={`${titleId}-description-count`}
              variant="meta"
              tone="muted"
            >
              {FEEDBACK_LABELS.descriptionCount(
                description.length,
                FEEDBACK_LIMITS.description,
              )}
            </Text>
          </div>
          <section
            aria-label={FEEDBACK_LABELS.marks}
            className="flex shrink-0 flex-col gap-2"
          >
            <Text as="p" variant="caption" tone="muted">
              {FEEDBACK_LABELS.marks}
            </Text>
            {marks.length === 0 ? (
              <Text variant="meta" tone="muted">
                {FEEDBACK_LABELS.noMarks}
              </Text>
            ) : (
              <ol className="flex flex-col gap-1" data-slot="feedback-marks">
                {marks.map((mark, index) => (
                  <li
                    key={mark.id}
                    data-mark={mark.id}
                    data-selected={mark.id === selected || undefined}
                    className="flex items-start gap-2 rounded-md px-2 py-1.5 data-[selected]:bg-accent"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-caption font-semibold"
                      style={{ backgroundColor: ink, color: ON_INK }}
                    >
                      {index + 1}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <Text as="span" variant="caption" tone="muted">
                        {FEEDBACK_LABELS.shapes[mark.shape]}
                      </Text>
                      <Text as="span" className="line-clamp-3 break-words">
                        {mark.comment.trim() || FEEDBACK_LABELS.noComment}
                      </Text>
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto px-1 py-0.5"
                      aria-label={FEEDBACK_LABELS.edit(index + 1)}
                      disabled={sending}
                      onClick={() => edit(mark.id)}
                    >
                      {FEEDBACK_LABELS.editShort}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto px-1 py-0.5"
                      aria-label={FEEDBACK_LABELS.remove(index + 1)}
                      disabled={sending}
                      onClick={() => remove(mark.id)}
                    >
                      {FEEDBACK_LABELS.removeShort}
                    </Button>
                  </li>
                ))}
              </ol>
            )}
            {full ? (
              <Text variant="meta" tone="muted" role="status">
                {FEEDBACK_LABELS.markLimit(MAX_MARKS)}
              </Text>
            ) : null}
          </section>
          <div className="mt-auto flex shrink-0 flex-col gap-2">
            {problem ? (
              <Text role="alert" variant="meta" className="text-destructive">
                {FEEDBACK_LABELS.sendFailed}: {problem}
              </Text>
            ) : null}
            {subject ? (
              <div className="flex items-center gap-2">
                <PersonButton
                  person={{ subjectId: subject.id, name: subject.displayName }}
                  place="other"
                  line={FEEDBACK_LABELS.sender}
                />
                <Text
                  as="span"
                  variant="meta"
                  tone="muted"
                  className="truncate"
                >
                  {subject.displayName}
                </Text>
              </div>
            ) : null}
            <Button
              data-slot="feedback-send"
              disabled={sending || composer !== null}
              aria-busy={sending || undefined}
              onClick={() => void send()}
            >
              {sending ? FEEDBACK_LABELS.sending : FEEDBACK_LABELS.send}
            </Button>
          </div>
        </aside>
        {composing ? (
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            data-slot="feedback-composer"
            className="z-10 overflow-y-auto"
          >
            <CommentComposer
              key={composing.id}
              kind="thread"
              documentId=""
              floating
              autoFocus
              feedback={{
                label: FEEDBACK_LABELS.markComment(composingNumber),
                initialText: composing.comment,
              }}
              onCancel={closeComposer}
              onSubmit={async ({ body }) => {
                setState((current) => setComment(current, composing.id, body));
                setComposer(null);
                return true;
              }}
            />
          </div>
        ) : null}
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={FEEDBACK_LABELS.discardTitle}
          description={FEEDBACK_LABELS.discardDescription}
          confirmLabel={FEEDBACK_LABELS.discard}
          cancelLabel={FEEDBACK_LABELS.keep}
          tone="destructive"
          onConfirm={() => {
            setConfirming(false);
            close();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
