/**
 * DG-161: the media editor: crop, width, alignment, caption and text alternative of a picture
 * or an embedded diagram figure, in a dialog over the editor. The crop is a window dragged over
 * the picture (eight handles and a move grip, or the four fields); the result is attributes on
 * the directive (`figures/framing.ts`), never a change to the stored picture or the diagram.
 * DG-167: a switch puts the figure on a card (`frame="card"`).
 * The preview at the top draws the framing exactly as the page will (`FramedPicture`).
 *
 * DG-177 (owner decision 2026-10-18): the one settings window for every reference kind. It shows
 * only what the kind takes (`REFERENCE_SETTINGS`): what it shows ("Change…"), a story's step,
 * TEXT (its own title, description and footer, each ticked to show; a title or description
 * starts from the target's own), LOOK (coloured background, dots, title card, legend, a card
 * frame) and SIZE (alignment, width, crop). The preview is the page's own drawing of the
 * reference with the values in the window (`preview`), or the framed picture.
 *
 * Owner request 2026-10-19: a picture's SIZE also has its shape (its own, or 16:9 to 9:16) and
 * whether the picture fills that shape or shows whole; a crop sets its own shape, so both wait
 * while one is set. A diagram, story or catalog reference's TEXT ends with a switch for its
 * hover card.
 *
 * DG-185 (owner decision 2026-10-20): an included whole document's window has only its title
 * heading: ticked, the document's own title (the empty field shows it) or the words typed;
 * unticked, no title heading.
 *
 * DG-195: the window is the block editor's shell (`block-editor-shell.tsx`). Its header names what
 * it shows in full, with its kind, where it lives, Open and Replace; Replace is a step inside the
 * same dialog (the page's reference list and preview), never a second dialog. The settings sit in
 * tabs: Content (a story's step, the texts, the text alternative, the hover card), Appearance (a
 * diagram's or story's own look and its card; a kind without a look, a picture, has no such tab)
 * and Layout (alignment, the width with its number, a picture's shape and card, an include's
 * page break). The crop window shows only once Crop is chosen on the preview. What Apply writes is
 * unchanged (`media-editor-round-trip.test.mjs`).
 *
 * Owner decisions 2026-10-27: a picture's, figure's or story's width is in percent of the text
 * width or in pixels (a "% | px" switch beside its number; switching converts at the text width,
 * so the size stays; Full width stays percent only). Crop mode has Lock shape beside Show
 * everything: while on, the handles and the width and height fields keep the window's current
 * width:height; it is off whenever the window opens and is not written.
 */
"use client";
import {
  Button,
  Checkbox,
  Input,
  Label,
  NumberInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SegmentedField,
  Slider,
  Switch,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from "@elabs-ai/components-ui";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Crop as CropIcon,
  StretchHorizontal,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { kindIcon, referenceIcon } from "../managed/asset-kinds";
import { FramedPicture } from "../managed/figures/framed-picture";
import {
  FRAMING_ASPECTS,
  alignmentShows,
  isWholeCrop,
  type Crop,
  type Framing,
  type FramingAlign,
  type FramingAspect,
  type FramingFit,
} from "../managed/figures/framing";
import type { FigureLook } from "../managed/document-embeds";
import {
  REFERENCE_SETTINGS,
  type LookFlag,
  type MediaValue,
  type ReferenceKind,
} from "./engine/media";
import { BlockEditorShell } from "./block-editor-shell";
import type { PickedReference, ReferenceListProps } from "./reference-info";

export const MEDIA_EDITOR_LABELS = {
  title: "Edit picture",
  titleFigure: "Edit figure",
  titleStory: "Edit story",
  titleElement: "Edit element card",
  titleCatalog: "Edit catalog picture",
  titleInclude: "Edit included document",
  description:
    "Choose what it shows around it, how it looks and how big it is. The stored picture and the diagram stay as they are.",
  descriptionInclude:
    "Choose the heading the included document starts with. The document itself stays as it is.",
  includeTitleHint:
    "Leave it empty for the document's own title. Untick it to start without a title.",
  step: "Step",
  wholeStory: "The whole story",
  text: "Text",
  textTitle: "Title",
  textDescription: "Description",
  textCaption: "Footer",
  look: "Look",
  background: "Background",
  backgroundColor: "Coloured",
  backgroundNone: "None",
  dots: "Dots",
  titleCard: "Title card",
  legend: "Legend",
  size: "Size",
  crop: "Crop",
  cropStart: "Crop",
  cropDone: "Done",
  cropHint:
    "Drag the window or its handles; the fields are percentages of the picture.",
  reset: "Show everything",
  lockShape: "Lock shape",
  x: "Left",
  y: "Top",
  w: "Width",
  h: "Height",
  width: "Width",
  widthAuto: "Picture's own width",
  widthPercent: "of the text width",
  widthPixels: "pixels wide",
  widthValuePercent: "Width in percent of the text width",
  widthValuePixels: "Width in pixels",
  unitPercent: "%",
  unitPixels: "px",
  unit: "Width unit",
  unitPercentName: "Percent of the text width",
  unitPixelsName: "Pixels",
  align: "Alignment",
  shape: "Shape",
  shapeOwn: "The picture's own",
  shapeCropped:
    "A crop sets the shape. Choose Show everything under Crop to pick one here.",
  fit: "In the shape",
  fitCover: "Fill",
  fitContain: "Show whole",
  fitHint:
    "Fill cuts the edges off to fill the shape; Show whole fits the whole picture in it.",
  details: "Hover card",
  detailsHint: "Shows the name and a link when a reader points at it.",
  newPage: "Start on a new page",
  newPageHint:
    "In the pages view and the PDF. Off: it continues right after the text above.",
  left: "Left",
  center: "Centre",
  right: "Right",
  full: "Full width",
  alignHint:
    "Left, centre and right show once it is narrower than the text: lower its width.",
  card: "On a card",
  cardHint: "A white card with rounded corners; a thin border on paper.",
  alt: "Text alternative",
  altHint: "Read aloud to people who cannot see the picture.",
  preview: "How it will look",
  apply: "Apply",
  cancel: "Cancel",
  loading: "Loading the picture…",
  /** What the header calls each kind. */
  kinds: {
    image: "Picture",
    diagram: "Diagram",
    component: "Component",
    story: "Story",
    element: "Diagram element",
    catalog: "Catalog entry",
    include: "Document",
  },
  /** The kind in a sentence ("Choose another diagram"). */
  kindNouns: {
    image: "picture",
    diagram: "diagram",
    story: "story",
    element: "element",
    catalog: "catalog entry",
    include: "document",
  } satisfies Record<ReferenceKind, string>,
  /** An uploaded picture lives with the document it was uploaded to. */
  uploaded: "Uploaded to this document",
  replaceDescription: (kind: string) =>
    `Choose another ${kind} to show here. The settings you made stay as they are.`,
  replaceUse: "Use this",
  sameKind: (kind: string) => `Choose another ${kind} to show here.`,
} as const;

/** DG-195: what the header shows of the target. */
export interface MediaEditorSource {
  /** Its full name. */
  label: string;
  /** Where it lives, as one line ("Personal / Diagrams"). */
  location?: string;
  /** A diagram reference whose target is a component. */
  component?: boolean;
  /** Opens it in its own place. */
  openHref?: string;
}

/** The header's mark for a kind without a thumbnail: the one icon registry's (DG-286). */
export function referenceKindIcon(
  kind: ReferenceKind,
  component = false,
): LucideIcon {
  switch (kind) {
    case "image":
      return kindIcon("image");
    case "diagram":
      return kindIcon(component ? "component" : "diagram");
    case "story":
      return referenceIcon("story");
    case "element":
      return referenceIcon("element");
    case "catalog":
      return kindIcon("catalog-entry");
    case "include":
      return kindIcon("doc");
  }
}

const MIN = 0.05;
const WHOLE: Crop = { x: 0, y: 0, w: 1, h: 1 };

/** What the window answers: the engine's value (`engine/media.ts`). */
export type MediaEditorValue = MediaValue;

/** The kinds the window edits; a plain Markdown picture is a picture. */
export type MediaEditorKind = ReferenceKind;

const TITLE_KEYS: Record<
  ReferenceKind,
  | "title"
  | "titleFigure"
  | "titleStory"
  | "titleElement"
  | "titleCatalog"
  | "titleInclude"
> = {
  image: "title",
  diagram: "titleFigure",
  story: "titleStory",
  element: "titleElement",
  catalog: "titleCatalog",
  include: "titleInclude",
};

const LOOK_LABELS: Record<Exclude<LookFlag, "background">, string> = {
  dots: MEDIA_EDITOR_LABELS.dots,
  titleCard: MEDIA_EDITOR_LABELS.titleCard,
  legend: MEDIA_EDITOR_LABELS.legend,
};

const CLEAN: FigureLook = {
  background: false,
  dots: false,
  titleCard: false,
  legend: false,
};

/** The Shape list's value for the picture's own shape (a select item needs a non-empty value). */
const OWN_SHAPE = "own";

/** The shapes a picture takes, as the Shape list names them. */
const ASPECT_LABELS: Record<FramingAspect, string> = {
  "16:9": "Wide 16:9",
  "4:3": "Standard 4:3",
  "3:2": "Photo 3:2",
  "1:1": "Square 1:1",
  "3:4": "Portrait 3:4",
  "9:16": "Tall 9:16",
};

/** The range of a width given as a share of the text width; 100 is the picture's own. */
const PERCENT = { min: 5, step: 5 } as const;

/** The pixel range of an icon's width (a catalog picture); its own size is 64. */
const PIXELS = { min: 16, max: 512, step: 8, own: 64 } as const;

/** Owner decision 2026-10-27: a picture's or figure's width in pixels; drawn at most the text's. */
const WIDE_PIXELS = { min: 16, max: 1600, step: 8 } as const;

/** The text width the unit switch converts at when the page's is not known (the editor's column). */
const TEXT_WIDTH = 720;

/** How a percent-or-pixels width is given. */
export type WidthUnit = "percent" | "pixels";

/**
 * The width in the other unit, the same size at `textWidth` pixels of text: a percent from
 * 5 to 100 (100 is null, the picture's own), or pixels from 16 to 1600.
 */
export function convertWidth(
  value: number | null,
  to: WidthUnit,
  textWidth: number,
): number | null {
  if (to === "pixels")
    return Math.round(
      clamp(
        ((value ?? 100) / 100) * textWidth,
        WIDE_PIXELS.min,
        WIDE_PIXELS.max,
      ),
    );
  const percent = Math.round(
    clamp(((value ?? textWidth) / textWidth) * 100, PERCENT.min, 100),
  );
  return percent === 100 ? null : percent;
}

/** One ticked text: shown or not, and its words. */
interface TextField {
  on: boolean;
  text: string;
}

/** The step list's value for "the whole story" (a select item needs a non-empty value). */
const WHOLE_STORY = "__whole__";

const fieldOf = (written: string | undefined): TextField => ({
  on: Boolean(written),
  text: written ?? "",
});

/** DG-194: the caption's field; opened by the node toolbar's Caption on, it starts ticked. */
const captionFieldOf = (
  written: string | undefined,
  ticked: boolean,
): TextField => (ticked ? { on: true, text: written ?? "" } : fieldOf(written));

/** The title's field; DG-185: an include's title is shown unless hidden, with or without words. */
const titleFieldOf = (initial: MediaValue): TextField =>
  initial.heading === undefined
    ? fieldOf(initial.title)
    : { on: initial.heading, text: initial.title ?? "" };

type Handle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * The crop after dragging `handle` by (dx, dy) fractions from `start`. With `lock` (Lock shape:
 * the window's width over its height, as fractions of the picture, so its own pixels keep that
 * shape too) the window keeps its shape: the opposite edge or corner stays in place, an edge
 * handle keeps the other side centred, a corner follows the side the pointer moved further,
 * and the window stays on the picture.
 */
export function dragCrop(
  start: Crop,
  handle: Handle,
  dx: number,
  dy: number,
  lock: number | null = null,
): Crop {
  let { x, y, w, h } = start;
  if (handle === "move") {
    x = clamp(x + dx, 0, 1 - w);
    y = clamp(y + dy, 0, 1 - h);
    return { x, y, w, h };
  }
  const right = x + w;
  const bottom = y + h;
  if (handle.includes("w")) x = clamp(x + dx, 0, right - MIN);
  if (handle.includes("e")) w = clamp(right + dx, x + MIN, 1) - x;
  if (handle.includes("n")) y = clamp(y + dy, 0, bottom - MIN);
  if (handle.includes("s")) h = clamp(bottom + dy, y + MIN, 1) - y;
  if (handle.includes("w")) w = right - x;
  if (handle.includes("n")) h = bottom - y;
  if (!lock) return { x, y, w, h };
  const across = handle.includes("e") || handle.includes("w");
  const down = handle.includes("n") || handle.includes("s");
  // A corner follows the side the pointer moved further, so it shrinks as well as grows.
  const wanted =
    across && down
      ? Math.abs(w - start.w) >= Math.abs(h * lock - start.w)
        ? w
        : h * lock
      : across
        ? w
        : h * lock;
  const centreX = start.x + start.w / 2;
  const centreY = start.y + start.h / 2;
  const roomX = handle.includes("w")
    ? right
    : handle.includes("e")
      ? 1 - start.x
      : 2 * Math.min(centreX, 1 - centreX);
  const roomY = handle.includes("n")
    ? bottom
    : handle.includes("s")
      ? 1 - start.y
      : 2 * Math.min(centreY, 1 - centreY);
  const width = clamp(
    wanted,
    Math.max(MIN, MIN * lock),
    Math.min(roomX, roomY * lock),
  );
  const height = width / lock;
  const left = handle.includes("w")
    ? right - width
    : handle.includes("e")
      ? start.x
      : centreX - width / 2;
  const top = handle.includes("n")
    ? bottom - height
    : handle.includes("s")
      ? start.y
      : centreY - height / 2;
  return {
    x: clamp(left, 0, 1 - width),
    y: clamp(top, 0, 1 - height),
    w: width,
    h: height,
  };
}

/**
 * The crop after typing its width (`w`) or height (`h`) as a fraction of the picture. With
 * `lock` the other side follows to keep the shape; the top left corner stays in place.
 */
export function sizeCrop(
  crop: Crop,
  side: "w" | "h",
  value: number,
  lock: number | null = null,
): Crop {
  if (!lock)
    return side === "w"
      ? { ...crop, w: clamp(value, MIN, 1 - crop.x) }
      : { ...crop, h: clamp(value, MIN, 1 - crop.y) };
  const width = clamp(
    side === "w" ? value : value * lock,
    Math.max(MIN, MIN * lock),
    Math.min(1 - crop.x, (1 - crop.y) * lock),
  );
  return { ...crop, w: width, h: width / lock };
}

/** The width the slider shows (percent of the text width) for a framing; null for the picture's own. */
function percentOf(width: string | undefined): number | null {
  if (!width || !width.endsWith("%")) return null;
  return Number(width.slice(0, -1));
}

/** The width in pixels a framing gives an icon; null for its own size. */
function pixelsOf(width: string | undefined): number | null {
  if (!width || !width.endsWith("px")) return null;
  return Number(width.slice(0, -2));
}

function TextRow({
  name,
  label,
  field,
  multiline = false,
  suggested,
  placeholder,
  hint,
  autoFocus = false,
  onChange,
}: {
  name: "title" | "description" | "caption";
  label: string;
  field: TextField;
  multiline?: boolean;
  /** The target's own text, put in the field when it is ticked empty. */
  suggested?: string;
  /** DG-185: shown in the empty field, the text that stands when it is left empty. */
  placeholder?: string;
  /** A line under the field. */
  hint?: string;
  /** DG-194: the field takes the focus when it is drawn (the node toolbar's Caption on). */
  autoFocus?: boolean;
  onChange: (next: TextField) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          data-slot={`media-editor-show-${name}`}
          checked={field.on}
          onCheckedChange={(checked) =>
            onChange({
              on: checked === true,
              text:
                checked === true && !field.text.trim()
                  ? (suggested ?? "")
                  : field.text,
            })
          }
        />
        <Label htmlFor={id}>{label}</Label>
      </div>
      {field.on ? (
        multiline ? (
          <Textarea
            aria-label={label}
            data-slot={`media-editor-${name}`}
            rows={2}
            value={field.text}
            onChange={(event) =>
              onChange({ ...field, text: event.target.value })
            }
          />
        ) : (
          <Input
            aria-label={label}
            data-slot={`media-editor-${name}`}
            value={field.text}
            placeholder={placeholder}
            autoFocus={autoFocus}
            onChange={(event) =>
              onChange({ ...field, text: event.target.value })
            }
          />
        )
      ) : null}
      {hint ? (
        <p className="text-caption text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

function CropField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-1">
      <Label htmlFor={id} className="w-10 text-caption">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        min={0}
        max={100}
        step={1}
        value={Math.round(value * 100)}
        onChange={(event) =>
          onChange(clamp(Number(event.target.value) / 100, 0, 1))
        }
        className="h-8 w-20"
      />
    </div>
  );
}

export function MediaEditorDialog({
  open,
  src,
  kind = "image",
  initial,
  ratio,
  suggested,
  source,
  replace,
  steps,
  preview,
  swap,
  startOnReplace = false,
  startOnCaption = false,
  textWidth,
  ownWidth,
  onApply,
  onClose,
}: {
  open: boolean;
  /** The picture the crop is placed on (a picture's, or the drawn figure); null while drawing. */
  src: string | null;
  /** DG-177: the reference kind; it decides which settings the window shows. */
  kind?: MediaEditorKind;
  initial: MediaEditorValue;
  /** The picture's intrinsic ratio when known. */
  ratio?: number | null;
  /** DG-177: the target's own title and description, put in a field when it is ticked. */
  suggested?: { title?: string; description?: string };
  /** DG-195: what it shows, for the header: its name, where it lives, and the way to open it. */
  source?: MediaEditorSource;
  /** DG-195: the Replace step: the page's reference list, and where the chosen target goes. */
  replace?: {
    List: ComponentType<ReferenceListProps>;
    onPick: (spec: PickedReference) => void;
  };
  /** DG-177: a story's steps, to choose one or the whole story. */
  steps?: readonly { value: string; title?: string }[];
  /** DG-177: the page's own drawing of the reference with these values. */
  preview?: (value: MediaEditorValue) => ReactNode;
  /** DG-177: another target chosen with Replace (its ref, a story's step, an element's node). */
  swap?: Pick<MediaEditorValue, "ref" | "step" | "node"> | null;
  /** DG-194: opens on the Replace step (the node toolbar's Replace); Back leads to the settings. */
  startOnReplace?: boolean;
  /**
   * DG-194 (owner decision 2026-10-27): the node toolbar's Caption on: the Footer starts ticked
   * with the written caption (none) and takes the focus. Ticked and empty writes no caption.
   */
  startOnCaption?: boolean;
  /** The pixel width of the text it stands in, which the "% | px" switch converts at. */
  textWidth?: number | null;
  /**
   * GitHub #20: the picture's own drawn width in CSS pixels, when known: at its own width (or
   * wider) it fills the text and left, centre and right are off, as on the node toolbar.
   */
  ownWidth?: number | null;
  onApply: (value: MediaEditorValue) => void;
  onClose: () => void;
}) {
  const settings = REFERENCE_SETTINGS[kind];
  const [crop, setCrop] = useState<Crop>(initial.framing.crop ?? WHOLE);
  const [align, setAlign] = useState<FramingAlign>(initial.framing.align);
  const [percent, setPercent] = useState<number | null>(
    percentOf(initial.framing.width),
  );
  const [pixels, setPixels] = useState<number | null>(
    pixelsOf(initial.framing.width),
  );
  const [unit, setUnit] = useState<WidthUnit>(
    pixelsOf(initial.framing.width) === null ? "percent" : "pixels",
  );
  // Lock shape: the crop window's width over its height while on; null: off.
  const [lock, setLock] = useState<number | null>(null);
  const [alt, setAlt] = useState(initial.alt);
  const [title, setTitle] = useState(titleFieldOf(initial));
  const [description, setDescription] = useState(fieldOf(initial.description));
  const opensOnCaption = startOnCaption && settings.text.includes("caption");
  const [caption, setCaption] = useState(
    captionFieldOf(initial.caption, opensOnCaption),
  );
  const [look, setLook] = useState<FigureLook>(initial.look ?? CLEAN);
  const [step, setStep] = useState<string | null | undefined>(initial.step);
  const [card, setCard] = useState(initial.framing.card === true);
  const [aspect, setAspect] = useState<FramingAspect | null>(
    initial.framing.aspect ?? null,
  );
  const [fit, setFit] = useState<FramingFit>(initial.framing.fit ?? "cover");
  const [details, setDetails] = useState(initial.details !== false);
  const [newPage, setNewPage] = useState(initial.newPage !== false);
  const [loaded, setLoaded] = useState<number | null>(null);
  // DG-195: the crop window shows only in crop mode; Replace is a step in this same dialog.
  const [cropping, setCropping] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [choice, setChoice] = useState<PickedReference | null>(null);
  const opensOnReplace =
    startOnReplace && replace !== undefined && kind !== "include";
  // The dialog opens with the directive's current values; a new target resets them.
  useEffect(() => {
    if (!open) return;
    setCrop(initial.framing.crop ?? WHOLE);
    setAlign(initial.framing.align);
    setPercent(percentOf(initial.framing.width));
    setPixels(pixelsOf(initial.framing.width));
    setUnit(pixelsOf(initial.framing.width) === null ? "percent" : "pixels");
    setLock(null);
    setAlt(initial.alt);
    setTitle(titleFieldOf(initial));
    setDescription(fieldOf(initial.description));
    setCaption(captionFieldOf(initial.caption, opensOnCaption));
    setLook(initial.look ?? CLEAN);
    setStep(initial.step);
    setCard(initial.framing.card === true);
    setAspect(initial.framing.aspect ?? null);
    setFit(initial.framing.fit ?? "cover");
    setDetails(initial.details !== false);
    setNewPage(initial.newPage !== false);
    setCropping(false);
    setReplacing(opensOnReplace);
    setChoice(null);
  }, [open, initial, opensOnReplace, opensOnCaption]);
  // A target chosen with Replace brings its own step (or the whole story).
  useEffect(() => {
    if (swap) setStep(swap.step ?? null);
  }, [swap]);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    handle: Handle;
    start: Crop;
    x: number;
    y: number;
    lock: number | null;
  } | null>(null);
  const onPointerDown = (handle: Handle) => (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.current = {
      handle,
      start: crop,
      x: event.clientX,
      y: event.clientY,
      lock,
    };
  };
  const onPointerMove = useCallback((event: ReactPointerEvent) => {
    const current = drag.current;
    const box = stage.current?.getBoundingClientRect();
    if (!current || !box || box.width === 0 || box.height === 0) return;
    const dx = (event.clientX - current.x) / box.width;
    const dy = (event.clientY - current.y) / box.height;
    setCrop(dragCrop(current.start, current.handle, dx, dy, current.lock));
  }, []);
  const onPointerUp = useCallback(() => {
    drag.current = null;
  }, []);
  // A catalog picture's width is only in pixels (an icon's, its own 64); a picture's, figure's
  // or story's in percent or, with the unit switch, in pixels up to 1600.
  const iconWidth = settings.width === "pixels";
  const either = settings.width === "percent";
  const pixelWidth = iconWidth || (either && unit === "pixels");
  const pixelRange = iconWidth ? PIXELS : WIDE_PIXELS;
  const text = textWidth && textWidth > 0 ? textWidth : TEXT_WIDTH;
  // DG-195: the number field takes any whole number while typing; the width written is the
  // value within the control's range.
  const percentWidth =
    percent === null ? null : Math.round(clamp(percent, PERCENT.min, 100));
  const pixelsWidth =
    pixels === null
      ? null
      : Math.round(clamp(pixels, pixelRange.min, pixelRange.max));
  const width =
    align === "full"
      ? null
      : pixelWidth
        ? pixelsWidth === null
          ? null
          : `${pixelsWidth}px`
        : percentWidth === null
          ? null
          : `${percentWidth}%`;
  // GitHub #20: the width left, centre and right would draw it at (Full drops its width), and
  // whether they show there: only a picture narrower than the text moves (`alignmentShows`,
  // the node toolbar's same test).
  const alignedWidth = pixelWidth
    ? pixelsWidth !== null
      ? `${pixelsWidth}px`
      : iconWidth
        ? `${PIXELS.own}px`
        : undefined
    : percentWidth === null
      ? undefined
      : `${percentWidth}%`;
  const alignable = alignmentShows(
    { width: alignedWidth, crop },
    { own: ownWidth, text: textWidth },
  );
  // The Width slider and its field also leave Full width, for the left (the node toolbar's
  // Half from full width does the same); at Full width they read 100.
  const setPercentWidth = (next: number | null) => {
    setPercent(next);
    if (next !== null && align === "full") setAlign("left");
  };
  // The switch converts at the text width, so the picture keeps its size.
  const switchUnit = (next: WidthUnit) => {
    if (next === unit) return;
    if (next === "pixels") setPixels(convertWidth(percentWidth, next, text));
    else setPercent(convertWidth(pixelsWidth, next, text));
    setUnit(next);
  };
  const cropped = settings.crop && !isWholeCrop(crop);
  // A crop sets its own shape: the shape and its fit apply only to a picture without one.
  const shaped = settings.shape && !cropped && aspect !== null;
  const framing: Framing = {
    align,
    ...(width ? { width } : {}),
    ...(cropped ? { crop } : {}),
    ...(settings.frame && card ? { card: true as const } : {}),
    ...(shaped && aspect ? { aspect } : {}),
    ...(shaped && fit === "contain" ? { fit: "contain" as const } : {}),
  };
  const shown = (field: TextField) => (field.on ? field.text.trim() : "");
  const value: MediaEditorValue = {
    ...initial,
    framing,
    alt: alt.trim(),
    caption: shown(caption),
    title: shown(title),
    description: shown(description),
    ...(initial.look !== undefined || settings.look.length > 0 ? { look } : {}),
    ...(settings.step ? { step: step ?? null } : {}),
    ...(swap?.ref ? { ref: swap.ref } : {}),
    ...(swap?.node ? { node: swap.node } : {}),
    ...(settings.details ? { details } : {}),
    ...(settings.heading ? { heading: title.on } : {}),
    ...(settings.newPage ? { newPage } : {}),
  };
  if (!open) return null;
  const t = MEDIA_EDITOR_LABELS;
  const pictureRatio = ratio ?? loaded;
  const handles: { id: Handle; className: string }[] = [
    { id: "nw", className: "-top-1.5 -left-1.5 cursor-nwse-resize" },
    {
      id: "n",
      className: "-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize",
    },
    { id: "ne", className: "-top-1.5 -right-1.5 cursor-nesw-resize" },
    {
      id: "e",
      className: "top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize",
    },
    { id: "se", className: "-bottom-1.5 -right-1.5 cursor-nwse-resize" },
    {
      id: "s",
      className: "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize",
    },
    { id: "sw", className: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
    {
      id: "w",
      className: "top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize",
    },
  ];
  // DG-195: crop is a mode of the preview: the window, its handles and its four fields.
  const cropColumn = (
    <div className="flex flex-col gap-2" data-slot="media-editor-crop-mode">
      <div
        className="relative flex max-h-[min(24rem,32dvh)] items-center justify-center overflow-hidden rounded-md border bg-muted/40 p-3"
        data-slot="media-editor-stage"
      >
        {src ? (
          <div
            ref={stage}
            className="relative inline-block max-h-[min(22rem,calc(32dvh-1.5rem))] select-none touch-none"
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <img
              src={src}
              alt=""
              draggable={false}
              className="block max-h-[min(22rem,calc(32dvh-1.5rem))] max-w-full"
              onLoad={(event) => {
                const img = event.currentTarget;
                if (img.naturalWidth && img.naturalHeight)
                  setLoaded(img.naturalWidth / img.naturalHeight);
              }}
            />
            <div
              role="group"
              aria-label={t.crop}
              data-slot="media-editor-crop"
              className="absolute cursor-move border-2 border-primary"
              style={{
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.w * 100}%`,
                height: `${crop.h * 100}%`,
                boxShadow:
                  "0 0 0 100vmax color-mix(in oklab, var(--background) 60%, transparent)",
              }}
              onPointerDown={onPointerDown("move")}
            >
              {handles.map((handle) => (
                <span
                  key={handle.id}
                  data-handle={handle.id}
                  className={cn(
                    "absolute size-3 rounded-sm border border-primary bg-background",
                    handle.className,
                  )}
                  onPointerDown={onPointerDown(handle.id)}
                />
              ))}
            </div>
          </div>
        ) : (
          <p className="py-12 text-caption text-muted-foreground">
            {t.loading}
          </p>
        )}
      </div>
      <p className="text-caption text-muted-foreground">{t.cropHint}</p>
      <div className="flex flex-wrap gap-3">
        <CropField
          label={t.x}
          value={crop.x}
          onChange={(x) => setCrop((c) => ({ ...c, x: clamp(x, 0, 1 - c.w) }))}
        />
        <CropField
          label={t.y}
          value={crop.y}
          onChange={(y) => setCrop((c) => ({ ...c, y: clamp(y, 0, 1 - c.h) }))}
        />
        <CropField
          label={t.w}
          value={crop.w}
          onChange={(w) => setCrop((c) => sizeCrop(c, "w", w, lock))}
        />
        <CropField
          label={t.h}
          value={crop.h}
          onChange={(h) => setCrop((c) => sizeCrop(c, "h", h, lock))}
        />
      </div>
    </div>
  );
  const previewBox = (
    <div
      className="max-h-[28rem] min-h-32 overflow-auto rounded-md border bg-background p-3"
      data-slot="media-editor-preview"
    >
      {preview ? (
        preview(value)
      ) : src ? (
        <FramedPicture
          src={src}
          alt={value.alt}
          framing={framing}
          ratio={pictureRatio}
          title={value.title || undefined}
          description={value.description || undefined}
          caption={value.caption || undefined}
        />
      ) : null}
    </div>
  );
  const previewActions = !settings.crop ? null : cropping ? (
    <>
      <div className="flex items-center gap-2">
        <Switch
          id="media-editor-crop-lock"
          data-slot="media-editor-crop-lock"
          checked={lock !== null}
          onCheckedChange={(on) => setLock(on ? crop.w / crop.h : null)}
        />
        <Label htmlFor="media-editor-crop-lock" className="text-caption">
          {t.lockShape}
        </Label>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-slot="media-editor-crop-reset"
        disabled={isWholeCrop(crop)}
        onClick={() => {
          setCrop(WHOLE);
          // A locked window keeps the shape it now has: the whole picture's.
          if (lock !== null) setLock(WHOLE.w / WHOLE.h);
        }}
      >
        {t.reset}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-slot="media-editor-crop-done"
        onClick={() => setCropping(false)}
      >
        {t.cropDone}
      </Button>
    </>
  ) : (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-slot="media-editor-crop-start"
      onClick={() => setCropping(true)}
    >
      <CropIcon aria-hidden />
      {t.cropStart}
    </Button>
  );
  const widthLabel =
    align === "full"
      ? t.full
      : pixelWidth
        ? pixelsWidth === null
          ? t.widthAuto
          : `${pixelsWidth} ${t.widthPixels}`
        : percentWidth === null
          ? t.widthAuto
          : `${percentWidth}% ${t.widthPercent}`;
  const textRows =
    settings.text.length > 0 ? (
      <>
        {settings.text.includes("title") ? (
          <TextRow
            name="title"
            label={t.textTitle}
            field={title}
            {...(settings.heading
              ? {
                  placeholder: suggested?.title,
                  hint: t.includeTitleHint,
                }
              : { suggested: suggested?.title })}
            onChange={setTitle}
          />
        ) : null}
        {settings.text.includes("description") ? (
          <TextRow
            name="description"
            label={t.textDescription}
            field={description}
            multiline
            suggested={suggested?.description}
            onChange={setDescription}
          />
        ) : null}
        {settings.text.includes("caption") ? (
          <TextRow
            name="caption"
            label={t.textCaption}
            field={caption}
            autoFocus={opensOnCaption}
            onChange={setCaption}
          />
        ) : null}
      </>
    ) : null;
  const cardSwitch = settings.frame ? (
    <SwitchRow
      id="media-editor-card"
      label={t.card}
      hint={t.cardHint}
      checked={card}
      onChange={setCard}
    />
  ) : null;
  const content = (
    <>
      {settings.step ? (
        <div className="flex flex-col gap-1.5">
          <Label>{t.step}</Label>
          <Select
            value={step ?? WHOLE_STORY}
            onValueChange={(next) =>
              setStep(next === WHOLE_STORY ? null : next)
            }
          >
            <SelectTrigger aria-label={t.step} data-slot="media-editor-step">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={WHOLE_STORY}>{t.wholeStory}</SelectItem>
              {step && !steps?.some((s) => s.value === step) ? (
                <SelectItem value={step}>{step}</SelectItem>
              ) : null}
              {(steps ?? []).map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.title || s.value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {textRows}
      {settings.alt ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="media-editor-alt">{t.alt}</Label>
          <Input
            id="media-editor-alt"
            data-slot="media-editor-alt"
            value={alt}
            onChange={(event) => setAlt(event.target.value)}
          />
          <p className="text-caption text-muted-foreground">{t.altHint}</p>
        </div>
      ) : null}
      {settings.details ? (
        <SwitchRow
          id="media-editor-details"
          label={t.details}
          hint={t.detailsHint}
          checked={details}
          onChange={setDetails}
        />
      ) : null}
    </>
  );
  // Appearance is the diagram's own look; a kind without any (a picture) has no such tab.
  const appearance =
    settings.look.length > 0 ? (
      <>
        {settings.look.includes("background") ? (
          <SegmentedField
            label={t.background}
            data-slot="media-editor-background"
            className="flex-row items-center justify-between gap-3"
            value={look.background ? "color" : "none"}
            onValueChange={(next) => {
              if (next)
                setLook((l) => ({
                  ...l,
                  background: next === "color",
                }));
            }}
            options={[
              { value: "color", label: t.backgroundColor },
              { value: "none", label: t.backgroundNone },
            ]}
          />
        ) : null}
        {settings.look
          .filter(
            (flag): flag is Exclude<LookFlag, "background"> =>
              flag !== "background",
          )
          .map((flag) => (
            <LookSwitch
              key={flag}
              flag={flag}
              label={LOOK_LABELS[flag]}
              checked={look[flag]}
              onChange={(on) => setLook((l) => ({ ...l, [flag]: on }))}
            />
          ))}
        {cardSwitch}
      </>
    ) : null;
  const sizeRange = pixelWidth
    ? { min: pixelRange.min, max: pixelRange.max, step: pixelRange.step }
    : { min: PERCENT.min, max: 100, step: PERCENT.step };
  // A catalog picture's own size is 64 (written as none); a picture in pixels always has one.
  const shownPixels = pixelsWidth ?? (iconWidth ? PIXELS.own : text);
  const setPixelWidth = (next: number) =>
    setPixels(iconWidth && next === PIXELS.own ? null : next);
  const layout =
    settings.width !== null || settings.newPage || settings.shape ? (
      <>
        {settings.width !== null ? (
          <>
            <SegmentedField
              label={t.align}
              className="gap-2"
              value={align}
              onValueChange={(next) => {
                if (!next) return;
                setAlign(next as FramingAlign);
                // Full width has no width of its own: left, centre and right after it draw the
                // picture at its own width, as the node toolbar's Width Full then Align does.
                if (next === "full") setPercent(null);
              }}
            >
              <ToggleGroupItem
                value="left"
                aria-label={t.left}
                data-align="left"
                disabled={!alignable}
              >
                <AlignLeft className="size-4" aria-hidden />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="center"
                aria-label={t.center}
                data-align="center"
                disabled={!alignable}
              >
                <AlignCenter className="size-4" aria-hidden />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="right"
                aria-label={t.right}
                data-align="right"
                disabled={!alignable}
              >
                <AlignRight className="size-4" aria-hidden />
              </ToggleGroupItem>
              {pixelWidth ? null : (
                <ToggleGroupItem
                  value="full"
                  aria-label={t.full}
                  data-align="full"
                >
                  <StretchHorizontal className="size-4" aria-hidden />
                </ToggleGroupItem>
              )}
            </SegmentedField>
            {alignable ? null : (
              <p
                className="-mt-2 text-caption text-muted-foreground"
                data-slot="media-editor-align-hint"
              >
                {t.alignHint}
              </p>
            )}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="media-editor-width-value">{t.width}</Label>
                <span
                  className="text-caption text-muted-foreground"
                  data-slot="media-editor-width-label"
                >
                  {widthLabel}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <Slider
                  {...sizeRange}
                  className="flex-1"
                  value={[
                    pixelWidth
                      ? shownPixels
                      : align === "full"
                        ? 100
                        : (percentWidth ?? 100),
                  ]}
                  onValueChange={([next]) =>
                    pixelWidth
                      ? next === undefined
                        ? setPixels(null)
                        : setPixelWidth(next)
                      : setPercentWidth(next === 100 ? null : (next ?? null))
                  }
                  aria-label={t.width}
                  data-slot="media-editor-width"
                />
                <div className="flex shrink-0 items-center gap-1">
                  <NumberInput
                    id="media-editor-width-value"
                    data-slot="media-editor-width-value"
                    aria-label={
                      pixelWidth ? t.widthValuePixels : t.widthValuePercent
                    }
                    min={sizeRange.min}
                    max={sizeRange.max}
                    step={1}
                    // "1600", not "1,600": a size in pixels reads as one number.
                    formatOptions={{ useGrouping: false }}
                    value={
                      pixelWidth
                        ? (pixels ?? shownPixels)
                        : align === "full"
                          ? 100
                          : (percent ?? 100)
                    }
                    onValueChange={(next) => {
                      if (next === null) return;
                      if (pixelWidth) setPixelWidth(next);
                      else setPercentWidth(next === 100 ? null : next);
                    }}
                    className="w-32"
                  />
                  {either ? (
                    // Full width is a share of the text: the unit waits while it is chosen.
                    <ToggleGroup
                      type="single"
                      size="sm"
                      variant="outline"
                      aria-label={t.unit}
                      data-slot="media-editor-width-unit"
                      value={unit}
                      disabled={align === "full"}
                      onValueChange={(next) => {
                        if (next) switchUnit(next as WidthUnit);
                      }}
                    >
                      <ToggleGroupItem
                        value="percent"
                        aria-label={t.unitPercentName}
                        data-unit="percent"
                      >
                        {t.unitPercent}
                      </ToggleGroupItem>
                      <ToggleGroupItem
                        value="pixels"
                        aria-label={t.unitPixelsName}
                        data-unit="pixels"
                      >
                        {t.unitPixels}
                      </ToggleGroupItem>
                    </ToggleGroup>
                  ) : (
                    <span
                      className="text-caption text-muted-foreground"
                      aria-hidden
                    >
                      {pixelWidth ? t.unitPixels : t.unitPercent}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : null}
        {settings.shape ? (
          <div
            className="flex flex-col gap-3"
            data-slot="media-editor-shape-group"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="media-editor-shape">{t.shape}</Label>
              <Select
                value={cropped ? OWN_SHAPE : (aspect ?? OWN_SHAPE)}
                disabled={cropped}
                onValueChange={(next) =>
                  setAspect(
                    FRAMING_ASPECTS.includes(next as FramingAspect)
                      ? (next as FramingAspect)
                      : null,
                  )
                }
              >
                <SelectTrigger
                  id="media-editor-shape"
                  aria-label={t.shape}
                  data-slot="media-editor-shape"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={OWN_SHAPE}>{t.shapeOwn}</SelectItem>
                  {FRAMING_ASPECTS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {ASPECT_LABELS[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {cropped ? (
                <p className="text-caption text-muted-foreground">
                  {t.shapeCropped}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <SegmentedField
                label={t.fit}
                data-slot="media-editor-fit"
                className="flex-row items-center justify-between gap-3"
                value={fit}
                disabled={!shaped}
                onValueChange={(next) => {
                  if (next === "cover" || next === "contain") setFit(next);
                }}
                options={[
                  { value: "cover", label: t.fitCover },
                  { value: "contain", label: t.fitContain },
                ]}
              />
              <p className="text-caption text-muted-foreground">{t.fitHint}</p>
            </div>
          </div>
        ) : null}
        {/* A picture has no Appearance tab: its card stands with its size and shape. */}
        {appearance ? null : cardSwitch}
        {settings.newPage ? (
          <SwitchRow
            id="media-editor-new-page"
            label={t.newPage}
            hint={t.newPageHint}
            checked={newPage}
            onChange={setNewPage}
          />
        ) : null}
      </>
    ) : null;
  const tabs = [
    { id: "content" as const, content },
    ...(appearance ? [{ id: "appearance" as const, content: appearance }] : []),
    ...(layout ? [{ id: "layout" as const, content: layout }] : []),
  ];
  const kindName = t.kinds[source?.component ? "component" : kind];
  const KindMark = referenceKindIcon(kind, source?.component === true);
  const List = replace?.List;
  const wrongKind = choice !== null && choice.name !== kind;
  return (
    <BlockEditorShell
      slot="media-editor"
      data-kind={kind}
      title={t[TITLE_KEYS[kind]]}
      description={settings.heading ? t.descriptionInclude : t.description}
      source={
        source
          ? {
              title: source.label,
              kind: kindName,
              location: source.location,
              thumbnail: src,
              icon: <KindMark className="size-5" />,
              openHref: source.openHref,
              onReplace:
                List && kind !== "include"
                  ? () => {
                      setCropping(false);
                      setChoice(null);
                      setReplacing(true);
                    }
                  : undefined,
            }
          : null
      }
      tabs={tabs}
      previewLabel={cropping ? t.crop : t.preview}
      previewActions={previewActions}
      preview={cropping ? cropColumn : previewBox}
      step={
        replacing && List
          ? {
              id: "replace",
              description: t.replaceDescription(t.kindNouns[kind]),
              body: (
                <div className="flex min-h-0 flex-1 flex-col">
                  <List onChoice={setChoice} />
                </div>
              ),
              onBack: () => {
                setReplacing(false);
                setChoice(null);
              },
              footerStart: wrongKind ? (
                <p
                  className="text-caption text-destructive"
                  role="status"
                  data-slot="media-editor-replace-refused"
                >
                  {t.sameKind(t.kindNouns[kind])}
                </p>
              ) : null,
              primary: {
                label: t.replaceUse,
                slot: "media-editor-replace-use",
                disabled: choice === null || wrongKind,
                onClick: () => {
                  if (!choice || choice.name !== kind) return;
                  replace?.onPick(choice);
                  setReplacing(false);
                  setChoice(null);
                },
              },
            }
          : null
      }
      onClose={onClose}
      onApply={() => onApply(value)}
    />
  );
}

/** A switch with its label and a line under it. */
function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-caption text-muted-foreground">{hint}</p>
      </div>
      <Switch
        id={id}
        data-slot={id}
        checked={checked}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function LookSwitch({
  flag,
  label,
  checked,
  onChange,
}: {
  flag: Exclude<LookFlag, "background">;
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id}>{label}</Label>
      <Switch
        id={id}
        data-slot={`media-editor-${flag.toLowerCase()}`}
        checked={checked}
        onCheckedChange={onChange}
      />
    </div>
  );
}
