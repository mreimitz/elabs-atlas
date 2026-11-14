/**
 * DG-93 — cross-reference checks of a marketecture file: one id space for regions, tiles,
 * captions, badges and arrows; arrow ends; authored icons; notes and story targets. Structural
 * checks (a key on the wrong region type or tile size, a misplaced entry, the arrow sugar) are
 * `normalize-marketecture.ts`'s. Pure and React-free.
 */
import { isArtReference } from "./art";
import { issue, type ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";
import { joinPath } from "./source-map";
import type {
  ArchDiagram,
  MarketectureSpec,
  MkChildSpec,
  MkRegionSpec,
} from "./types";

/** Every child of the document, depth-first in document order, with its parent region id. */
export function marketectureChildren(
  regions: readonly MkRegionSpec[],
): { child: MkChildSpec; parent: string | null }[] {
  const out: { child: MkChildSpec; parent: string | null }[] = [];
  const visit = (child: MkChildSpec, parent: string | null) => {
    out.push({ child, parent });
    if (child.item === "region")
      for (const inner of child.children) visit(inner, child.id);
  };
  for (const region of regions) visit(region, null);
  return out;
}

export function validateMarketecture(
  ast: ArchDiagram,
  mk: MarketectureSpec,
  iconNames: ReadonlySet<string>,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  const all = marketectureChildren(mk.regions);
  // One id space: stories, notes and arrows name any of them. A derived id never clashes (it is
  // de-duplicated against every authored one); two authored ids can.
  const byId = new Map<string, { child: MkChildSpec; parent: string | null }>();
  for (const entry of all) {
    if (byId.has(entry.child.id)) {
      out.push(
        issue(
          "duplicate-id",
          joinPath(entry.child.path, "id"),
          `The id "${entry.child.id}" is used twice; ids must be unique.`,
        ),
      );
      continue;
    }
    byId.set(entry.child.id, entry);
  }
  const arrowIds = new Set<string>();
  for (const arrow of mk.arrows) {
    if (!arrow.idWritten) continue;
    if (byId.has(arrow.id) || arrowIds.has(arrow.id))
      out.push(
        issue(
          "duplicate-id",
          joinPath(arrow.path, "id"),
          `The id "${arrow.id}" is used twice; ids must be unique.`,
        ),
      );
    arrowIds.add(arrow.id);
  }

  // Arrows connect regions and tiles, never one inside the other or an entry to itself.
  const ancestors = (id: string): Set<string> => {
    const seen = new Set<string>();
    let at = byId.get(id)?.parent ?? null;
    while (at !== null && !seen.has(at)) {
      seen.add(at);
      at = byId.get(at)?.parent ?? null;
    }
    return seen;
  };
  const connectable = [...byId.entries()]
    .filter(([, e]) => e.child.item === "region" || e.child.item === "tile")
    .map(([id]) => id);
  for (const arrow of mk.arrows) {
    let ok = true;
    for (const end of ["from", "to"] as const) {
      const id = arrow[end];
      const path = joinPath(arrow.path, end);
      const found = byId.get(id);
      if (!found) {
        ok = false;
        const near = nearestName(id, connectable);
        out.push({
          ...issue(
            "unknown-endpoint",
            path,
            `No region or tile has the id "${id}".${near ? ` Did you mean "${near}"?` : ""}`,
          ),
          ...(near ? { suggestion: near } : {}),
        });
      } else if (found.child.item !== "region" && found.child.item !== "tile") {
        ok = false;
        out.push(
          issue(
            "bad-arrow",
            path,
            `"${id}" is a ${found.child.item}; an arrow connects regions and tiles.`,
          ),
        );
      }
    }
    if (!ok) continue;
    if (arrow.from === arrow.to)
      out.push(
        issue(
          "bad-arrow",
          arrow.path,
          `This arrow starts and ends at "${arrow.from}"; connect two different regions or tiles.`,
        ),
      );
    else if (
      ancestors(arrow.from).has(arrow.to) ||
      ancestors(arrow.to).has(arrow.from)
    ) {
      const [outer, inner] = ancestors(arrow.from).has(arrow.to)
        ? [arrow.to, arrow.from]
        : [arrow.from, arrow.to];
      out.push(
        issue(
          "bad-arrow",
          arrow.path,
          `"${inner}" is inside "${outer}"; an arrow connects two entries side by side, not an entry and its own region.`,
        ),
      );
    }
  }

  // Authored icons (a catalog ref's icon is the catalog's own and is not checked here).
  const checkIcon = (icon: string | undefined, path: string, what: string) => {
    if (icon === undefined || iconNames.has(icon)) return;
    const suggestion = nearestName(icon, iconNames);
    out.push({
      ...issue(
        "unknown-icon",
        path,
        `No icon named "${icon}"; the ${what} is drawn without it.` +
          (suggestion ? ` Did you mean "${suggestion}"?` : ""),
      ),
      ...(suggestion ? { suggestion } : {}),
    });
  };
  for (const { child } of all) {
    // DG-172: a tile's `art` is `design/<slug>`, `catalog/illustration-primitives/<slug>` or
    // `ws/<id>`; anything else is not drawn.
    if (
      child.item === "tile" &&
      child.art !== undefined &&
      !isArtReference(child.art)
    )
      out.push(
        issue(
          "unknown-art",
          joinPath(child.path, "art"),
          `"${child.art}" is not a drawing reference; write design/<slug>, catalog/illustration-primitives/<slug> or ws/<id>. The tile is drawn with its icon.`,
        ),
      );
    if (child.item !== "region" && child.item !== "tile") continue;
    if (!child.unwritten?.includes("icon"))
      checkIcon(child.icon, joinPath(child.path, "icon"), child.item);
    if (child.item === "tile")
      child.members?.forEach((member, j) =>
        checkIcon(
          member.icon,
          `${joinPath(child.path, "members")}[${j}].icon`,
          "member",
        ),
      );
  }

  // Notes and stories name entries (a story step may also name an arrow).
  ast.notes.forEach((note) => {
    if (!byId.has(note.at))
      out.push(
        issue(
          "unknown-note-target",
          joinPath(note.path, "at"),
          `No region, tile, caption or badge has the id "${note.at}".`,
        ),
      );
  });
  const arrowAll = new Set(mk.arrows.map((a) => a.id));
  for (const step of ast.story?.steps ?? []) {
    step.targets.forEach((target, j) => {
      if (!byId.has(target) && !arrowAll.has(target))
        out.push(
          issue(
            "unknown-story-target",
            `${joinPath(step.path, "targets")}[${j}]`,
            `No region, tile, caption, badge or arrow has the id "${target}"; a marketecture story targets their ids.`,
          ),
        );
    });
    for (const callout of step.callouts)
      if (!byId.has(callout.at))
        out.push(
          issue(
            "unknown-story-target",
            joinPath(callout.path, "at"),
            `No region, tile, caption or badge has the id "${callout.at}".`,
          ),
        );
  }
  return out;
}
