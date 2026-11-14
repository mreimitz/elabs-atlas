import type { Node } from "../compat/flow";
import {
  isZoneNode,
  ZONE_HEADER_HEIGHT,
  ZONE_PADDING,
  ZONE_MIN_HEIGHT,
} from "../nodes/zone-data";
import type {
  DiagramDirection,
  RoutingHandle,
  ZoneComposition,
} from "./run-elk";
import { NOTE_GAP } from "./place-notes";
import { effectiveZoneDirection } from "./zone-direction";
import { zoneHeaderMinWidth } from "./zone-header-width";

const size = (node: Node) => ({
  width: isZoneNode(node)
    ? (node.width ?? node.measured?.width ?? 0)
    : (node.measured?.width ?? node.width ?? 0),
  height: isZoneNode(node)
    ? (node.height ?? node.measured?.height ?? 0)
    : (node.measured?.height ?? node.height ?? 0),
});

/**
 * Reserve annotation space before ELK ranks the main flow. Symmetric cross-axis
 * envelopes keep real port centers aligned; restore removes the unused mirror
 * space from deployment frames without moving any real child in world coordinates.
 * Expanded-zone anchors need virtual groups because ELK derives their dimensions
 * from their children. None of these layout-only objects enters the rendered graph.
 *
 * DG-118 C: a note whose anchor sits directly in a zone with `notes: margin` is that zone's
 * margin note. The compiler gave it the zone's parent, so it reserves nothing inside the
 * zone. Here the zone is wrapped in a layout-only, start-aligned sequence group whose first
 * stage is a spacer the size of its margin notes, so ELK keeps room for them before the
 * zone's leading border in the parent's flow (left of the zone when that flow is LR, above
 * it when TB). `restore` puts the notes where ELK laid the spacer (pass ELK's raw nodes).
 * `all` includes hidden nodes: a folded zone's anchors are hidden, its margin notes are not.
 */
export function noteEnvelopes(
  original: readonly Node[],
  anchors: Readonly<Record<string, string>>,
  direction: DiagramDirection,
  all: readonly Node[] = original,
) {
  const byId = new Map(original.map((n) => [n.id, n]));
  const allById = new Map(all.map((n) => [n.id, n]));
  const notes = new Map<string, Node[]>();
  /** Zone id → its margin notes, in written order. */
  const margin = new Map<string, Node[]>();
  for (const [noteId, anchorId] of Object.entries(anchors)) {
    const note = byId.get(noteId),
      anchor = byId.get(anchorId);
    const holder = allById.get(allById.get(anchorId)?.parentId ?? "");
    if (
      note &&
      holder &&
      byId.has(holder.id) &&
      isZoneNode(holder) &&
      holder.data.notes === "margin" &&
      note.parentId === holder.parentId
    ) {
      margin.set(holder.id, [...(margin.get(holder.id) ?? []), note]);
      continue;
    }
    if (!note || !anchor || note.parentId !== anchor.parentId) continue;
    notes.set(anchorId, [...(notes.get(anchorId) ?? []), note]);
  }
  const affectedZones = new Set<string>();
  for (const anchorId of notes.keys())
    for (
      let parent = byId.get(anchorId)?.parentId;
      parent;
      parent = byId.get(parent)?.parentId
    )
      affectedZones.add(parent);
  const noteIds = new Set(
    [...notes.values(), ...margin.values()].flat().map((n) => n.id),
  );
  const directions = new Map<string, DiagramDirection>();
  for (const id of [...notes.keys(), ...margin.keys()]) {
    directions.set(
      id,
      effectiveZoneDirection(byId, byId.get(id)?.parentId, direction),
    );
  }
  /** A margin column: the notes stacked along the leading border (down in LR, across in TB). */
  const marginBox = (zoneId: string) => {
    const attached = margin.get(zoneId) ?? [];
    const vertical = directions.get(zoneId) === "TB";
    const along =
      attached.reduce(
        (sum, n) => sum + size(n)[vertical ? "width" : "height"],
        0,
      ) +
      NOTE_GAP * (attached.length - 1);
    const across = Math.max(
      ...attached.map((n) => size(n)[vertical ? "height" : "width"]),
    );
    return vertical
      ? { width: along, height: across }
      : { width: across, height: along };
  };
  /** Zone id → the spacer that holds its margin notes' place in ELK's input. */
  const marginSpacer = new Map<string, string>();
  const main = original.filter((n) => !noteIds.has(n.id));
  const expandedIds = new Set(
    main
      .filter(
        (n) =>
          isZoneNode(n) &&
          !n.data.collapsed &&
          main.some((child) => child.parentId === n.id),
      )
      .map((n) => n.id),
  );
  const railOffset = new Map<string, number>();
  const virtual = new Set<string>();
  const composition = new Map<string, ZoneComposition>();
  const inflated = new Map<string, { original: Node; offset: number }>();
  const plan = (nodes: readonly Node[]) => {
    if (!notes.size && !margin.size) return [...nodes];
    const measured = new Map(nodes.map((n) => [n.id, n]));
    // Sibling leaf anchors share a rail, even when their measured sizes differ.
    // Expanded deployments use their own eventual boundary, not a stale measurement.
    for (const id of notes.keys()) {
      if (expandedIds.has(id)) continue;
      const anchor = measured.get(id)!;
      const dimension = directions.get(id) === "TB" ? "width" : "height";
      const extent = Math.max(
        ...main
          .filter(
            (n) =>
              byId.get(n.id)?.parentId === byId.get(id)?.parentId &&
              !expandedIds.has(n.id),
          )
          .map((n) => size(measured.get(n.id) ?? n)[dimension]),
      );
      railOffset.set(id, (extent - size(anchor)[dimension]) / 2);
    }
    const used = new Set(nodes.map((n) => n.id));
    const fresh = (base: string) => {
      let id = base;
      while (
        used.has(id) ||
        used.has(`${id}:before`) ||
        used.has(`${id}:after`)
      )
        id += ":";
      used.add(id);
      used.add(`${id}:before`);
      used.add(`${id}:after`);
      return id;
    };
    /** The node with its own (inside) notes' envelope, as today. */
    const envelop = (node: Node): Node[] => {
      const attached = notes.get(node.id);
      if (!attached) return [node];
      const vertical = directions.get(node.id) === "TB";
      const crossSize = Math.max(
        ...attached.map((n) => size(n)[vertical ? "width" : "height"]),
      );
      const alongSize =
        attached.reduce(
          (sum, n) => sum + size(n)[vertical ? "height" : "width"],
          0,
        ) +
        NOTE_GAP * (attached.length - 1);
      const offset = crossSize + NOTE_GAP + (railOffset.get(node.id) ?? 0);
      const expanded = expandedIds.has(node.id);
      if (!expanded) {
        // The envelope grows on the note side only (right in TB, below in LR): the node keeps
        // the envelope's leading edge, and its handles stay at the real box's side middles
        // (`layoutHandle`), so ELK still aligns the real centres of a chain.
        const box = size(node);
        const width = vertical
          ? box.width + offset
          : Math.max(box.width, alongSize);
        const height = vertical
          ? Math.max(box.height, alongSize)
          : box.height + offset;
        inflated.set(node.id, { original: node, offset: 0 });
        return [{ ...node, width, height, measured: { width, height } }];
      }
      const id = fresh(`__annotation:${node.id}`);
      virtual.add(id);
      // Composition lives in the map, not data: semantic support centering must not
      // move the anchor away from the leading edge of its annotation column.
      composition.set(id, { arrangement: "parallel", align: "start" });
      const spacer = (suffix: string): Node => ({
        id: `${id}:${suffix}`,
        parentId: id,
        type: "arch/note",
        position: { x: 0, y: 0 },
        data: {},
        width: vertical ? crossSize : alongSize,
        height: vertical ? alongSize : crossSize,
      });
      return [
        {
          id,
          parentId: node.parentId,
          type: "arch/zone",
          position: { x: 0, y: 0 },
          data: {
            title: "",
            kind: "generic",
            owner: "customer",
            direction: directions.get(node.id),
          },
        },
        { ...node, parentId: id },
        spacer("after"),
      ];
    };
    const planned: Node[] = [];
    for (const node of nodes) {
      const own = envelop(node);
      if (!margin.has(node.id)) {
        planned.push(...own);
        continue;
      }
      // DG-118 C: [margin spacer, the zone (or its annotation group)], a start-aligned
      // sequence in the parent's flow: the spacer is the stage before the leading border.
      const id = fresh(`__margin:${node.id}`);
      virtual.add(id);
      composition.set(id, { arrangement: "sequence", align: "start" });
      marginSpacer.set(node.id, `${id}:before`);
      planned.push(
        {
          id,
          parentId: node.parentId,
          type: "arch/zone",
          position: { x: 0, y: 0 },
          data: {
            title: "",
            kind: "generic",
            owner: "customer",
            direction: directions.get(node.id),
          },
        },
        {
          id: `${id}:before`,
          parentId: id,
          type: "arch/note",
          position: { x: 0, y: 0 },
          data: {},
          ...marginBox(node.id),
        },
        ...own.map((n) =>
          n.parentId === node.parentId ? { ...n, parentId: id } : n,
        ),
      );
    }
    return planned;
  };

  /**
   * `laid`: the authored nodes after ELK with layout-only groups dissolved. `raw`: ELK's own
   * nodes (layout-only groups and spacers still in), where margin notes find their spacer.
   */
  const restore = (laid: Node[], raw: readonly Node[] = []): Node[] => {
    if (!notes.size && !margin.size) return laid;
    const laidById = new Map(laid.map((n) => [n.id, n]));
    const rawById = new Map(raw.map((n) => [n.id, n]));
    const current = new Map(
      laid.map((n) => {
        const envelope = inflated.get(n.id);
        if (!envelope)
          return [n.id, { ...n, position: { ...n.position } }] as const;
        const vertical = directions.get(n.id) === "TB";
        return [
          n.id,
          {
            ...n,
            width: envelope.original.width,
            height: envelope.original.height,
            measured: envelope.original.measured,
            position: {
              x: n.position.x + (vertical ? envelope.offset : 0),
              y: n.position.y + (vertical ? 0 : envelope.offset),
            },
          },
        ] as const;
      }),
    );
    const place = (anchor: Node) => {
      let along = 0;
      for (const note of notes.get(anchor.id) ?? []) {
        const vertical = directions.get(anchor.id) === "TB",
          box = size(anchor),
          gap = NOTE_GAP + (railOffset.get(anchor.id) ?? 0);
        current.set(note.id, {
          ...note,
          position: {
            x: anchor.position.x + (vertical ? box.width + gap : along),
            y: anchor.position.y + (vertical ? along : box.height + gap),
          },
        });
        along += size(note)[vertical ? "height" : "width"] + NOTE_GAP;
      }
    };
    /**
     * DG-118 C: margin notes where ELK laid their spacer, relative to the zone's ELK box (so
     * they follow the zone when `visit` refits it); without a spacer (the dagre fallback),
     * `NOTE_GAP` before the leading border. Stacked along the border, flush to the zone side.
     */
    const placeMargin = (zone: Node, moved: { x: number; y: number }) => {
      const attached = margin.get(zone.id);
      if (!attached) return;
      const vertical = directions.get(zone.id) === "TB";
      const box = marginBox(zone.id);
      const at = laidById.get(zone.id)?.position ?? zone.position;
      let origin = vertical
        ? { x: at.x, y: at.y - NOTE_GAP - box.height }
        : { x: at.x - NOTE_GAP - box.width, y: at.y };
      const spacer = rawById.get(marginSpacer.get(zone.id) ?? "");
      const group = rawById.get(spacer?.parentId ?? "");
      let inner = rawById.get(zone.id);
      if (spacer && group && inner) {
        // The zone's position in the margin group (it may sit in its annotation group).
        let x = inner.position.x,
          y = inner.position.y;
        while (inner && inner.parentId !== group.id) {
          inner = rawById.get(inner.parentId ?? "");
          if (inner) {
            x += inner.position.x;
            y += inner.position.y;
          }
        }
        if (inner)
          origin = {
            x: at.x + spacer.position.x - x,
            y: at.y + spacer.position.y - y,
          };
      }
      let along = 0;
      for (const note of attached) {
        const own = size(note);
        current.set(note.id, {
          ...note,
          position: {
            x: origin.x + moved.x + (vertical ? along : box.width - own.width),
            y:
              origin.y + moved.y + (vertical ? box.height - own.height : along),
          },
        });
        along += own[vertical ? "width" : "height"] + NOTE_GAP;
      }
    };
    const children = new Map<string | undefined, string[]>();
    for (const node of original)
      if (!noteIds.has(node.id))
        children.set(node.parentId, [
          ...(children.get(node.parentId) ?? []),
          node.id,
        ]);
    // Compact unused mirrored space bottom-up. Children keep their absolute positions;
    // no main-flow alignment is changed, and no empty annotation column is drawn.
    const visit = (id: string) => {
      const childIds = children.get(id) ?? [];
      childIds.forEach(visit);
      let node = current.get(id)!;
      const before = node.position;
      if (
        isZoneNode(node) &&
        affectedZones.has(node.id) &&
        !node.data.collapsed &&
        node.data.sizing !== "manual" &&
        childIds.length
      ) {
        const kids = childIds.flatMap((child) => [
          current.get(child)!,
          ...[...(notes.get(child) ?? []), ...(margin.get(child) ?? [])].map(
            (n) => current.get(n.id)!,
          ),
        ]);
        const left = Math.min(...kids.map((n) => n.position.x));
        const top = Math.min(...kids.map((n) => n.position.y));
        const right = Math.max(
          ...kids.map((n) => n.position.x + size(n).width),
        );
        const bottom = Math.max(
          ...kids.map((n) => n.position.y + size(n).height),
        );
        const dx = left - ZONE_PADDING,
          dy = top - ZONE_HEADER_HEIGHT - ZONE_PADDING;
        node = {
          ...node,
          position: { x: node.position.x + dx, y: node.position.y + dy },
          width: Math.max(
            zoneHeaderMinWidth({
              data: node.data,
              collapsed: false,
            }),
            right - left + ZONE_PADDING * 2,
          ),
          height: Math.max(
            ZONE_MIN_HEIGHT,
            bottom - top + ZONE_HEADER_HEIGHT + ZONE_PADDING * 2,
          ),
        };
        current.set(id, node);
        for (const kid of kids)
          current.set(kid.id, {
            ...kid,
            position: { x: kid.position.x - dx, y: kid.position.y - dy },
          });
      }
      place(node);
      placeMargin(node, {
        x: node.position.x - before.x,
        y: node.position.y - before.y,
      });
    };
    (children.get(undefined) ?? []).forEach(visit);
    return original.map((n) => current.get(n.id) ?? n);
  };
  // Named/measured handles are leaf-local: move them with the real box inside its
  // envelope for ELK, then use the untouched original offsets during final routing.
  const layoutHandle = (
    id: string,
    handle: RoutingHandle | undefined,
  ): RoutingHandle | undefined => {
    const envelope = inflated.get(id);
    if (!envelope || handle === undefined) return handle;
    const vertical = directions.get(id) === "TB";
    if (typeof handle === "string") {
      // A plain side: the middle of that side of the REAL box, not of the envelope (which
      // only grows on the note side).
      const { width, height } = size(envelope.original);
      const point =
        handle === "left"
          ? { x: 0, y: height / 2 }
          : handle === "right"
            ? { x: width, y: height / 2 }
            : handle === "top"
              ? { x: width / 2, y: 0 }
              : { x: width / 2, y: height };
      return { id: handle, side: handle, ...point };
    }
    return {
      ...handle,
      x: handle.x + (vertical ? envelope.offset : 0),
      y: handle.y + (vertical ? 0 : envelope.offset),
    };
  };
  return {
    main,
    plan,
    restore,
    layoutHandle,
    virtual,
    composition,
    /** DG-118 C: zone id → the ids of its margin notes (`notes: margin`), for the plan trace. */
    margin: new Map(
      [...margin].map(([id, list]) => [id, list.map((n) => n.id)]),
    ),
    /** The flow beside which each anchor's (or margin zone's) notes sit. */
    directions,
    active: notes.size > 0 || margin.size > 0,
  };
}
