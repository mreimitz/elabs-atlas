/**
 * DG-572: how the files of one import belong together. A file from an operator export comes with
 * the ID its document had there (`exported`), and with the document an owned chart belonged to.
 * The import makes new documents, so what names an old ID is written to name the copy instead,
 * and a document and the charts made in it are imported as one. Pure; read by
 * import-services.mjs only.
 */
import { StoreError } from "./store-errors.mjs";
import { closedInput } from "./facts.mjs";
import { OWNED_KIND, OWNED_KINDS, mayOwn } from "./owned-charts.mjs";
import { referencedIds, restoreUnits } from "./restore-order.mjs";
import { rewritePlacements } from "./whiteboard-placement-index.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** DG-593: the reason a chart's own table is not made from a file or a backup yet. */
export const CHART_TABLE_REFUSED = "table-of-a-chart-not-supported-yet";
const isUuid = (value) => typeof value === "string" && UUID.test(value);

/**
 * What the export's manifest says of one file: the document's ID there, the document a chart
 * belonged to (null for any other) and its title. Null for a file that is not from an export.
 */
export function exportedFacts(value) {
  if (value === undefined || value === null) return null;
  closedInput(value, ["documentId", "parentDocumentId", "title"]);
  const { documentId, parentDocumentId = null, title = null } = value;
  if (
    !isUuid(documentId) ||
    !(parentDocumentId === null || isUuid(parentDocumentId)) ||
    parentDocumentId === documentId ||
    !(title === null || typeof title === "string")
  )
    throw new StoreError("invalid-input");
  return Object.freeze({ documentId, parentDocumentId, title });
}

/**
 * Finds the parent of every owned chart among `locals` (the files of one run). Returns, by
 * position, the parent's position or null. A document named twice, or an owner of anything but a
 * chart, is no export this version wrote.
 */
export function exportedParents(locals) {
  const at = new Map();
  locals.forEach((l, i) => {
    if (!l.exported) return;
    if (at.has(l.exported.documentId)) throw new StoreError("invalid-input");
    at.set(l.exported.documentId, i);
    if (
      l.ok &&
      l.exported.parentDocumentId !== null &&
      !OWNED_KINDS.includes(l.kind)
    )
      throw new StoreError("invalid-input");
  });
  return locals.map((l) => at.get(l.exported?.parentDocumentId) ?? null);
}

/**
 * Why an owned chart cannot be imported, or null. A chart follows its document: it is made with
 * it, never added to one that is there already, and has no owner of its own.
 */
export function ownedChartRefusal({ local, owner, parent }) {
  if (!local.ok || !local.exported?.parentDocumentId) return null;
  if (owner) return "owner-follows-parent";
  if (!parent) return "parent-missing";
  if (parent.local.kind === OWNED_KIND && local.kind === "table")
    return CHART_TABLE_REFUSED;
  if (parent.receipt) return "parent-already-imported";
  return parent.creates && mayOwn(parent.local.kind, local.kind)
    ? null
    : "parent-not-imported";
}

/** The documents the texts of one file name. A chart names none that Atlas follows. */
export const namedIds = (kind, texts) => [
  ...new Set(
    kind === OWNED_KIND
      ? []
      : texts.flatMap((text) => [
          ...referencedIds(kind, text),
          // A board names documents in links too, beside those it places.
          ...(kind === "whiteboard" ? referencedIds("doc", text) : []),
        ]),
  ),
];

/** `text` with every document `ids` names (old ID to new ID) written as the new one. */
export function relinked(engine, kind, text, ids) {
  if (!ids.size || !namedIds(kind, [text]).some((id) => ids.has(id)))
    return text;
  const rewritten = engine.rewriteWsRefs(text, ids).text;
  return kind === "whiteboard"
    ? rewritePlacements(rewritten, ids).text
    : rewritten;
}

/** Diagnostics for the operator, who knows the IDs in the file, not the new ones. */
export function namedAsInFile(diagnostics, ids) {
  if (!ids.size) return diagnostics;
  const back = new Map([...ids].map(([from, to]) => [to, from]));
  const pattern = new RegExp([...back.keys()].join("|"), "g");
  return diagnostics.map((d) =>
    typeof d.message === "string"
      ? { ...d, message: d.message.replace(pattern, (id) => back.get(id)) }
      : d,
  );
}

/**
 * The units an import decides and writes, in order, each a list of positions in `runs`
 * (`{ creates, names, parent }`: whether it makes a document, the positions its texts name, its
 * parent's position or null). What a file names comes before it. A document and its own charts
 * are always one unit, also when the text does not show the chart.
 */
export function importUnits(runs) {
  const charts = runs.map(() => []);
  runs.forEach((run, i) => {
    if (run.creates && run.parent !== null) charts[run.parent].push(i);
  });
  return restoreUnits(
    runs.map((run, i) => ({
      refs: [...run.names, ...charts[i]],
      parent: run.creates ? run.parent : null,
      exists: !run.creates,
    })),
  );
}

/**
 * In which order the files of one unit are written, and whether some of them name each other in
 * a ring. A file comes before those it names, because their versions are written while it waits
 * for its pins; charts come last, after the documents they belong to.
 */
export function writingOrder(unit, runs) {
  const owners = unit.filter((i) => runs[i].parent === null),
    rings = restoreUnits(
      owners.map((i) => ({
        refs: runs[i].names
          .map((target) => owners.indexOf(target))
          .filter((target) => target >= 0),
        parent: null,
        exists: false,
      })),
    );
  return {
    order: [
      ...rings
        .flat()
        .reverse()
        .map((at) => owners[at]),
      ...unit.filter((i) => runs[i].parent !== null),
    ],
    ring: rings.some((ring) => ring.length > 1),
  };
}
