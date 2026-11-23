/**
 * DG-370 (plan 3.8, RS-32 operations contract: "Slide editor | Link | linkElement"): the slide
 * editor's Link control. A selected element (a box, an element of the design, an embed) links to
 * a scene of this story, picked by its label, or to a web address, and a link is removed the
 * same way; every change is one `linkElement` operation run through `applyEditorOperations`, so
 * the bytes the editor writes are the bytes `story` (verb write) writes. Selected words in a text slot
 * link through the slot's own text editor (`WordsLinkButton`): the contract says linked words
 * are ordinary Markdown `[words](#scene)` the text editor writes, so the words' link is a mark in
 * that editor and reaches the source through the slot's `setSlot` write, never `linkElement`.
 *
 * In the player a scene link is a go-to with Return and a web address opens beside the story
 * (`src/story-player/chrome/slide-links.ts`); Atlas asset links are not offered here because the
 * compiler takes only `#scene` and http(s) addresses (L-402).
 *
 * Exports
 * - `LINK_LABELS` the words the control shows.
 * - `linkScenes(source)` the scenes a link may name, `{ id, label }` in story order.
 * - `readElementLink(source, slideId, elementId)` the element's link now: `{ scene }`,
 *   `{ url }` or null.
 * - `linkElementOperation(slideId, elementId, target)` the one operation a change runs.
 * - `LinkForm` the shared form: scene picker, web address, remove.
 * - `ElementLinkSection` the Slide tab's Link section for a selected element.
 * - `WordsLinkButton` the slot editor's Link button and popover for selected words.
 */
import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Label,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { Link2 } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { compileStory } from "../../server/managed/story-envelope.mjs";
import {
  PRESENTATION_ID,
  parsePresentation,
} from "../../server/managed/story-source.mjs";
import type { PresentationSourceNode } from "../../server/managed/story-source.mjs";
import { linkAt, removeLink, setLink } from "../document-editor/engine/link";
import { applyEditorOperations, type EditorOperation } from "./slide-actions";
import type { SourceEdit } from "./types";

export const LINK_LABELS = {
  section: "Link",
  open: "Link",
  scene: "Scene",
  choose: "Choose a scene",
  address: "Web address",
  addressPlaceholder: "https://",
  apply: "Link to address",
  remove: "Remove link",
  none: "No link",
  toScene: (label: string) => `Links to scene ${label}`,
  toAddress: (url: string) => `Links to ${url}`,
  badAddress: "The address must be a full http or https address.",
  wordsHint: "Select words to link them.",
} as const;

/** What a link points at; null for no link. */
export type LinkTarget = { scene: string } | { url: string } | null;

/** A scene a link may name, by its label. */
export interface LinkScene {
  id: string;
  label: string;
}

/** The scenes of the story, in story order, each once: its title, else its id. */
export function linkScenes(source: string): LinkScene[] {
  const slides = parsePresentation(source).slides;
  const out = new Map<string, string>();
  const scenes = (compileStory(source, slides).story?.scenes ?? []) as {
    id?: unknown;
    title?: unknown;
  }[];
  for (const scene of scenes)
    if (typeof scene.id === "string" && !out.has(scene.id))
      out.set(
        scene.id,
        typeof scene.title === "string" && scene.title.trim()
          ? scene.title.trim()
          : scene.id,
      );
  for (const slide of slides) {
    const id = slide.attributes?.id;
    if (typeof id === "string" && !out.has(id))
      out.set(id, slide.title?.text?.trim() || id);
  }
  // A title's highlight marks (`==words==`) are the slide's styling, not its label; two scenes
  // with one title are told apart by their ids.
  const plain = [...out].map(([id, label]) => ({
    id,
    label: label.replace(/==([^=\n]+)==/g, "$1"),
  }));
  const count = new Map<string, number>();
  for (const s of plain) count.set(s.label, (count.get(s.label) ?? 0) + 1);
  return plain.map((s) =>
    (count.get(s.label) ?? 0) > 1 ? { ...s, label: `${s.label} (${s.id})` } : s,
  );
}

function findDirective(
  nodes: readonly PresentationSourceNode[] | undefined,
  id: string,
): PresentationSourceNode | null {
  for (const node of nodes ?? []) {
    if (node.type !== "directive") continue;
    if (node.id === id) return node;
    const inner = findDirective(node.children, id);
    if (inner) return inner;
  }
  return null;
}

/** The element's link as the source holds it: a scene, a web address, or null. */
export function readElementLink(
  source: string,
  slideId: string,
  elementId: string,
): LinkTarget {
  const slide = parsePresentation(source).slides.find(
    (s) => s.attributes?.id === slideId,
  );
  let node: PresentationSourceNode | null = null;
  for (const region of slide?.regions ?? []) {
    node = findDirective(region.nodes, elementId);
    if (node) break;
  }
  if (node?.type !== "directive") return null;
  const value = node.attributes.find((a) => a.key === "link")?.value;
  if (typeof value !== "string" || !value) return null;
  if (value.startsWith("#") && PRESENTATION_ID.test(value.slice(1)))
    return { scene: value.slice(1) };
  return /^https?:\/\//i.test(value) ? { url: value } : null;
}

/** The one operation a Link change runs (`target` null removes the link). */
export function linkElementOperation(
  slideId: string,
  elementId: string,
  target: LinkTarget,
): EditorOperation {
  return { op: "linkElement", slideId, elementId, target } as EditorOperation;
}

/** An http or https address, else null. */
function webAddress(value: string): string | null {
  const address = value.trim();
  if (!address || /\s/.test(address)) return null;
  try {
    const url = new URL(address);
    return url.protocol === "http:" || url.protocol === "https:"
      ? address
      : null;
  } catch {
    return null;
  }
}

export interface LinkFormProps {
  scenes: readonly LinkScene[];
  current: LinkTarget;
  editable: boolean;
  onApply(target: Exclude<LinkTarget, null>): void;
  onRemove(): void;
  /** Why the last change was refused, in words a person reads. */
  refusal?: string | null;
  /** Marks the form for tests and the walk (`data-slot`). */
  slot: string;
}

/** The scene picker, the web address and Remove: one change each. */
export function LinkForm({
  scenes,
  current,
  editable,
  onApply,
  onRemove,
  refusal,
  slot,
}: LinkFormProps) {
  const id = useId();
  const [address, setAddress] = useState(
    current && "url" in current ? current.url : "",
  );
  const [problem, setProblem] = useState<string | null>(null);
  const currentScene = current && "scene" in current ? current.scene : null;
  const label = (scene: string) =>
    scenes.find((s) => s.id === scene)?.label ?? scene;
  const summary =
    current === null
      ? LINK_LABELS.none
      : "scene" in current
        ? LINK_LABELS.toScene(label(current.scene))
        : LINK_LABELS.toAddress(current.url);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const url = webAddress(address);
    if (!url) return setProblem(LINK_LABELS.badAddress);
    setProblem(null);
    onApply({ url });
  };
  return (
    <div data-slot={slot} className="flex flex-col gap-2">
      <p
        data-slot="story-link-current"
        className="text-caption text-muted-foreground"
      >
        {summary}
      </p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-scene`} className="text-caption">
          {LINK_LABELS.scene}
        </Label>
        <Select
          value={currentScene ?? ""}
          disabled={!editable || scenes.length === 0}
          onValueChange={(scene) => {
            setProblem(null);
            onApply({ scene });
          }}
        >
          <SelectTrigger
            id={`${id}-scene`}
            className="h-8"
            data-slot="story-link-scene"
          >
            <SelectValue placeholder={LINK_LABELS.choose} />
          </SelectTrigger>
          <SelectContent>
            {scenes.map((scene) => (
              <SelectItem
                key={scene.id}
                value={scene.id}
                data-link-choice={scene.id}
              >
                {scene.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <form className="flex flex-col gap-1" onSubmit={submit}>
        <Label htmlFor={`${id}-address`} className="text-caption">
          {LINK_LABELS.address}
        </Label>
        <div className="flex gap-2">
          <Input
            id={`${id}-address`}
            className="h-8 min-w-0 flex-1"
            data-slot="story-link-address"
            type="url"
            inputMode="url"
            placeholder={LINK_LABELS.addressPlaceholder}
            value={address}
            readOnly={!editable}
            aria-invalid={problem ? true : undefined}
            onChange={(event) => setAddress(event.target.value)}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={!editable || !address.trim()}
            data-slot="story-link-apply"
          >
            {LINK_LABELS.apply}
          </Button>
        </div>
      </form>
      {current !== null && editable ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="self-start"
          data-slot="story-link-remove"
          onClick={() => {
            setProblem(null);
            setAddress("");
            onRemove();
          }}
        >
          {LINK_LABELS.remove}
        </Button>
      ) : null}
      {problem || refusal ? (
        <Alert variant="destructive" data-slot="story-link-refusal">
          <AlertDescription>{problem ?? refusal}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

export interface ElementLinkSectionProps {
  source: string;
  onSourceEdit: SourceEdit;
  slideId: string;
  elementId: string;
  editable: boolean;
}

/** The Slide tab's Link section for a selected box, element or embed (`linkElement`). */
export function ElementLinkSection({
  source,
  onSourceEdit,
  slideId,
  elementId,
  editable,
}: ElementLinkSectionProps) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const current = readElementLink(source, slideId, elementId);
  // Parsing and compiling the story is the costly part: once per source text, not per render.
  const scenes = useMemo(() => linkScenes(source), [source]);
  const run = (target: LinkTarget) => {
    const result = applyEditorOperations(source, [
      linkElementOperation(slideId, elementId, target),
    ]);
    if (!result.ok) return setRefusal(result.message);
    setRefusal(null);
    if (result.text !== source) onSourceEdit(result.text);
  };
  return (
    <section
      data-slot="story-slide-tab-link"
      aria-label={LINK_LABELS.section}
      className="flex flex-col gap-2 border-t border-border pt-3"
    >
      <h4 className="text-meta font-medium text-foreground">
        {LINK_LABELS.section}
      </h4>
      <LinkForm
        key={`${slideId}:${elementId}`}
        slot="story-element-link"
        scenes={scenes}
        current={current}
        editable={editable}
        refusal={refusal}
        onApply={run}
        onRemove={() => run(null)}
      />
    </section>
  );
}

/** The words a link acts on: the linked run the selection starts in, else the selection. */
function wordsRange(
  state: EditorState,
): { from: number; to: number; href: string } | null {
  const run = linkAt(state);
  if (run) return run;
  const { from, to, empty } = state.selection;
  return empty ? null : { from, to, href: "" };
}

/** The target a words link's address names. */
function targetOfHref(href: string): LinkTarget {
  if (href.startsWith("#") && PRESENTATION_ID.test(href.slice(1)))
    return { scene: href.slice(1) };
  return webAddress(href) ? { url: href } : null;
}

/** Where the Link button sits around the open slot editor, in the order it is tried. */
const BUTTON_PLACES: readonly CSSProperties[] = [
  { left: 0, bottom: "100%", marginBottom: 8 },
  { left: "100%", top: 0, marginLeft: 8 },
  { right: "100%", top: 0, marginRight: 8 },
  { left: 0, top: "100%", marginTop: 8 },
];

type Box = { left: number; top: number; right: number; bottom: number };
const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The first place for a `width` x `height` button around `editor` that covers no other slot
 * target (`targets`) and stays inside `bounds`; the first place when none does.
 */
export function buttonPlace(
  editor: Box,
  width: number,
  height: number,
  targets: readonly Box[],
  bounds: Box,
): number {
  const at = (i: number): Box => {
    const left =
      i === 0 || i === 3
        ? editor.left
        : i === 1
          ? editor.right + 8
          : editor.left - 8 - width;
    const top =
      i === 0
        ? editor.top - 8 - height
        : i === 3
          ? editor.bottom + 8
          : editor.top;
    return { left, top, right: left + width, bottom: top + height };
  };
  for (let i = 0; i < BUTTON_PLACES.length; i++) {
    const box = at(i);
    const inside =
      box.left >= bounds.left &&
      box.top >= bounds.top &&
      box.right <= bounds.right &&
      box.bottom <= bounds.bottom;
    if (inside && !targets.some((t) => overlaps(box, t))) return i;
  }
  return 0;
}

/** The popover's side: the first side of `editor` with room for `width` x `height` in `view`. */
export function popoverSide(
  editor: Box,
  width: number,
  height: number,
  view: { width: number; height: number },
): "bottom" | "top" | "right" | "left" {
  const room = {
    bottom: view.height - editor.bottom,
    top: editor.top,
    right: view.width - editor.right,
    left: editor.left,
  };
  if (room.bottom >= height + 16) return "bottom";
  if (room.top >= height + 16) return "top";
  if (room.right >= width + 16) return "right";
  if (room.left >= width + 16) return "left";
  return (Object.entries(room).sort((a, b) => b[1] - a[1])[0]![0] ??
    "bottom") as "bottom";
}

/** The popover's size the side is chosen for (`w-72`, the form's height with a refusal). */
const POPOVER_SIZE = { width: 288, height: 240 };

export interface WordsLinkButtonProps {
  view: EditorView;
  state: EditorState;
  scenes: readonly LinkScene[];
}

/**
 * The slot editor's Link button: on selected words (or a caret in linked words) it opens the
 * form; a scene writes `[words](#scene)`, an address `[words](address)`, Remove keeps the words.
 * The editor's own write-back then sets the slot (`setSlot`), one change, one undo step.
 */
export function WordsLinkButton({ view, state, scenes }: WordsLinkButtonProps) {
  const [open, setOpen] = useState(false);
  const range = wordsRange(state);
  const own = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(0);
  const [side, setSide] = useState<"bottom" | "top" | "right" | "left">(
    "bottom",
  );
  // The editor this button belongs to (`SlotEditor`'s root): the button sits beside it on no
  // other slot target (never over the subtitle above a body), and the popover opens on the
  // editor's side with room, so it never covers the words it links.
  const editorOf = () =>
    own.current?.closest<HTMLElement>('[data-slot="story-slot-editor"]') ??
    null;
  /** The editor and its Link button together: the popover opens beside both, covering neither. */
  const anchorBox = (): DOMRect => {
    const editor = editorOf()?.getBoundingClientRect();
    const button = own.current?.getBoundingClientRect();
    if (!editor || !button) return editor ?? new DOMRect();
    const left = Math.min(editor.left, button.left);
    const top = Math.min(editor.top, button.top);
    return new DOMRect(
      left,
      top,
      Math.max(editor.right, button.right) - left,
      Math.max(editor.bottom, button.bottom) - top,
    );
  };
  useLayoutEffect(() => {
    const editor = editorOf();
    const button = own.current;
    if (!editor || !button) return;
    const box = editor.getBoundingClientRect();
    const size = button.getBoundingClientRect();
    const targets = [
      ...editor.ownerDocument.querySelectorAll("[data-slot-target]"),
    ]
      .map((el) => el.getBoundingClientRect())
      // The open slot's own target lies under the editor.
      .filter((t) => !overlaps(t, box));
    const canvas =
      editor.parentElement?.getBoundingClientRect() ??
      new DOMRect(0, 0, innerWidth, innerHeight);
    setPlace(
      buttonPlace(box, size.width, size.height, targets, {
        left: Math.max(0, canvas.left),
        top: Math.max(0, canvas.top),
        right: Math.min(innerWidth, canvas.right),
        bottom: Math.min(innerHeight, canvas.bottom),
      }),
    );
  }, []);
  const apply = (href: string | null) => {
    const now = wordsRange(view.state);
    if (!now) return;
    const tr =
      href === null
        ? removeLink(view.state, now.from, now.to)
        : setLink(view.state, now.from, now.to, href);
    if (tr) view.dispatch(tr);
    setOpen(false);
    view.focus();
  };
  return (
    <Popover
      open={open && range !== null}
      onOpenChange={(next) => {
        if (next && editorOf())
          setSide(
            popoverSide(anchorBox(), POPOVER_SIZE.width, POPOVER_SIZE.height, {
              width: innerWidth,
              height: innerHeight,
            }),
          );
        setOpen(next);
      }}
    >
      <PopoverAnchor
        virtualRef={{
          current: {
            getBoundingClientRect: anchorBox,
          } as unknown as Element,
        }}
      />
      <div
        ref={own}
        data-slot="story-words-link-place"
        data-place={place}
        className="absolute"
        style={BUTTON_PLACES[place]}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-slot="story-words-link"
            disabled={range === null}
            title={range === null ? LINK_LABELS.wordsHint : undefined}
            // Keeps the text selection: the button never takes it from the editor.
            onPointerDown={(event) => event.preventDefault()}
            className="h-7 gap-1 px-2 shadow-popover"
          >
            <Link2 aria-hidden className="size-3.5" />
            {LINK_LABELS.open}
          </Button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        side={side}
        align="start"
        sideOffset={8}
        collisionPadding={8}
        className="w-72"
        data-slot="story-words-link-popover"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {range ? (
          <LinkForm
            key={`${range.from}:${range.to}:${range.href}`}
            slot="story-words-link-form"
            scenes={scenes}
            current={targetOfHref(range.href)}
            editable
            onApply={(target) =>
              apply("scene" in target ? `#${target.scene}` : target.url)
            }
            onRemove={() => apply(null)}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
