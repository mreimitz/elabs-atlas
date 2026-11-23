/** Cross-reference checks on the normalized AST. Pure: no DOM, no fetch, no JSON imports. React-free. */
import { resolveVisual } from "../../visual/resolve-visual";
import { resolveStory } from "../../story/resolve-story";
import type { ComponentTable } from "../compose/resolver";
import { MAX_COMPONENT_DEPTH } from "../compose/resolver";
import {
  endHead,
  frameHolders,
  marketectureItems,
  protocolHolders,
  refFileOf,
  refForm,
  subprocessFileOf,
} from "./ids";
import { docsSectionLink, isWorkspaceDocs } from "./docs-link";
import { LINK_TARGET_MESSAGE, linkTarget } from "./element-links";
import { isArtReference } from "./art";
import { issue, type ArchIssue } from "./issues";
import { nearestName } from "./nearest-name";
import { indexPath, joinPath } from "./source-map";
import type { ArchDiagram, NodeStage } from "./types";
import { validateSequence } from "./validate-sequence";
import { validateMarketecture } from "./validate-marketecture";
import { validateProcess } from "./validate-process";
import { validateTree } from "./validate-tree";
import { validateErd } from "./validate-erd";
import { validateIllustration } from "./validate-illustration"; // DG-174

/** `iconNames`: every icon the app can draw ("aws/lambda", "lucide/user"); the caller builds it (no JSON import here). */
export function validateArch(
  ast: ArchDiagram,
  iconNames: ReadonlySet<string>,
  components?: ComponentTable,
): ArchIssue[] {
  return [
    ...validateKind(ast, iconNames, components),
    ...frameIssues(ast, components), // DG-116
    // DG-114: a connection's `ws/` protocolRef is checked at its own key, navigation only.
    ...diagramRefIssues(
      protocolHolders(ast).map((h) => ({ path: h.path, ref: h.protocolRef })),
      components,
      "protocolRef",
    ),
  ];
}

function validateKind(
  ast: ArchDiagram,
  iconNames: ReadonlySet<string>,
  components?: ComponentTable,
): ArchIssue[] {
  // DG-93: a marketecture file has no zones, nodes or flows; its notes and story name regions,
  // tiles, captions, badges and arrows, so its own checks replace every architecture one.
  if (ast.marketecture)
    return [
      ...validateMarketecture(ast, ast.marketecture, iconNames),
      // DG-93 D4b: a region's or tile's `ws/` ref is a drill-in, checked like a node's.
      ...diagramRefIssues(
        marketectureItems(ast.marketecture.regions),
        components,
      ),
    ];
  // DG-94: a process file has no zones, nodes or flows; its notes and story name lanes, phases,
  // steps and next edges, so its own checks replace every architecture one. DG-94 P4d: a
  // subprocess's `ws/` ref is checked like a node's, plus its expansion's own diagnostics.
  if (ast.process)
    return [
      ...validateProcess(ast, ast.process, iconNames),
      ...subprocessRefIssues(ast.process, components),
      // DG-115: a lane's `ws/` ref is a drill-in, checked like a participant's.
      ...diagramRefIssues(ast.process.lanes, components),
    ];
  // DG-96: a tree file has no zones, architecture nodes or flows; its notes and story name tree
  // nodes and cross links, so its own checks replace every architecture one. DG-96 T3: a drawn
  // node's `ws/` ref is a drill-in, checked like a participant's (navigation only).
  if (ast.tree)
    return [
      ...validateTree(ast, ast.tree, iconNames),
      ...diagramRefIssues(
        ast.tree.nodes.filter((node) => node.hidden === undefined),
        components,
      ),
    ];
  // DG-95: an erd file has no zones, architecture nodes, flows or icons; its notes and story name
  // entities, schemas and relations, so its own checks replace every architecture one.
  // DG-115: a table's or view's `ws/` ref is a drill-in, checked like a participant's.
  if (ast.erd)
    return [
      ...validateErd(ast, ast.erd),
      ...diagramRefIssues(ast.erd.entities, components),
    ];
  // DG-174: an illustration file has no zones, nodes or flows; its notes and story name its
  // elements, arrows and parts, so its own checks replace every architecture one.
  if (ast.illustration)
    return validateIllustration(ast, ast.illustration, iconNames);
  const out: ArchIssue[] = [];
  const zones = new Map<string, (typeof ast.zones)[number]>();
  const nodes = new Map<string, (typeof ast.nodes)[number]>();

  // duplicate-id — zones and nodes share one id space.
  for (const e of [...ast.zones, ...ast.nodes]) {
    if (zones.has(e.id) || nodes.has(e.id)) {
      out.push(
        issue(
          "duplicate-id",
          joinPath(e.path, "id"),
          `The id "${e.id}" is used twice; ids must be unique.`,
        ),
      );
      continue;
    }
    if ("kind" in e) zones.set(e.id, e);
    else nodes.set(e.id, e);
  }

  // Support constraints remain inside the authored deployment boundary.
  const entities = new Map([...ast.zones, ...ast.nodes].map((e) => [e.id, e]));
  for (const e of entities.values()) {
    if (!e.supports?.length) continue;
    const error = (message: string) =>
      out.push(issue("invalid-layout", joinPath(e.path, "supports"), message));
    if (e.layoutRole && e.layoutRole !== "support")
      error('"supports" requires layoutRole: support or an omitted role.');
    if (e.parent && zones.get(e.parent)?.arrangement)
      error(
        '"supports" conflicts with the parent’s explicit arrangement; choose one composition.',
      );
    for (const id of e.supports) {
      const target = entities.get(id);
      if (!target) error(`No support target has the id "${id}".`);
      else if (id === e.id || target.parent !== e.parent)
        error(
          `Support target "${id}" must be a different sibling in the same deployment boundary.`,
        );
      else if (target.supports?.length || target.layoutRole === "support")
        error(
          `Support target "${id}" is itself support infrastructure; chained support placement is not supported.`,
        );
    }
  }

  out.push(...stageIssues(ast, zones));
  out.push(...crosscutIssues(ast, zones)); // DG-232
  out.push(...flowDirectionIssues(ast)); // DG-122
  out.push(...docsLinkIssues(ast)); // DG-147
  out.push(...linkTargetIssues(ast)); // DG-286
  out.push(...actsIssues(ast, zones, nodes)); // DG-122 C
  out.push(...overviewIssues(ast, zones, nodes)); // DG-234

  // parent references.
  for (const e of [...ast.zones, ...ast.nodes]) {
    if (e.parent === undefined) continue;
    const at = joinPath(e.path, "parent");
    if (nodes.has(e.parent)) {
      out.push(
        issue(
          "parent-not-zone",
          at,
          `"${e.parent}" is a node; parent must name a zone.`,
        ),
      );
    } else if (!zones.has(e.parent)) {
      out.push(
        issue("unknown-parent", at, `No zone has the id "${e.parent}".`),
      );
    }
  }

  // parent-cycle — only reachable through parent: (nesting cannot loop).
  for (const z of ast.zones) {
    const seen = new Set<string>([z.id]);
    let cur = z.parent;
    while (cur !== undefined) {
      if (seen.has(cur)) {
        if (cur === z.id) {
          out.push(
            issue(
              "parent-cycle",
              joinPath(z.path, "parent"),
              `Zone "${z.id}" ends up inside itself through its "parent:" key.`,
            ),
          );
        }
        break;
      }
      seen.add(cur);
      cur = zones.get(cur)?.parent;
    }
  }

  for (const n of ast.nodes) {
    if (n.type === "external" && n.parent !== undefined) {
      out.push(
        issue(
          "external-in-zone",
          n.path,
          `"${n.id}" is external but sits inside zone "${n.parent}"; external nodes usually live outside every zone.`,
        ),
      );
    }
  }

  // missing-owner — only a top-level zone (no parent, by nesting or parent:); nested
  // zones inherit the enclosing zone's owner (resolved by DG-10).
  for (const z of ast.zones) {
    if (z.parent === undefined && z.owner === undefined) {
      out.push(
        issue(
          "missing-owner",
          joinPath(z.path, "id"),
          `Zone "${z.id}" has no owner; it is drawn as customer.`,
        ),
      );
    }
  }

  if (ast.layout !== "manual") {
    for (const e of [...ast.zones, ...ast.nodes]) {
      if (e.position) {
        out.push(
          issue(
            "position-without-manual",
            joinPath(e.path, "position"),
            `"position:" is only read under "layout: manual"; remove it or set "layout: manual".`,
          ),
        );
      }
    }
    // A zone's `size:` follows the same rule (same code: one "manual-only key" condition).
    for (const z of ast.zones) {
      if (z.size) {
        out.push(
          issue(
            "position-without-manual",
            joinPath(z.path, "size"),
            `"size:" is only read under "layout: manual"; remove it or set "layout: manual".`,
          ),
        );
      }
    }
  }

  // DG-26 — nodes whose ref is a diagram: the only heads a dotted flow end may have (V4).
  const diagramRefOf = new Map(
    ast.nodes.flatMap((n) =>
      n.ref !== undefined && refForm(n.ref) === "diagram"
        ? [[n.id, n.ref] as const]
        : [],
    ),
  );
  // A node whose ref does not parse as a catalog reference either draws collapsed (a diagram
  // ref) or is already flagged by `bad-ref`; either way a dotted flow end or `expand:` through
  // it should not also cascade a second, redundant issue.
  const dottableOf = new Set(
    ast.nodes.flatMap((n) =>
      n.ref !== undefined && refForm(n.ref) !== "catalog" ? [n.id] : [],
    ),
  );

  out.push(...diagramRefIssues(ast.nodes, components));

  const steps = new Map<number, string>();
  const flowCount = new Map<string, number>(); // DG-286: repeats of one from, to and direction
  const pairCount = new Map<string, number>(); // DG-286: the "#n" a flow's id gets
  for (const f of ast.flows) {
    for (const end of ["from", "to"] as const) {
      const id = f[end];
      const head = endHead(id); // DG-26
      if (head !== id) {
        if (!dottableOf.has(head)) {
          out.push(
            issue(
              "unknown-endpoint",
              joinPath(f.path, end),
              zones.has(head) || nodes.has(head)
                ? `"${head}" does not reference a diagram, so "${id}" cannot point inside it.`
                : `No node or zone has the id "${head}".`,
            ),
          );
        }
        let ref = diagramRefOf.get(head);
        const parts = id.slice(head.length + 1).split(".");
        for (const [index, inner] of parts.entries()) {
          const file = ref && refFileOf(ref);
          const entry = file ? components?.get(file) : undefined;
          if (!entry || entry.status !== "ok") break;
          // DG-116: another kind's diagram is drawn whole (in a frame or as a drill-in card);
          // nothing inside it is a connection end.
          if (entry.kind !== undefined && entry.kind !== "architecture") {
            const holder = index === 0 ? head : parts[index - 1];
            out.push(
              issue(
                "unknown-endpoint",
                joinPath(f.path, end),
                `"${holder}" shows a ${entry.kind} diagram, which a connection cannot point inside; connect to "${holder}" instead.`,
              ),
            );
            break;
          }
          const target = [...entry.ast.nodes, ...entry.ast.zones].find(
            (n) => n.id === inner,
          );
          if (!target) {
            out.push(
              issue(
                "unknown-endpoint",
                joinPath(f.path, end),
                `${ref} has no id "${inner}".`,
              ),
            );
            break;
          }
          ref = "ref" in target ? target.ref : undefined;
          if (!(ref && refFileOf(ref)) && index < parts.length - 1) {
            out.push(
              issue(
                "unknown-endpoint",
                joinPath(f.path, end),
                `"${inner}" does not reference a diagram, so "${id}" cannot point inside it.`,
              ),
            );
            break;
          }
        }
        continue;
      }
      if (!zones.has(id) && !nodes.has(id)) {
        out.push(
          issue(
            "unknown-endpoint",
            joinPath(f.path, end),
            `No node or zone has the id "${id}".`,
          ),
        );
      }
    }
    // DG-26 — both ends inside one referenced diagram: a loop on the collapsed node; it belongs there.
    const fromHead = endHead(f.from);
    const inside = diagramRefOf.get(fromHead);
    if (
      inside !== undefined &&
      fromHead === endHead(f.to) &&
      (f.from !== fromHead || f.to !== fromHead)
    ) {
      out.push(
        issue(
          "inner-flow",
          f.path,
          `Both ends are inside "${fromHead}"; draw this flow in ${inside} instead.`,
        ),
      );
    }
    // end DG-26
    // DG-286 (owner, 2026-11-01): a loop and a repeated flow are allowed, but said aloud. A
    // flow's id is its two ends (`compile-arch.ts`), so a repeat is drawn as "a->b#2". A reply
    // (`a -> b` beside `a <- b`) is not a repeat: only the same ends in the same direction are.
    if (f.from === f.to && endHead(f.from) === f.from) {
      out.push(
        issue(
          "self-flow",
          f.path,
          `This flow connects "${f.from}" to itself, so its arrow loops back to the same element; check that it should not end somewhere else.`,
        ),
      );
    }
    const pair = `${f.from}->${f.to}`;
    const nth = (pairCount.get(pair) ?? 0) + 1;
    pairCount.set(pair, nth);
    const direction = f.direction ?? "forward";
    const same = JSON.stringify([f.from, f.to, direction]);
    const repeat = (flowCount.get(same) ?? 0) + 1;
    flowCount.set(same, repeat);
    if (repeat > 1) {
      const arrow =
        direction === "back" ? "<-" : direction === "both" ? "<->" : "->";
      out.push(
        issue(
          "duplicate-flow",
          f.path,
          `"${f.from} ${arrow} ${f.to}" is already drawn; this one is drawn as another arrow with the id "${pair}#${nth}", and a story step that names "${f.from} -> ${f.to}" would match more than one.`,
        ),
      );
    }
    if (f.step !== undefined) {
      const first = steps.get(f.step);
      if (first !== undefined) {
        out.push(
          issue(
            "duplicate-step",
            joinPath(f.path, "step"),
            `"step: ${f.step}" is also used by "${first}"; steps number a walkthrough and should be unique.`,
          ),
        );
      } else {
        steps.set(f.step, `${f.from} -> ${f.to}`);
      }
    }
  }

  const classOwners = [...ast.zones, ...ast.nodes, ...ast.flows];
  for (const e of classOwners) {
    (e.class ?? []).forEach((name, i) => {
      if (!Object.hasOwn(ast.styles, name)) {
        out.push(
          issue(
            "unknown-class",
            `${joinPath(e.path, "class")}[${i}]`,
            `No style named "${name}" under "styles:".`,
          ),
        );
      }
    });
  }

  for (const e of [...ast.zones, ...ast.nodes]) {
    if (e.icon !== undefined && !iconNames.has(e.icon)) {
      // DG-24: the nearest known name, in the message and as `suggestion` (a quick fix).
      const suggestion = nearestName(e.icon, iconNames);
      out.push({
        ...issue(
          "unknown-icon",
          joinPath(e.path, "icon"),
          `No icon named "${e.icon}"; the node falls back to its type icon.` +
            (suggestion ? ` Did you mean "${suggestion}"?` : ""),
        ),
        ...(suggestion ? { suggestion } : {}),
      });
    }
  }

  // DG-172: a node's `art` is `design/<slug>`, `catalog/illustration-primitives/<slug>` or
  // `ws/<id>`; anything else is not drawn.
  for (const e of ast.nodes) {
    if (e.art !== undefined && !isArtReference(e.art))
      out.push(
        issue(
          "unknown-art",
          joinPath(e.path, "art"),
          `"${e.art}" is not a drawing reference; write design/<slug>, catalog/illustration-primitives/<slug> or ws/<id>. The node falls back to its icon.`,
        ),
      );
  }

  // DG-26 — `expand` means something only on a diagram reference. A node whose ref is already
  // `bad-ref` is skipped too (dottableOf), so this warning does not cascade a second issue.
  for (const n of ast.nodes) {
    if (n.expand === undefined || dottableOf.has(n.id)) continue;
    out.push(
      issue(
        "expand-not-diagram",
        joinPath(n.path, "expand"),
        '"expand" applies only to a node whose ref names a diagram (ws/…); here it does nothing.',
      ),
    );
  }
  for (const node of ast.nodes) {
    if (
      ast.layout === "manual" &&
      node.expand === true &&
      node.ref &&
      refFileOf(node.ref)
    ) {
      out.push(
        issue(
          "expand-ignored",
          joinPath(node.path, "expand"),
          'This diagram is drawn collapsed because the diagram around it is arranged by hand ("layout: manual").',
        ),
      );
    }
  }

  // end DG-26

  const providers = new Set([...iconNames].map((name) => name.split("/")[0]));
  for (const z of ast.zones) {
    if (z.provider !== undefined && !providers.has(z.provider)) {
      out.push(
        issue(
          "unknown-provider",
          joinPath(z.path, "provider"),
          `No icon pack named "${z.provider}"; the zone shows no provider logo.`,
        ),
      );
    }
  }

  ast.notes.forEach((n) => {
    if (!zones.has(n.at) && !nodes.has(n.at)) {
      const head = endHead(n.at); // DG-26
      out.push(
        issue(
          "unknown-note-target",
          joinPath(n.path, "at"),
          head !== n.at && diagramRefOf.has(head)
            ? `A note attaches to an id in this file; "${n.at}" is inside a referenced diagram.`
            : `No node or zone has the id "${n.at}".`,
        ),
      );
    }
  });

  // DG-92: a sequence file has no zones, nodes or flows; its story names participants and
  // messages, so its own checks replace the architecture story resolver.
  if (ast.sequence) {
    out.push(...validateSequence(ast, ast.sequence, iconNames));
    // DG-93 D4b: a participant's `ws/` ref is a drill-in, checked like a node's.
    out.push(...diagramRefIssues(ast.sequence.participants, components));
    return out;
  }
  out.push(...resolveStory(ast, components).issues);
  if (ast.visual) out.push(...resolveVisual(ast, { components }).issues);
  return out;
}

/**
 * DG-94 P4d: a subprocess's `ws/` ref reports `ref-missing`, `ref-invalid`, `ref-cycle` and
 * `ref-depth` as a node's does (a drill-in takes no part in cycles or depth, so only an
 * expansion can be `ref-cycle` or `ref-depth`); DG-116: `expand: true` naming another kind draws
 * it in a frame (it was `expand-kind`). An expansion past the depth or element budget is
 * `expand-limit`, which the compile reports from its one expansion (`compileProcess`).
 */
/**
 * DG-122 C: each written act entry must name a top-level zone that no earlier entry named. An
 * entry that does not is reported on itself (`acts[i][j]`) and skipped by `resolveActs`; the
 * list's shape is the schema's (`wrong-type`, `out-of-range`).
 */
function actsIssues(
  ast: ArchDiagram,
  zones: ReadonlyMap<string, ArchDiagram["zones"][number]>,
  nodes: ReadonlyMap<string, ArchDiagram["nodes"][number]>,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  const placed = new Map<string, number>();
  (ast.acts ?? []).forEach((act, i) =>
    act.forEach((id, j) => {
      const path = `acts[${i}][${j}]`;
      const error = (message: string) =>
        out.push(issue("invalid-layout", path, message));
      const zone = zones.get(id);
      if (!zone)
        return error(
          nodes.has(id)
            ? `"${id}" is a node; an act groups top-level zones.`
            : `No top-level zone has the id "${id}".`,
        );
      if (zone.parent !== undefined)
        return error(
          `"${id}" sits inside "${zone.parent}"; an act groups top-level zones only.`,
        );
      const earlier = placed.get(id);
      if (earlier !== undefined)
        return error(
          earlier === i
            ? `"${id}" is listed twice in this act.`
            : `"${id}" is already in act ${earlier + 1}; a zone belongs to one act.`,
        );
      placed.set(id, i);
    }),
  );
  return out;
}

/**
 * DG-147: a `docs` value under `ws/` links to one section of a hosted document. Any other `ws/`
 * value is a warning, never an error, so diagrams saved before this rule still save and load.
 * https, empty and relative values are not looked at.
 */
function docsLinkIssues(ast: ArchDiagram): ArchIssue[] {
  return [...ast.zones, ...ast.nodes]
    .filter((e) => isWorkspaceDocs(e.docs) && !docsSectionLink(e.docs))
    .map((e) =>
      issue(
        "docs-section-link",
        joinPath(e.path, "docs"),
        "A docs value under ws/ links to a document section: ws/<document id>#section:<heading id> or ws/<document id>#part:<part path>/section:<heading id>. This value opens nothing.",
      ),
    );
}

/** DG-286: a `links` item whose target opens nothing; reported on the item (element-links.ts). */
function linkTargetIssues(ast: ArchDiagram): ArchIssue[] {
  return [...ast.zones, ...ast.nodes].flatMap((e) =>
    (e.links ?? []).flatMap((link, i) =>
      linkTarget(link.to)
        ? []
        : [
            issue(
              "link-target",
              indexPath(joinPath(e.path, "links"), i),
              LINK_TARGET_MESSAGE,
            ),
          ],
    ),
  );
}

/**
 * DG-122: a zone that writes both `flow` and the legacy `direction` follows `flow`; the
 * `direction` key is reported (on the key) so the author removes it.
 */
function flowDirectionIssues(ast: ArchDiagram): ArchIssue[] {
  return ast.zones
    .filter((z) => z.flow !== undefined && z.direction !== undefined)
    .map((z) =>
      issue(
        "direction-with-flow",
        joinPath(z.path, "direction"),
        `"${z.id}" writes both "flow: ${z.flow}" and "direction: ${z.direction}"; flow wins, so remove "direction".`,
      ),
    );
}

/**
 * DG-232: crosscut bars. `layoutRole: crosscut` is for a zone, never a node, inside a parent
 * zone; the zone takes no `supports`, holds its children one level deep and is served by no
 * support; `crosscut: before | after` needs the role, and a parent has one bar per side.
 * Shape errors are the schema's.
 */
function crosscutIssues(
  ast: ArchDiagram,
  zones: ReadonlyMap<string, ArchDiagram["zones"][number]>,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  const error = (path: string, message: string) =>
    out.push(issue("invalid-layout", path, message));
  for (const node of ast.nodes)
    if (node.layoutRole === "crosscut")
      error(
        joinPath(node.path, "layoutRole"),
        `"layoutRole: crosscut" is for zones: put "${node.id}" in a zone of its own and give the zone the role.`,
      );
  for (const zone of ast.zones) {
    if (zone.layoutRole !== "crosscut") {
      if (zone.crosscut !== undefined)
        error(
          joinPath(zone.path, "crosscut"),
          `"crosscut" places a crosscut bar; it needs "layoutRole: crosscut" on "${zone.id}".`,
        );
      continue;
    }
    if (zone.parent === undefined || !zones.has(zone.parent))
      error(
        joinPath(zone.path, "layoutRole"),
        `A crosscut spans its parent zone's content; put "${zone.id}" inside the zone it serves.`,
      );
    if (zone.supports !== undefined)
      error(
        joinPath(zone.path, "supports"),
        `A crosscut takes no "supports": its bar already serves everything in its parent zone.`,
      );
    for (const child of ast.zones)
      if (
        child.parent === zone.id &&
        ast.zones.some((z) => z.parent === child.id) // a zone two levels down
      )
        error(
          joinPath(child.path, "children"),
          `A crosscut bar holds its children one level deep; "${child.id}" in "${zone.id}" has zones of its own.`,
        );
  }
  // One bar per side of a parent: a second bar on the same side would stand between the
  // first and the content, and the first's lifted route would cross it.
  const sides = new Map<string, string>();
  for (const zone of ast.zones) {
    if (zone.layoutRole !== "crosscut" || zone.parent === undefined) continue;
    const side = zone.crosscut ?? "after";
    const key = `${zone.parent}\u0000${side}`;
    const first = sides.get(key);
    if (first === undefined) sides.set(key, zone.id);
    else
      error(
        joinPath(
          zone.path,
          zone.crosscut === undefined ? "layoutRole" : "crosscut",
        ),
        `"${first}" is already the crosscut ${side} the content of "${zone.parent}"; one bar per side: put "${zone.id}" on the other side ("crosscut: ${side === "after" ? "before" : "after"}") or move its children into "${first}".`,
      );
  }
  for (const e of [...ast.zones, ...ast.nodes])
    e.supports?.forEach((id, index) => {
      if (zones.get(id)?.layoutRole === "crosscut")
        error(
          joinPath(e.path, `supports[${index}]`),
          `"${id}" is a crosscut; a support cannot serve it.`,
        );
    });
  return out;
}

/**
 * DG-120 C: compare groups. `stages` names the shared columns of a `peers: compare` zone; a
 * node's `stage` pins it to one of them, so the node must sit in a child zone of such a zone
 * (the compared sibling), and its value must be a name that zone's `stages` lists or a number
 * within its count. Shape errors (a zero, an empty list) are the schema's.
 */
function stageIssues(
  ast: ArchDiagram,
  zones: ReadonlyMap<string, ArchDiagram["zones"][number]>,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  for (const z of ast.zones) {
    if (z.stages === undefined) continue;
    const at = joinPath(z.path, "stages");
    if (z.peers !== "compare")
      out.push(
        issue(
          "invalid-layout",
          at,
          `"stages" names the shared columns of a compare group; it needs "peers: compare" on "${z.id}".`,
        ),
      );
    if (typeof z.stages === "number") continue;
    const seen = new Set<string>();
    for (const name of z.stages) {
      if (seen.has(name))
        out.push(
          issue(
            "invalid-layout",
            at,
            `The stage "${name}" is listed twice in "${z.id}"; stage names must be unique.`,
          ),
        );
      seen.add(name);
    }
  }
  out.push(...rootStageIssues(ast)); // DG-233
  for (const n of ast.nodes) {
    if (n.stage === undefined) continue;
    // DG-233: with root stages a top-level node takes one of their columns (`rootStageIssues`).
    if (n.parent === undefined && ast.stages !== undefined) continue;
    const at = joinPath(n.path, "stage");
    const zone = n.parent !== undefined ? zones.get(n.parent) : undefined;
    const group =
      zone?.parent !== undefined ? zones.get(zone.parent) : undefined;
    if (!zone || !group || group.peers !== "compare") {
      const why = !zone
        ? `"${n.id}" is not in a zone and the diagram has no root "stages"`
        : !group
          ? `its zone "${zone.id}" is not inside another zone`
          : `"${group.id}", the zone around its zone "${zone.id}", has no "peers: compare"`;
      out.push(
        issue(
          "invalid-layout",
          at,
          `"stage" places "${n.id}" in a shared column of a compare group, but ${why}; write "peers: compare" on the zone that holds the compared zones, or remove "stage".`,
        ),
      );
      continue;
    }
    const stages = group.stages;
    if (typeof n.stage === "string") {
      if (!Array.isArray(stages)) {
        out.push(
          issue(
            "invalid-layout",
            at,
            `"stage: ${n.stage}" is a stage name, but "${group.id}" lists no stage names; write "stages: [${n.stage}, …]" on "${group.id}", or give a column number from 1.`,
          ),
        );
      } else if (!stages.includes(n.stage)) {
        const suggestion = nearestName(n.stage, stages);
        out.push({
          ...issue(
            "invalid-layout",
            at,
            `"${group.id}" has no stage "${n.stage}"; its stages are ${stages.map((s) => `"${s}"`).join(", ")}.` +
              (suggestion ? ` Did you mean "${suggestion}"?` : ""),
          ),
          ...(suggestion ? { suggestion } : {}),
        });
      }
      continue;
    }
    const count = Array.isArray(stages)
      ? stages.length
      : typeof stages === "number"
        ? stages
        : undefined;
    if (count !== undefined && n.stage > count)
      out.push(
        issue(
          "invalid-layout",
          at,
          `"stage: ${n.stage}" is beyond the ${count} stages of "${group.id}"; use 1 to ${count}${Array.isArray(stages) ? " or a stage name" : ""}.`,
        ),
      );
  }
  return out;
}

/**
 * DG-234: the root `overview` hint. Every `fold` entry names a zone of this file, once; `focal`
 * names a node or a zone of this file.
 */
function overviewIssues(
  ast: ArchDiagram,
  zones: ReadonlyMap<string, ArchDiagram["zones"][number]>,
  nodes: ReadonlyMap<string, ArchDiagram["nodes"][number]>,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  const hint = ast.overview;
  if (!hint) return out;
  const seen = new Set<string>();
  (hint.fold ?? []).forEach((id, index) => {
    const at = `overview.fold[${index}]`;
    if (!zones.has(id))
      out.push(
        issue(
          "invalid-layout",
          at,
          nodes.has(id)
            ? `"${id}" is a node; overview.fold lists zones to fold.`
            : `No zone has the id "${id}".`,
        ),
      );
    else if (seen.has(id))
      out.push(
        issue(
          "invalid-layout",
          at,
          `"${id}" is listed twice in overview.fold.`,
        ),
      );
    seen.add(id);
  });
  if (
    hint.focal !== undefined &&
    !zones.has(hint.focal) &&
    !nodes.has(hint.focal)
  )
    out.push(
      issue(
        "invalid-layout",
        "overview.focal",
        `No node or zone has the id "${hint.focal}".`,
      ),
    );
  return out;
}

/**
 * DG-233: root `stages` and the `stage` of a top-level node or zone. Names must be unique; a
 * written `stage` must name a root stage or a column within its count, and is read only on a
 * top-level element of a diagram with root stages (a nested zone has no root column; a nested
 * node's `stage` is a compare group's, checked by `stageIssues`).
 */
function rootStageIssues(ast: ArchDiagram): ArchIssue[] {
  const out: ArchIssue[] = [];
  const stages = ast.stages;
  if (Array.isArray(stages)) {
    const seen = new Set<string>();
    for (const name of stages) {
      if (seen.has(name))
        out.push(
          issue(
            "invalid-layout",
            "stages",
            `The stage "${name}" is listed twice in the root stages; stage names must be unique.`,
          ),
        );
      seen.add(name);
    }
  }
  const check = (
    e: { id: string; path: string; stage?: NodeStage; parent?: string },
    what: "node" | "zone",
  ) => {
    if (e.stage === undefined) return;
    const at = joinPath(e.path, "stage");
    if (e.parent !== undefined) {
      // A nested node's stage belongs to a compare group (`stageIssues`).
      if (what === "zone")
        out.push(
          issue(
            "invalid-layout",
            at,
            `"stage" places a top-level zone in a column of the root stages; "${e.id}" sits inside "${e.parent}". Remove "stage", or move the zone to the top level.`,
          ),
        );
      return;
    }
    if (stages === undefined) {
      // A top-level node's stage without root stages: `stageIssues` says it once.
      if (what === "node") return;
      out.push(
        issue(
          "invalid-layout",
          at,
          `"stage" places "${e.id}" in a column of the diagram's stages, but the diagram has none; write "stages: [${typeof e.stage === "string" ? e.stage : "…"}, …]" at the root, or remove "stage".`,
        ),
      );
      return;
    }
    if (typeof e.stage === "string") {
      if (!Array.isArray(stages)) {
        out.push(
          issue(
            "invalid-layout",
            at,
            `"stage: ${e.stage}" is a stage name, but the root stages are a count; write "stages: [${e.stage}, …]", or give a column number from 1.`,
          ),
        );
      } else if (!stages.includes(e.stage)) {
        const suggestion = nearestName(e.stage, stages);
        out.push({
          ...issue(
            "invalid-layout",
            at,
            `The diagram has no stage "${e.stage}"; its stages are ${stages.map((s) => `"${s}"`).join(", ")}.` +
              (suggestion ? ` Did you mean "${suggestion}"?` : ""),
          ),
          ...(suggestion ? { suggestion } : {}),
        });
      }
      return;
    }
    const count = Array.isArray(stages) ? stages.length : (stages as number);
    if (e.stage > count)
      out.push(
        issue(
          "invalid-layout",
          at,
          `"stage: ${e.stage}" is beyond the ${count} root stages; use 1 to ${count}${Array.isArray(stages) ? " or a stage name" : ""}.`,
        ),
      );
  };
  for (const z of ast.zones) check(z, "zone");
  for (const n of ast.nodes) if (n.parent === undefined) check(n, "node");
  return out;
}

function subprocessRefIssues(
  process: NonNullable<ArchDiagram["process"]>,
  components: ComponentTable | undefined,
): ArchIssue[] {
  const steps = process.steps.filter(
    (step) => subprocessFileOf(step) !== undefined,
  );
  if (!steps.length || !components) return [];
  // DG-116: `expand: true` naming another kind draws it in a frame (it was `expand-kind`).
  return diagramRefIssues(steps, components);
}

/**
 * DG-116 — `expand` on an element of another kind than architecture (a participant, a region or
 * tile, a tree node, an ERD table or view): `expand-not-diagram` when its ref names no diagram,
 * as on a node, and `expand-ignored` under `layout: manual`, where every reference stays
 * collapsed. A node's are checked with the architecture vocabulary; a process step's `expand`
 * without a `ws/` ref is `bad-step` (normalize-process.ts). Under `layout: manual` a subprocess
 * naming another kind stays a drill-in too (`expand-ignored`); one naming a process expands as
 * before (DG-94 P4d).
 */
function frameIssues(
  ast: ArchDiagram,
  components: ComponentTable | undefined,
): ArchIssue[] {
  const out: ArchIssue[] = [];
  const hosts = frameHolders({ ...ast, nodes: [], process: undefined });
  for (const host of hosts) {
    if (host.expand === undefined) continue;
    const file = host.ref !== undefined ? refFileOf(host.ref) : undefined;
    if (file === undefined) {
      // A `ws/` ref with a bad grammar is `bad-ref` already; do not add a second issue.
      if (host.ref?.startsWith("ws/")) continue;
      out.push(
        issue(
          "expand-not-diagram",
          joinPath(host.path, "expand"),
          '"expand" applies only to an element whose ref names a diagram (ws/…); here it does nothing.',
        ),
      );
    } else if (host.expand && ast.layout === "manual") out.push(ignored(host));
  }
  if (ast.layout === "manual")
    for (const step of ast.process?.steps ?? []) {
      const file = step.expand === true ? subprocessFileOf(step) : undefined;
      const entry = file !== undefined ? components?.get(file) : undefined;
      if (entry?.status === "ok" && entry.kind !== "process")
        out.push(ignored(step));
    }
  return out;
}
const ignored = (host: { path: string }) =>
  issue(
    "expand-ignored",
    joinPath(host.path, "expand"),
    'This diagram is drawn collapsed because the diagram around it is arranged by hand ("layout: manual").',
  );

/**
 * `ref-missing`, `ref-invalid`, `ref-cycle` and `ref-depth` on the `ref` of every element whose
 * `ws/` ref the table could not resolve (a node, or DG-93 D4b a participant, region or tile).
 * An unloaded reference (no table entry yet) reports nothing.
 */
function diagramRefIssues(
  holders: readonly { path: string; ref?: string }[],
  components: ComponentTable | undefined,
  key: "ref" | "protocolRef" = "ref",
): ArchIssue[] {
  const out: ArchIssue[] = [];
  for (const node of holders) {
    const file = node.ref && refFileOf(node.ref);
    const entry = file ? components?.get(file) : undefined;
    if (!entry || entry.status === "ok") continue;
    // DG-114: a connection names a diagram's identity only; it never expands, so never cycles.
    if (
      key === "protocolRef" &&
      (entry.status === "cycle" || entry.status === "too-deep")
    )
      continue;
    const code =
      entry.status === "missing"
        ? "ref-missing"
        : entry.status === "invalid"
          ? "ref-invalid"
          : entry.status === "cycle"
            ? "ref-cycle"
            : "ref-depth";
    const message =
      entry.status === "missing"
        ? `${node.ref} does not exist (${file}).`
        : entry.status === "invalid"
          ? `${node.ref} cannot be read as a diagram: ${entry.reason}.`
          : entry.status === "cycle"
            ? `${node.ref} references itself: ${entry.chain.join(" → ")}.`
            : `References to diagrams nest more than ${MAX_COMPONENT_DEPTH} deep: ${entry.chain.join(" → ")}.`;
    out.push(issue(code, joinPath(node.path, key), message));
  }
  return out;
}
