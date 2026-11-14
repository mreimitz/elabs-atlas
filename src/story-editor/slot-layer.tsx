/**
 * DG-225 D2: editing a slide's text in place. The layer sits over the slide on `SlideStage`'s
 * `overlay`, measured from the canvas `onCanvas` hands over (letterboxed and scaled), and puts
 * a target over each text slot (the title, the subtitle, each region that holds only text) and
 * each embed. Click or Enter on a slot opens the one live editor on it (`SlotEditor`); its
 * commits are `setSlotText` splices, so typing in the title rewrites only the `#` line. A slide
 * embed's target selects it and shows its bubble (`EmbedBubble`, P35); the Slide tab shows the
 * same controls. A reader (`editable` false) gets no layer at all.
 *
 * Stacking, shared with the box layer (D3) inside the stage's overlay, is `OVERLAY_Z`'s
 * (`overlay-order.ts`): the slot and embed targets here sit over the box layer's chrome targets
 * (a press on the title's top edge, where a fixed template zone overlaps it, reaches the title)
 * and under its box frames; the open editor sits over the frames; this layer's refusal at
 * `notice`.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { useLayer } from "../shell/layer-stack";
import {
  readSlotText,
  setSlotText,
  type SlideSlot,
} from "../story/slide-source-edit";
import { EmbedBubble, EMBED_LABELS } from "./embed-bubble";
import { OVERLAY_Z } from "./overlay-order";
import { setEmbedAttribute } from "./embed-source";
import { SlotEditor, type SlotCommit } from "./slot-editor";
import { BUDGET_LABELS, slotBudget } from "./slot-budget";
import type { PanelTab, SlideEditingProps } from "./types";

export interface SlotLayerProps extends SlideEditingProps {
  focusedSlot: string | null;
  onFocusedSlotChange: (nodeId: string | null) => void;
  /** D2: opens a tab of the story panel (the embed bubble's All settings opens `slide`). */
  onOpenPanel?: (tab: PanelTab) => void;
}

export const SLOT_LABELS = {
  layer: "Slide text and embeds",
  title: "Title",
  subtitle: "Subtitle",
  region: (name: string) => `Region ${name}`,
  edit: (name: string) => `Edit the ${name.toLowerCase()}`,
  editRegion: (name: string) => `Edit region ${name}`,
  embed: (kind: string) => `Select the ${kind.toLowerCase()}`,
} as const;

/** One editable text slot of a slide: its rendered region and its source slot. */
export interface TextSlot {
  /** The slot's id (`focusedSlot`): `title`, `subtitle` or the rendered region's name. */
  id: string;
  slot: SlideSlot;
  label: string;
  singleLine: boolean;
}

/**
 * The text slots of slide `slideId`: the title and subtitle headings, and each region whose
 * source holds text only (a region with a directive, a primitive or an embed, is not edited as
 * text). `main` is the layout's default region, where the unnamed region renders.
 */
export function textSlots(
  source: string,
  slideId: string,
  main: string | null,
  rendered: ReadonlyMap<string, string>,
): TextSlot[] {
  const slides = parsePresentation(source).slides.filter(
    (s) => s.attributes.id === slideId,
  );
  if (slides.length !== 1) return [];
  const slide = slides[0]!;
  const slots: TextSlot[] = [];
  const headsInMain =
    (slide.title && !rendered.has("title")) ||
    (slide.subtitle && !rendered.has("subtitle"));
  if (slide.title && rendered.has("title"))
    slots.push({
      id: "title",
      slot: "title",
      label: SLOT_LABELS.title,
      singleLine: true,
    });
  if (slide.subtitle && rendered.has("subtitle"))
    slots.push({
      id: "subtitle",
      slot: "subtitle",
      label: SLOT_LABELS.subtitle,
      singleLine: true,
    });
  for (const region of slide.regions) {
    const name = region.name ?? main;
    if (name === null || !rendered.has(name)) continue;
    if (region.name === null && headsInMain) continue;
    if (!region.nodes.length) continue;
    if (region.nodes.some((node) => node.type === "directive")) continue;
    if (slots.some((slot) => slot.id === name)) continue;
    slots.push({
      id: name,
      slot: { region: region.name },
      label: SLOT_LABELS.region(name),
      singleLine: rendered.get(name) === "inline",
    });
  }
  return slots;
}

/**
 * The text budget of slot `slotId` on the slide drawn in `canvas` (the Slide tab's budget line,
 * rescore 2 fix 1): the layout the canvas drew and the slot's text as the source holds it, read
 * the way the layer reads them. Null when the slot is not a text slot or its layout sets none.
 */
export function slotBudgetOnCanvas(
  canvas: HTMLElement | null,
  manifest: unknown,
  source: string,
  slideId: string,
  slotId: string,
) {
  if (!canvas) return null;
  const layoutId =
    canvas.querySelector(".pr-slide")?.getAttribute("data-layout") ?? "";
  const main =
    (
      (manifest as { layouts?: unknown } | null)?.layouts as
        Record<string, { main?: string | null }> | undefined
    )?.[layoutId]?.main ?? null;
  const types = new Map(
    [...canvas.querySelectorAll(".pr-slide > [data-region]")].map((el) => [
      el.getAttribute("data-region")!,
      el.getAttribute("data-type") ?? "",
    ]),
  );
  const slot = textSlots(source, slideId, main, types).find(
    (s) => s.id === slotId,
  );
  if (!slot) return null;
  const read = readSlotText(source, slideId, slot.slot);
  return read.ok ? slotBudget(manifest, layoutId, slot.id, read.value) : null;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Measured {
  /** The slide's layout, whose regions set each slot's text budget. */
  layoutId?: string;
  slots: (TextSlot & { box: Box; type: TextStyle })[];
  embeds: { id: string; kind: string; box: Box }[];
}

interface TextStyle {
  fontFamily: string;
  fontWeight: string;
  fontStyle: string;
  fontSize: number;
  lineHeight: string;
  color: string;
  textAlign: string;
  letterSpacing: string;
  textTransform: string;
}

const EMPTY: Measured = { slots: [], embeds: [] };

function boxOf(element: Element, origin: DOMRect): Box {
  const r = element.getBoundingClientRect();
  return {
    left: r.left - origin.left,
    top: r.top - origin.top,
    width: r.width,
    height: r.height,
  };
}

/** The type of a slot's text, from its first text element. */
function typeOf(region: Element): TextStyle {
  const text = region.querySelector("h1, h2, h3, p, li, span") ?? region;
  const s = getComputedStyle(text);
  return {
    fontFamily: s.fontFamily,
    fontWeight: s.fontWeight,
    fontStyle: s.fontStyle,
    fontSize: parseFloat(s.fontSize) || 16,
    lineHeight: s.lineHeight,
    color: s.color,
    textAlign: s.textAlign,
    letterSpacing: s.letterSpacing,
    textTransform: s.textTransform,
  };
}

const HIDDEN = "data-slot-editing";

export function SlotLayer({
  source,
  onSourceEdit,
  canvas,
  scale,
  slideId,
  manifest,
  selection,
  onSelectionChange,
  editable,
  focusedSlot,
  onFocusedSlotChange,
  onOpenPanel,
}: SlotLayerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<Measured>(EMPTY);
  const [refusal, setRefusal] = useState<string | null>(null);
  /** The source after this layer's last write, until the next render brings it. */
  const latest = useRef(source);
  latest.current = source;
  const targets = useRef(new Map<string, HTMLButtonElement>());

  const measure = useCallback(() => {
    const root = layer.current;
    if (!root || !canvas) return setMeasured(EMPTY);
    const origin = root.getBoundingClientRect();
    const slide = canvas.querySelector(".pr-slide");
    const regions = new Map<string, Element>();
    for (const element of canvas.querySelectorAll(".pr-slide > [data-region]"))
      regions.set(element.getAttribute("data-region")!, element);
    const layoutId = slide?.getAttribute("data-layout") ?? "";
    const main =
      (
        manifest.layouts as Record<string, { main?: string | null }> | undefined
      )?.[layoutId]?.main ?? null;
    const types = new Map(
      [...regions].map(([name, el]) => [
        name,
        el.getAttribute("data-type") ?? "",
      ]),
    );
    const slots = textSlots(latest.current, slideId, main, types).map(
      (slot) => {
        const region = regions.get(slot.id)!;
        // The open slot's region stays hidden under its editor, also after the slide redraws.
        if (slot.id === focusedSlot) region.setAttribute(HIDDEN, "");
        (region as HTMLElement).style.visibility =
          slot.id === focusedSlot ? "hidden" : "";
        return { ...slot, box: boxOf(region, origin), type: typeOf(region) };
      },
    );
    const embeds = [
      ...canvas.querySelectorAll<HTMLElement>("[data-embed][data-id]"),
    ].map((element) => ({
      id: element.getAttribute("data-id")!,
      kind: element.getAttribute("data-embed")!,
      box: boxOf(element, origin),
    }));
    setMeasured({ layoutId, slots, embeds });
  }, [canvas, manifest, slideId, focusedSlot]);

  useLayoutEffect(() => {
    if (!editable) return;
    measure();
  }, [editable, measure, scale, source]);

  useEffect(() => {
    if (!editable || !canvas) return;
    const resize = new ResizeObserver(() => measure());
    resize.observe(canvas);
    if (layer.current) resize.observe(layer.current);
    const redraw = new MutationObserver(() => measure());
    redraw.observe(canvas, { childList: true, subtree: true });
    return () => {
      resize.disconnect();
      redraw.disconnect();
    };
  }, [editable, canvas, measure]);

  // The open slot closes when the slide changes or editing ends; its region shows again.
  const shownSlide = useRef(slideId);
  useEffect(() => {
    if (shownSlide.current !== slideId || !editable) {
      shownSlide.current = slideId;
      if (focusedSlot !== null) onFocusedSlotChange(null);
    }
  }, [slideId, editable, focusedSlot, onFocusedSlotChange]);
  useEffect(() => {
    if (focusedSlot !== null || !canvas) return;
    for (const region of canvas.querySelectorAll<HTMLElement>(`[${HIDDEN}]`)) {
      region.removeAttribute(HIDDEN);
      region.style.visibility = "";
    }
  }, [focusedSlot, canvas]);

  const open = measured.slots.find((slot) => slot.id === focusedSlot) ?? null;
  /** A slot's text budget over the source as it is now (rescore fix 5). */
  const budgetOf = (slot: TextSlot) => {
    const read = readSlotText(latest.current, slideId, slot.slot);
    return read.ok
      ? slotBudget(manifest, measured.layoutId ?? "", slot.id, read.value)
      : null;
  };

  const commit = useCallback(
    (slot: SlideSlot, next: string): SlotCommit => {
      const result = setSlotText(latest.current, slideId, slot, next);
      if (!result.ok) return { ok: false, message: result.message };
      if (result.changed) {
        latest.current = result.text;
        onSourceEdit(result.text);
      }
      const read = readSlotText(result.text, slideId, slot);
      return read.ok
        ? { ok: true, value: read.value }
        : { ok: false, message: read.message };
    },
    [slideId, onSourceEdit],
  );

  const focusSlot = (slot: TextSlot) => {
    onSelectionChange({ slideId, kind: "slot", nodeId: slot.id });
    // A slot the source does not lay out plainly (a region that goes on after the notes) is
    // not opened: its reason shows, and nothing changes.
    const read = readSlotText(latest.current, slideId, slot.slot);
    if (!read.ok) return setRefusal(read.message);
    setRefusal(null);
    onFocusedSlotChange(slot.id);
  };
  const leave = useCallback(() => {
    const id = focusedSlot;
    onFocusedSlotChange(null);
    // Focus goes back to the slot's target, unless it went somewhere already (a press on
    // another slot opens that one, whose editor takes the focus).
    if (id)
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active === null || active === document.body)
          targets.current.get(id)?.focus();
      });
  }, [focusedSlot, onFocusedSlotChange]);

  const selectedEmbed =
    selection?.slideId === slideId && selection.kind === "embed"
      ? selection.nodeId
      : null;
  const embedTarget =
    selectedEmbed !== null
      ? measured.embeds.find((embed) => embed.id === selectedEmbed)
      : undefined;
  useLayer(
    editable && selectedEmbed !== null && focusedSlot === null,
    "story-embed",
    () => onSelectionChange({ slideId, kind: null, nodeId: null }),
  );
  const setEmbed = useCallback(
    (key: string, value: string) => {
      if (selectedEmbed === null) return;
      const result = setEmbedAttribute(
        latest.current,
        slideId,
        selectedEmbed,
        key,
        value,
      );
      if (!result.ok) return setRefusal(result.message);
      setRefusal(null);
      if (result.changed) {
        latest.current = result.text;
        onSourceEdit(result.text);
      }
    },
    [selectedEmbed, slideId, onSourceEdit],
  );
  const openSettings = useMemo(
    () => (onOpenPanel ? () => onOpenPanel("slide") : undefined),
    [onOpenPanel],
  );

  if (!editable || !canvas) return null;

  const editorStyle = (
    slot: (typeof measured.slots)[number],
  ): CSSProperties => ({
    left: slot.box.left,
    top: slot.box.top,
    width: slot.box.width,
    // The slot's own height: longer text scrolls inside the slot (rescore 2, fix 1).
    height: slot.box.height,
    fontFamily: slot.type.fontFamily,
    fontWeight: slot.type.fontWeight,
    fontStyle: slot.type.fontStyle,
    fontSize: slot.type.fontSize * scale,
    lineHeight:
      slot.type.lineHeight === "normal"
        ? "normal"
        : `${(parseFloat(slot.type.lineHeight) || 0) * scale}px`,
    color: slot.type.color,
    textAlign: slot.type.textAlign as CSSProperties["textAlign"],
    letterSpacing: slot.type.letterSpacing,
    textTransform: slot.type.textTransform as CSSProperties["textTransform"],
  });

  return (
    <div
      ref={layer}
      data-slot="story-slot-layer"
      aria-label={SLOT_LABELS.layer}
      role="group"
      className="absolute inset-0"
    >
      {measured.slots.map((slot) =>
        slot.id === focusedSlot ? null : (
          <button
            key={`slot-${slot.id}`}
            ref={(element) => {
              if (element) targets.current.set(slot.id, element);
              else targets.current.delete(slot.id);
            }}
            type="button"
            data-slot-target={slot.id}
            aria-label={
              typeof slot.slot === "string"
                ? SLOT_LABELS.edit(slot.label)
                : SLOT_LABELS.editRegion(slot.id)
            }
            aria-description={
              budgetOf(slot)?.level === "over"
                ? BUDGET_LABELS.overFlag
                : undefined
            }
            data-budget={budgetOf(slot)?.level === "over" ? "over" : undefined}
            aria-pressed={
              selection?.kind === "slot" && selection.nodeId === slot.id
            }
            className={`pointer-events-auto absolute ${OVERLAY_Z.slot} cursor-text rounded-sm bg-transparent outline-none hover:ring-1 hover:ring-primary/60 focus-visible:ring-2 focus-visible:ring-primary data-[budget=over]:ring-2 data-[budget=over]:ring-destructive data-[budget=over]:ring-offset-2 data-[budget=over]:ring-offset-transparent`}
            style={slot.box}
            onClick={() => focusSlot(slot)}
          />
        ),
      )}
      {measured.embeds.map((embed) => (
        <button
          key={`embed-${embed.id}`}
          ref={(element) => {
            if (element) targets.current.set(`embed:${embed.id}`, element);
            else targets.current.delete(`embed:${embed.id}`);
          }}
          type="button"
          data-embed-target={embed.id}
          aria-label={SLOT_LABELS.embed(
            EMBED_LABELS.kinds[embed.kind] ?? embed.kind,
          )}
          aria-pressed={selectedEmbed === embed.id}
          className={`pointer-events-auto absolute ${OVERLAY_Z.slot} rounded-sm bg-transparent outline-none hover:ring-1 hover:ring-primary/60 focus-visible:ring-2 focus-visible:ring-primary aria-pressed:ring-2 aria-pressed:ring-primary`}
          style={embed.box}
          onClick={() => {
            setRefusal(null);
            onSelectionChange({ slideId, kind: "embed", nodeId: embed.id });
          }}
        />
      ))}
      {open ? (
        <SlotEditor
          key={`${slideId}:${open.id}`}
          value={(() => {
            const read = readSlotText(latest.current, slideId, open.slot);
            return read.ok ? read.value : "";
          })()}
          singleLine={open.singleLine}
          label={open.label}
          style={editorStyle(open)}
          onCommit={(next) => commit(open.slot, next)}
          onLeave={leave}
          budget={budgetOf(open)}
        />
      ) : null}
      {embedTarget &&
      focusedSlot === null &&
      targets.current.get(`embed:${embedTarget.id}`)
        ? createPortal(
            <EmbedBubble
              source={source}
              slideId={slideId}
              embedId={embedTarget.id}
              element={targets.current.get(`embed:${embedTarget.id}`)!}
              onSet={setEmbed}
              onOpenSettings={openSettings}
            />,
            document.body,
          )
        : null}
      {refusal ? (
        <p
          role="alert"
          data-slot="slot-refusal"
          className={`pointer-events-auto absolute bottom-2 left-2 ${OVERLAY_Z.notice} max-w-[min(28rem,90%)] rounded-md border border-destructive bg-popover px-2 py-1 text-caption text-destructive shadow-popover`}
        >
          {refusal}
        </p>
      ) : null}
    </div>
  );
}
