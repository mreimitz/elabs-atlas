export interface RegionFeature {
  id?: string | number;
  properties?: {
    id?: string | number;
    name?: string;
    isoA2?: unknown;
    isoA3?: unknown;
  } | null;
}

interface CoverageEntry {
  id: string;
  name: string;
  reason: string;
}

export interface RegionLayer<Feature extends RegionFeature> {
  features: readonly Feature[];
  coverage?: {
    omittedFeatures?: readonly CoverageEntry[];
    missingSubdivisions?: readonly CoverageEntry[];
  };
}

type Candidate<Feature> = { feature: Feature } | { coverage: CoverageEntry };
type RegionRow = { rowIndex: number; value: unknown };

export interface MapRegionMatches<Feature extends RegionFeature> {
  matches: (Feature | null)[];
  unmatched: (RegionRow & { suggestions: Feature[] })[];
  ambiguous: (RegionRow & { candidates: Candidate<Feature>[] })[];
  unavailable: (RegionRow & { coverage: CoverageEntry })[];
  duplicateRegions: { feature: Feature; rowIndices: number[] }[];
}

function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : "";
}

function foldName(text: string): string {
  return text
    .normalize("NFKD")
    .toUpperCase()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function append<Key, Value>(index: Map<Key, Value[]>, key: Key, value: Value) {
  const current = index.get(key);
  if (current) current.push(value);
  else index.set(key, [value]);
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a === b ? 0 : 1;
}

// A path within the edit limit cannot leave the diagonal band. The two rows
// are reused across feature names, with sentinels at the edges of each band.
function boundedNameDistance(
  label: string,
  candidate: string,
  limit: number,
  rows: [number[], number[]],
): number {
  const outside = limit + 1;
  const width = candidate.length;
  let [previous, current] = rows;
  for (let j = 0; j <= limit; j++) previous[j] = j;
  previous[outside] = outside;

  for (let i = 1; i <= label.length; i++) {
    const start = Math.max(1, i - limit);
    const end = Math.min(width, i + limit);
    let best = start === 1 ? i : outside;
    current[start - 1] = best;
    current[end + 1] = outside;
    for (let j = start; j <= end; j++) {
      const distance = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! +
          (label.charCodeAt(i - 1) === candidate.charCodeAt(j - 1) ? 0 : 1),
      );
      current[j] = distance;
      best = Math.min(best, distance);
    }
    if (best > limit) return outside;
    const finished = current;
    current = previous;
    previous = finished;
  }
  return previous[width]!;
}

/** Exact identities resolve rows. Similar feature names are suggestions only. */
export function matchMapRegions<Feature extends RegionFeature>(
  layer: RegionLayer<Feature>,
  regionValues: readonly unknown[],
): MapRegionMatches<Feature> {
  const codes = new Map<string, Candidate<Feature>[]>();
  const names = new Map<string, Candidate<Feature>[]>();
  const result: MapRegionMatches<Feature> = {
    matches: [],
    unmatched: [],
    ambiguous: [],
    unavailable: [],
    duplicateRegions: [],
  };
  const indexCandidate = (
    candidate: Candidate<Feature>,
    label: string,
    ids: unknown[],
  ) => {
    if (label) append(names, label, candidate);
    for (const id of new Set(ids.map((value) => asText(value).toUpperCase()))) {
      if (id) append(codes, id, candidate);
    }
  };
  const featureNames = layer.features.map((feature) => {
    const { name, id, isoA2, isoA3 } = feature.properties ?? {};
    const label = foldName(asText(name));
    const code = id ?? feature.id;
    indexCandidate({ feature }, label, [code, isoA2, isoA3]);
    return { feature, label, code: asText(code) };
  });
  for (const coverage of [
    ...(layer.coverage?.omittedFeatures ?? []),
    ...(layer.coverage?.missingSubdivisions ?? []),
  ]) {
    indexCandidate({ coverage }, foldName(asText(coverage.name)), [
      coverage.id,
    ]);
  }

  const suggestionCache = new Map<string, Feature[]>();
  const distanceRows: [number[], number[]] = [[], []];
  const suggest = (label: string): Feature[] => {
    if (label.length < 3) return [];
    const saved = suggestionCache.get(label);
    if (saved) return saved.slice();
    const limit = Math.min(3, Math.max(1, Math.floor(label.length / 4)));
    const ranked = [];
    for (const candidate of featureNames) {
      if (
        !candidate.label ||
        Math.abs(label.length - candidate.label.length) > limit
      )
        continue;
      const distance = boundedNameDistance(
        label,
        candidate.label,
        limit,
        distanceRows,
      );
      if (distance <= limit) ranked.push({ ...candidate, distance });
    }
    ranked.sort(
      (a, b) =>
        a.distance - b.distance ||
        compareText(a.label, b.label) ||
        compareText(a.code, b.code),
    );
    const suggestions = ranked.slice(0, 3).map(({ feature }) => feature);
    suggestionCache.set(label, suggestions);
    return suggestions.slice();
  };

  const byFeature = new Map<Feature, number[]>();
  for (const [rowIndex, value] of regionValues.entries()) {
    const text = asText(value);
    const label = foldName(text);
    const candidates = [
      ...new Set([
        ...(codes.get(text.toUpperCase()) ?? []),
        ...(names.get(label) ?? []),
      ]),
    ];
    result.matches.push(null);
    const row = { rowIndex, value };
    const [candidate] = candidates;
    if (candidates.length > 1) result.ambiguous.push({ ...row, candidates });
    else if (!candidate)
      result.unmatched.push({ ...row, suggestions: suggest(label) });
    else if ("coverage" in candidate)
      result.unavailable.push({ ...row, coverage: candidate.coverage });
    else {
      result.matches[rowIndex] = candidate.feature;
      append(byFeature, candidate.feature, rowIndex);
    }
  }
  for (const [feature, rowIndices] of byFeature) {
    if (rowIndices.length > 1)
      result.duplicateRegions.push({ feature, rowIndices });
  }
  return result;
}
