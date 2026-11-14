/**
 * DG-141 step 3: a flattening plan written out as one Markdown text for an
 * export of either audience; the path the Markdown file builder calls. Pure:
 * no React, no I/O of its own (the caller reads parts), browser and Node
 * alike.
 *
 * - The text is `exportPlan(plan, audience)`'s (customer-plan.ts): guidance
 *   the reading page hides is gone for both audiences; a customer export also
 *   loses every internal part of the text.
 * - DG-252: each gallery is written as a list of its figures
 *   (`galleryFigures`, customer-plan.ts): its fences go, its caption is a
 *   bold line, its items are blocks of their own and an `::image` item is a
 *   Markdown picture.
 * - For a customer, each diagram or story is digested from its customer text
 *   (`customerText`, src/viewer/customer-omission.ts): internal elements,
 *   flows and steps are left out of what the digest lists, so the default
 *   text of a diagram, story or element slot never holds them; a diagram
 *   whose internal parts cannot be left out safely reads as not a diagram.
 * - For a customer, an element slot whose node is one the customer text left
 *   out (or sits inside one) is written as the part-not-available note. The
 *   caller's renderer is asked only for what the customer digest holds: never
 *   for a part not read or not a customer diagram, an element not in it, or a
 *   story step not in it (the default text stands in).
 * - The caller's renderer (`renderSlot`) draws figures; for a customer export
 *   it must draw them for the customer audience. When it declines, the
 *   default text above stands in.
 * - A customer export is refused (`CustomerExportError`) when the Markdown
 *   it would write still looks like it holds an internal mark anywhere
 *   (`looksInternal`), renderer output included.
 */
import {
  FLATTEN_NOTES,
  digestDiagram,
  flattenDocument,
  readPlan,
} from "../../../server/managed/document-flatten.mjs";
import type {
  CatalogLookupFn,
  DiagramDigest,
  FlattenPlan,
  FlattenSlot,
  FlattenSlotRenderer,
  FlattenTarget,
} from "../../../server/managed/document-flatten.mjs";
import {
  CustomerOmissionError,
  customerText,
} from "../../viewer/customer-omission";
import {
  CustomerExportError,
  exportPlan,
  galleryFigures,
  looksInternal,
  type ExportAudience,
} from "./customer-plan";

type Digest = DiagramDigest | { ok: false };

export interface ExportFlattenInput {
  /** `planFlatten`'s plan of the document (includes expanded). */
  plan: FlattenPlan;
  audience: ExportAudience;
  /** A part's source text as the person reads it, or undefined when refused. */
  read: (target: FlattenTarget) => Promise<string | undefined>;
  readCatalog?: () => Promise<CatalogLookupFn | null>;
  /** The flattening's output budget (bytes). */
  budget?: number;
  /** The parts' read budget (bytes). */
  readBudget?: number;
  renderSlot?: FlattenSlotRenderer | null;
}

export interface ExportFlattenResult {
  markdown: string;
  truncated: boolean;
  /** The plan written out (`exportPlan`'s, galleries as lists of figures). */
  plan: FlattenPlan;
}

/**
 * A digest of `text` for a customer, and the element ids its customer text
 * left out (by `digests`). A text whose internal parts cannot be left out
 * reads as no diagram.
 */
function customerDigester() {
  const omitted = new WeakMap<object, ReadonlySet<string>>();
  const digest = (text: string): Digest => {
    let kept: string;
    try {
      kept = customerText(text);
    } catch (error) {
      if (error instanceof CustomerOmissionError) return { ok: false };
      throw error;
    }
    const digested = digestDiagram(kept);
    if (!digested.ok) return digested;
    const full = digestDiagram(text);
    const ids = new Set(digested.elements.map((element) => element.id));
    omitted.set(
      digested,
      new Set(
        full.ok
          ? full.elements
              .map((element) => element.id)
              .filter((id) => !ids.has(id))
          : [],
      ),
    );
    return digested;
  };
  return { digest, omitted };
}

/**
 * What a customer export writes for a diagram, story or element slot before
 * any renderer is asked: `"note"` for an element whose node the customer
 * text left out (or that sits inside one), `"default"` when the renderer must
 * not be asked (the part was not read or is not a customer diagram, the
 * element or story step is not in the customer digest), else `"render"`.
 * Catalog cards are never internal: `"render"`.
 */
function customerSlot(
  slot: FlattenSlot,
  digest: Digest | undefined,
  omitted: WeakMap<object, ReadonlySet<string>>,
): "note" | "default" | "render" {
  if (slot.state !== "part") return "render";
  if (!digest?.ok) return "default";
  const { node, step } = slot.directive.fragment;
  if (slot.directive.name === "element") {
    if (typeof node !== "string") return "default";
    if (digest.elements.some((element) => element.id === node)) return "render";
    const gone = omitted.get(digest);
    const outer = node.includes(".") ? node.slice(0, node.indexOf(".")) : node;
    return gone && (gone.has(node) || gone.has(outer)) ? "note" : "default";
  }
  if (slot.directive.name === "story" && step !== undefined)
    return digest.steps.some((candidate) => candidate.id === step)
      ? "render"
      : "default";
  return "render";
}

/**
 * `plan` written out as Markdown for `audience`. Throws
 * `CustomerExportError` when a customer export would not be safe.
 */
export async function exportFlatten(
  input: ExportFlattenInput,
): Promise<ExportFlattenResult> {
  const customer = input.audience !== "internal";
  const plan = galleryFigures(exportPlan(input.plan, input.audience));
  const digester = customer ? customerDigester() : null;
  const { parts, catalog, over } = await readPlan(plan, {
    read: input.read,
    ...(input.readCatalog ? { readCatalog: input.readCatalog } : {}),
    ...(input.readBudget !== undefined ? { budget: input.readBudget } : {}),
    ...(digester ? { digest: digester.digest } : {}),
  });
  const custom = input.renderSlot ?? null;
  const renderSlot: FlattenSlotRenderer | null = digester
    ? (slot, fallback) => {
        const digest = slot.key !== undefined ? parts.get(slot.key) : undefined;
        const how = customerSlot(slot, digest, digester.omitted);
        if (how === "note") return FLATTEN_NOTES.unavailable;
        return custom && how === "render" ? custom(slot, fallback) : null;
      }
    : custom;
  const { markdown, truncated } = await flattenDocument({
    plan,
    parts,
    catalog,
    over,
    ...(input.budget !== undefined ? { budget: input.budget } : {}),
    renderSlot,
  });
  if (customer && looksInternal(markdown))
    throw new CustomerExportError("unread-internal");
  return { markdown, truncated, plan };
}
