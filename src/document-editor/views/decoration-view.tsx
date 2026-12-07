/**
 * DG-168: a `::decoration` in the visual editor. A compact chip: a page thumbnail with the piece
 * where it lands and its name. A value left at the piece's default is written as no attribute,
 * so the directive stays short. A reference that names no piece shows as such (inspection warns
 * about it); the page draws nothing for it.
 *
 * DG-193: the form for the piece, `at`, `size` and `bleed` (`DecorationForm`) is shown by the
 * Block panel, opened from the block handle's Edit, instead of inside the chip.
 */
import { useNodeViewContext } from "@prosemirror-adapter/react";
import {
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from "@elabs-ai/components-ui";
import { Sparkles } from "lucide-react";
import { useId } from "react";
import {
  DECORATION_ANCHORS,
  decorationSize,
} from "../../../server/managed/document-references.mjs";
import {
  decorationMarker,
  designSlugOf,
} from "../../../server/managed/design-catalog.mjs";
import { useContentArtwork } from "../../catalog/content-artwork";
import {
  pieceName,
  retiredDecorationMessage,
  retiredSlugs,
} from "../../managed/retired-artwork";
import { DECORATION_ANCHOR_LABELS } from "../../catalog/design-labels";
import {
  contentDesignPieces,
  designPictureUrl,
  useDesignOverrides,
  type ContentArtwork,
} from "../../catalog/design-overrides";
import { DesignPagePreview } from "../../catalog/design-preview";
import type { DirectiveAttributes } from "../engine/schema";

export const DECORATION_VIEW_LABELS = {
  kind: "Decoration",
  unknown: "No design piece by this name: nothing is drawn",
  piece: "Picture",
  at: "Placement",
  size: "Width (share of page)",
  bleed: "Runs to the page edge",
  anchors: DECORATION_ANCHOR_LABELS,
} as const;

const L = DECORATION_VIEW_LABELS;

/**
 * DG-328 E2d: what a decoration that names no current piece says. A ref naming a piece the
 * design retired names it (the chip's short label, the form's full problems-list message); any
 * other ref keeps "No design piece by this name".
 */
export function unknownPieceText(
  ref: string | undefined,
  own?: ContentArtwork,
): {
  chip: string;
  message: string;
} {
  const slug = designSlugOf(ref);
  if (slug && retiredSlugs(own).has(slug)) {
    const name = pieceName(slug);
    return {
      chip: `${name} is retired from the theme's artwork: nothing is drawn`,
      message: retiredDecorationMessage(name),
    };
  }
  return { chip: L.unknown, message: L.unknown };
}

/** The attributes with `key` set to `value`, or without it when `value` is the default. */
export function withAttribute(
  attrs: DirectiveAttributes,
  key: string,
  value: string,
  fallback: string,
): DirectiveAttributes {
  const next: DirectiveAttributes = { ...attrs };
  if (value === fallback) delete next[key];
  else next[key] = value;
  return next;
}

/** DG-193: the decoration's fields, as the Block panel's tabs list them. */
export type DecorationField = "piece" | "at" | "size" | "bleed";

/** The form of a decoration's piece and placement; `fields` picks which (a panel tab's). */
export function DecorationForm({
  attributes: attrs,
  onChange,
  fields = ["piece", "at", "size", "bleed"],
}: {
  attributes: DirectiveAttributes;
  onChange(next: DirectiveAttributes): void;
  fields?: readonly DecorationField[];
}) {
  // DG-178: the pieces an administrator added or retired show at once. DG-569: the document's
  // own design artwork decides first.
  useDesignOverrides();
  const own = useContentArtwork();
  const pieces = contentDesignPieces(own);
  const piece = pieces.find((entry) => entry.name === attrs.ref);
  const marker = decorationMarker(attrs, pieces);
  const id = useId();
  if (!piece || !marker)
    return fields.includes("piece") ? (
      <p className="text-caption text-muted-foreground">
        {unknownPieceText(attrs.ref, own).message}
      </p>
    ) : null;
  const set = (key: string, value: string, fallback: string) =>
    onChange(withAttribute(attrs, key, value, fallback));
  return (
    <div
      data-slot="atlas-decoration-form"
      className="flex flex-wrap items-end gap-3 text-caption"
    >
      {fields.includes("piece") ? (
        <div className="flex min-w-40 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-piece`} className="text-caption">
            {L.piece}
          </Label>
          <Select
            value={piece.slug}
            // Another piece takes its own defaults: the placement attributes go.
            onValueChange={(slug) => onChange({ ref: `design/${slug}` })}
          >
            <SelectTrigger id={`${id}-piece`} className="h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pieces.map((entry) => (
                <SelectItem key={entry.slug} value={entry.slug}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {fields.includes("at") ? (
        <div className="flex min-w-32 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-at`} className="text-caption">
            {L.at}
          </Label>
          <Select
            value={marker.at}
            onValueChange={(value) => set("at", value, piece.anchor)}
          >
            <SelectTrigger id={`${id}-at`} className="h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DECORATION_ANCHORS.map((anchor) => (
                <SelectItem key={anchor} value={anchor}>
                  {L.anchors[anchor]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {fields.includes("size") ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-size`} className="text-caption">
            {L.size}
          </Label>
          <Input
            id={`${id}-size`}
            type="number"
            min={0.05}
            max={1}
            step={0.05}
            // Uncontrolled while typing ("0." is not a size yet), written when the field is
            // left; an invalid value is put back. A new size remounts it.
            key={marker.size}
            defaultValue={marker.size}
            onBlur={(event) => {
              const size = decorationSize(event.target.value);
              if (size === null) event.target.value = marker.size;
              else if (String(size) !== marker.size)
                set("size", String(size), String(piece.size));
            }}
            className="h-8 w-20"
          />
        </div>
      ) : null}
      {fields.includes("bleed") ? (
        <div className="flex h-8 items-center gap-2">
          <Checkbox
            id={`${id}-bleed`}
            checked={marker.bleed}
            onCheckedChange={(checked) =>
              set(
                "bleed",
                checked === true ? "true" : "false",
                piece.bleed ? "true" : "false",
              )
            }
          />
          <Label htmlFor={`${id}-bleed`} className="text-caption font-normal">
            {L.bleed}
          </Label>
        </div>
      ) : null}
    </div>
  );
}

export function DecorationView() {
  const { node, selected } = useNodeViewContext();
  const attrs = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  // DG-178: the chip shows the piece's current picture (a replaced one included), and a piece
  // an administrator retired as no piece. DG-569: through the document's own design artwork first.
  useDesignOverrides();
  const own = useContentArtwork();
  const pieces = contentDesignPieces(own);
  const piece = pieces.find((entry) => entry.name === attrs.ref);
  const marker = decorationMarker(attrs, pieces);
  return (
    <div
      data-slot="atlas-directive-leaf"
      data-directive="decoration"
      data-selected={selected || undefined}
      contentEditable={false}
      className={cn(
        "atlas-directive my-2 flex items-center gap-3 rounded-md border border-dashed border-border bg-surface px-3 py-2 text-body-sm",
        selected && "ring-2 ring-ring",
      )}
    >
      {piece && marker ? (
        <DesignPagePreview
          src={designPictureUrl(piece.slug, own)}
          at={marker.at}
          size={Number(marker.size)}
          bleed={marker.bleed}
          tone={piece.tone}
          className="w-16 shrink-0"
        />
      ) : (
        <Sparkles
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="font-medium">{L.kind}</span>
        {piece ? (
          <span className="truncate text-muted-foreground">{piece.label}</span>
        ) : (
          <span className="truncate">
            {unknownPieceText(attrs.ref, own).chip}
          </span>
        )}
      </div>
    </div>
  );
}
