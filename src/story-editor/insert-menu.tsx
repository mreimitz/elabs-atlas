/**
 * DG-365 (RS-32 D6): the Slides view's Insert menu and Duplicate. Insert puts text, a picture,
 * each element (primitive) the design offers with its starter text, a diagram or a box into the
 * selected region of the presented slide (the layout's main region when none is selected), as
 * story operations (`insertOperations`, `applyEditorOperations`): one choice, one change, one
 * undo step. A picture or a diagram asks for the thing first: the host's finder lists them
 * (`findAssets`), or the author types its reference. Duplicate copies the selected box, element
 * or diagram (`duplicateBlock`).
 */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
} from "@elabs-ai/components-ui";
import {
  Copy,
  Image,
  LayoutPanelTop,
  Network,
  Plus,
  Square,
  Type,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { layoutDisplayName } from "./layout-name";
import {
  applyEditorOperations,
  duplicateBlockOperation,
  insertOperations,
  insertablePrimitives,
  type InsertKind,
} from "./slide-actions";
import type { SlideSelection, SourceEdit } from "./types";

export const INSERT_MENU_LABELS = {
  insert: "Insert",
  text: "Text",
  picture: "Picture",
  diagram: "Diagram",
  box: "Box",
  elements: "Elements of this design",
  duplicate: "Duplicate",
  refPicture: "Picture",
  refDiagram: "Diagram",
  refPlaceholder: "Choose one or type its reference",
  place: "Insert",
  cancel: "Cancel",
  into: (region: string | null) =>
    region === null ? "Into the main area" : `Into "${region}"`,
} as const;

/** A picture or a diagram the host can offer by name. */
export interface FoundAsset {
  ref: string;
  name: string;
}

export type FindAssets = (kind: "picture" | "diagram") => Promise<FoundAsset[]>;

export interface InsertMenuProps {
  source: string;
  onSourceEdit: SourceEdit;
  slideId: string;
  manifest: TemplateManifest;
  /** The presented slide's layout id (its main region is the default target). */
  layout: string;
  selection: SlideSelection | null;
  findAssets?: FindAssets;
  /** A picture region clicked on the slide asks for its picture here. */
  pictureFor?: string | null;
  onPictureHandled?: () => void;
}

/** The region an insert goes into: the selected region, written null for the layout's main. */
export function insertTarget(
  manifest: TemplateManifest,
  layout: string,
  selection: SlideSelection | null,
  slideId: string,
): string | null {
  const main =
    (manifest as { layouts?: Record<string, { main?: string }> }).layouts?.[
      layout
    ]?.main ?? null;
  if (
    selection?.slideId !== slideId ||
    selection.kind !== "region" ||
    !selection.nodeId
  )
    return null;
  return selection.nodeId === main ? null : selection.nodeId;
}

export function InsertMenu({
  source,
  onSourceEdit,
  slideId,
  manifest,
  layout,
  selection,
  findAssets,
  pictureFor = null,
  onPictureHandled,
}: InsertMenuProps) {
  const id = useId();
  const [asking, setAsking] = useState<{
    kind: "picture" | "diagram";
    region: string | null;
  } | null>(null);
  const [ref, setRef] = useState("");
  const [found, setFound] = useState<FoundAsset[]>([]);
  const [refusal, setRefusal] = useState<string | null>(null);
  const primitives = useMemo(() => insertablePrimitives(manifest), [manifest]);
  const region = insertTarget(manifest, layout, selection, slideId);
  const duplicable =
    selection?.slideId === slideId &&
    (selection.kind === "box" ||
      selection.kind === "block" ||
      selection.kind === "embed") &&
    selection.nodeId
      ? selection.nodeId
      : null;
  useEffect(() => {
    if (pictureFor === null) return;
    setAsking({ kind: "picture", region: pictureFor });
    onPictureHandled?.();
  }, [pictureFor, onPictureHandled]);
  useEffect(() => {
    if (!asking || !findAssets) return;
    let live = true;
    void findAssets(asking.kind)
      .then((list) => live && setFound(list))
      .catch(() => live && setFound([]));
    return () => {
      live = false;
    };
  }, [asking, findAssets]);
  const run = (operations: Parameters<typeof applyEditorOperations>[1]) => {
    const result = applyEditorOperations(source, operations);
    if (!result.ok) {
      setRefusal(result.message);
      return false;
    }
    setRefusal(null);
    if (result.text !== source) onSourceEdit(result.text);
    return true;
  };
  const insert = (
    kind: InsertKind,
    extra: { primitive?: string; ref?: string; region?: string | null } = {},
  ) => {
    const operations = insertOperations(source, manifest, {
      kind,
      slideId,
      region: extra.region === undefined ? region : extra.region,
      primitive: extra.primitive,
      ref: extra.ref,
    });
    if ("refusal" in operations) {
      setRefusal(operations.refusal);
      return false;
    }
    return run(operations);
  };
  const place = (value: string) => {
    if (!asking) return;
    if (insert(asking.kind, { ref: value.trim(), region: asking.region })) {
      setAsking(null);
      setRef("");
    }
  };
  return (
    <div data-slot="story-insert" className="flex flex-wrap items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" data-slot="story-insert-menu">
            <Plus aria-hidden="true" />
            {INSERT_MENU_LABELS.insert}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-96 overflow-auto">
          <DropdownMenuLabel className="text-meta text-muted-foreground">
            {INSERT_MENU_LABELS.into(region)}
          </DropdownMenuLabel>
          <DropdownMenuItem
            data-insert-kind="text"
            onSelect={() => insert("text")}
          >
            <Type aria-hidden="true" />
            {INSERT_MENU_LABELS.text}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-insert-kind="picture"
            onSelect={() => setAsking({ kind: "picture", region })}
          >
            <Image aria-hidden="true" />
            {INSERT_MENU_LABELS.picture}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-insert-kind="diagram"
            onSelect={() => setAsking({ kind: "diagram", region })}
          >
            <Network aria-hidden="true" />
            {INSERT_MENU_LABELS.diagram}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-insert-kind="box"
            onSelect={() => insert("box")}
          >
            <Square aria-hidden="true" />
            {INSERT_MENU_LABELS.box}
          </DropdownMenuItem>
          {primitives.length ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-meta text-muted-foreground">
                {INSERT_MENU_LABELS.elements}
              </DropdownMenuLabel>
              {primitives.map((primitive) => (
                <DropdownMenuItem
                  key={primitive}
                  data-insert-kind="primitive"
                  data-primitive={primitive}
                  onSelect={() => insert("primitive", { primitive })}
                >
                  <LayoutPanelTop aria-hidden="true" />
                  {layoutDisplayName(primitive)}
                </DropdownMenuItem>
              ))}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {duplicable ? (
        <Button
          variant="outline"
          size="sm"
          data-slot="story-duplicate-block"
          onClick={() => run([duplicateBlockOperation(slideId, duplicable)])}
        >
          <Copy aria-hidden="true" />
          {INSERT_MENU_LABELS.duplicate}
        </Button>
      ) : null}
      {asking ? (
        <form
          data-slot="story-insert-ref"
          data-kind={asking.kind}
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            place(ref);
          }}
        >
          <label htmlFor={`${id}-ref`} className="text-meta">
            {asking.kind === "picture"
              ? INSERT_MENU_LABELS.refPicture
              : INSERT_MENU_LABELS.refDiagram}
          </label>
          <Input
            id={`${id}-ref`}
            autoFocus
            list={found.length ? `${id}-found` : undefined}
            value={ref}
            placeholder={INSERT_MENU_LABELS.refPlaceholder}
            onChange={(event) => setRef(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setAsking(null);
            }}
            className="h-8 w-56"
          />
          {found.length ? (
            <datalist id={`${id}-found`}>
              {found.map((asset) => (
                <option key={asset.ref} value={asset.ref}>
                  {asset.name}
                </option>
              ))}
            </datalist>
          ) : null}
          <Button type="submit" size="sm">
            {INSERT_MENU_LABELS.place}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setAsking(null)}
          >
            {INSERT_MENU_LABELS.cancel}
          </Button>
        </form>
      ) : null}
      {refusal ? (
        <p
          role="alert"
          data-slot="story-insert-refusal"
          className="text-meta text-destructive"
        >
          {refusal}
        </p>
      ) : null}
    </div>
  );
}
