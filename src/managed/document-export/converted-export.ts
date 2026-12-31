/**
 * DG-557: the Markdown export of converted texts, the document's own or an included one's. A
 * chart listed with a text is given to `planFlatten` (`givenChart`) and written from that
 * list, so nothing is read for it (a listed id may have no asset behind it, or one the person
 * may not open) and, having no entry in the references, it counts against no embed budget, as
 * on screen. Lists are never merged: two texts may give one reference different charts. The
 * MCP tool `document_read_flattened` does the same. React-free.
 */
import { partKey } from "../../../server/managed/document-flatten.mjs";
import type { ConvertedCharts } from "../converted-charts";

interface PartTarget {
  documentId: string;
  revisionId: string;
  publicationId?: string | null;
}

/** A part's text as the person reads it; `listed` receives the list that came with it. */
type ReadListed = (
  target: PartTarget,
  listed?: (charts: ConvertedCharts) => void,
) => Promise<string | undefined>;

type ReadPart = (target: PartTarget) => Promise<string | undefined>;

interface GivenChart extends PartTarget {
  kind: "chart";
  title: string;
  publicationId: null;
}

/** What a `planFlatten` call takes from here. */
export interface ConvertedPlanOptions {
  readPart: ReadPart;
  /** `source`: the included document holding the directive, null for the root. */
  givenChart: (
    reference: string,
    source: PartTarget | null,
  ) => GivenChart | null;
}

/**
 * `plan` (a `planFlatten` call) with the chart list of every text it expands, and the matching
 * reader for the plan's parts.
 */
export async function planConverted<Plan>({
  charts,
  read,
  plan,
}: {
  /** The list of the root text itself. */
  charts: ConvertedCharts | undefined;
  read: ReadListed;
  plan: (options: ConvertedPlanOptions) => Promise<Plan>;
}): Promise<{ plan: Plan; read: ReadPart }> {
  const targets = new Map<string, GivenChart>();
  const sources = new Map<string, string>();
  const at = (source: PartTarget | null) => (source ? partKey(source) : "root");
  /** Keeps the list that came with the text of `source` (null: the root). */
  const keep = (source: PartTarget | null, list: ConvertedCharts) => {
    const text = at(source);
    for (const [reference, yaml] of list) {
      // The holding text's key stands where a stored part has its revision, so this
      // part's key is no stored part's and no other text's.
      const target: GivenChart = {
        documentId: reference.slice("ws/".length),
        kind: "chart",
        title: "",
        revisionId: text,
        publicationId: null,
      };
      targets.set(`${text} ${reference}`, target);
      sources.set(partKey(target), yaml);
    }
  };
  if (charts) keep(null, charts);
  const planned = await plan({
    readPart: (target) => read(target, (list) => keep(target, list)),
    givenChart: (reference, source) =>
      targets.get(`${at(source)} ${reference}`) ?? null,
  });
  return {
    plan: planned,
    read: async (target) => sources.get(partKey(target)) ?? read(target),
  };
}
