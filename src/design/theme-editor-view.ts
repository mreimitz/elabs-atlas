/**
 * DG-608 (C3 to C6, K2): what the design system editor on a draft's page shows, as pure
 * functions its unit test reads without React.
 *
 * - Search: one query finds a colour by its name, its hint, its key or its value, and a font or a
 *   logo by its slot's name or its family.
 * - Changes (C4): a role is marked when the draft resolves it to another value than the
 *   package's current publication does, for either scheme. A row put back to the published value
 *   drops the mark; a role neither sets is no change. A theme not published yet marks nothing.
 * - Picker suggestions (C5): the system's own colours first, then the base's, each once.
 * - Sample pictures (C6): which pictures the panel draws for a scheme choice (Light, Dark, Side by
 *   side) and a version choice (Draft, Published, Compare), and the address each carries: a
 *   Draft picture names the saved head it was drawn from, so a newer save is a new picture.
 * - Coalescing (K2): saved heads that arrive in a quick run draw at most twice, the first at
 *   once and the last when the run settles.
 */
import { sameColour } from "./theme-edit.mjs";
import {
  resolveRole,
  type RoleDefinition,
  type Scheme,
  type ThemeLayer,
} from "./design-model";

export type PreviewScheme = Scheme | "both";
export type PreviewVersion = "draft" | "published" | "compare";

const fold = (value: string) => value.trim().toLowerCase();

/** Whether `query` finds a row described by `words` (empty query: every row). */
export function matchesQuery(
  query: string,
  words: readonly (string | null | undefined)[],
): boolean {
  const wanted = fold(query).replace(/^#/, "");
  if (!wanted) return true;
  return words.some(
    (word) => typeof word === "string" && fold(word).includes(wanted),
  );
}

/** A colour role's words: its name, hint, key and the values it resolves to. */
export function roleWords(
  role: Pick<RoleDefinition, "id" | "label" | "hint">,
  values: readonly string[],
): string[] {
  return [role.label, role.hint, role.id, ...values];
}

/** What a changed role was, per scheme, in the package's current publication. */
export type ColourChange = Partial<Record<Scheme, string>>;

const SCHEMES: readonly Scheme[] = ["light", "dark"];

/**
 * The roles the draft changed against the current publication (`published`, the published
 * layers; null when this theme has none yet), with what each scheme was. Compared on resolved
 * values, so removing an override that changes the colour counts, and writing the published
 * value again does not.
 */
export function colourChanges(
  roles: readonly RoleDefinition[],
  drafted: readonly ThemeLayer[],
  published: readonly ThemeLayer[] | null,
  themeName: string,
): Map<string, ColourChange> {
  const changes = new Map<string, ColourChange>();
  if (!published?.some((layer) => layer.name === themeName)) return changes;
  for (const role of roles) {
    const change: ColourChange = {};
    for (const scheme of SCHEMES) {
      const now = resolveRole(roles, drafted, themeName, role.id, scheme).value;
      const was = resolveRole(
        roles,
        published,
        themeName,
        role.id,
        scheme,
      ).value;
      if (!sameColour(now, was)) change[scheme] = was;
    }
    if (change.light !== undefined || change.dark !== undefined)
      changes.set(role.id, change);
  }
  return changes;
}

/**
 * The "was" a changed row shows for the scheme being edited; when only the other scheme changed,
 * that one's, named ("was #7B2D8E in light"), so it is never read as this scheme's value. A hex
 * colour is upper-cased; any other value (`oklch(...)`, `var(--name)`) is shown as written, since
 * a variable's name is case-sensitive (reviewer N6).
 */
export function wasText(
  change: ColourChange | undefined,
  scheme: Scheme,
): string | null {
  if (!change) return null;
  const own = change[scheme];
  if (own !== undefined) return `was ${shownValue(own)}`;
  const other: Scheme = scheme === "light" ? "dark" : "light";
  const was = change[other];
  return was === undefined ? null : `was ${shownValue(was)} in ${other}`;
}

function shownValue(value: string): string {
  const text = value.trim();
  return /^#[0-9a-f]{3,8}$/i.test(text) ? text.toUpperCase() : text;
}

/** One colour the picker offers. */
export interface Suggestion {
  value: string;
  label: string;
  from: "own" | "base";
}

/**
 * What the picker offers for a scheme: the colours the system writes itself, in role order,
 * then the base's brand colours, each colour once (case and spacing aside).
 */
export function pickerSuggestions(
  roles: readonly RoleDefinition[],
  themes: readonly ThemeLayer[],
  themeName: string,
  scheme: Scheme,
): Suggestion[] {
  const out: Suggestion[] = [];
  const add = (
    value: string | undefined,
    label: string,
    from: Suggestion["from"],
  ) => {
    if (!value || out.some((seen) => sameColour(seen.value, value))) return;
    out.push({ value, label, from });
  };
  const own = themes.find((layer) => layer.name === themeName);
  for (const role of roles)
    add(own?.values[role.id]?.[scheme], role.label, "own");
  const base = themes.find((layer) => layer.extends === null);
  if (base)
    for (const role of roles) {
      if (role.group !== "brand") continue;
      add(
        resolveRole(roles, themes, base.name, role.id, scheme).value,
        `${base.label} · ${role.label}`,
        "base",
      );
    }
  return out;
}

/** One picture the sample panel draws. */
export interface SamplePicture {
  version: "draft" | "published";
  scheme: Scheme;
  sample: string;
  /** Names what it was drawn from: a Draft picture's saved head, a Published one's version. */
  address: string;
}

/**
 * The pictures for a choice, per sample in order: Side by side draws light then dark, Compare
 * draws the draft then the publication. `head` is the saved head the draft pictures come from;
 * `publishedVersion` the publication's (null: nothing published, so no Published picture).
 */
export function samplePictures({
  scheme,
  version,
  head,
  publishedVersion,
  themeName,
  samples,
}: {
  scheme: PreviewScheme;
  version: PreviewVersion;
  head: string;
  publishedVersion: string | null;
  themeName: string;
  samples: readonly string[];
}): SamplePicture[] {
  const schemes: Scheme[] = scheme === "both" ? ["light", "dark"] : [scheme];
  const versions: SamplePicture["version"][] = (
    version === "compare"
      ? (["draft", "published"] as const)
      : ([version] as const)
  ).filter((one) => one === "draft" || publishedVersion !== null);
  const out: SamplePicture[] = [];
  for (const sample of samples)
    for (const one of versions)
      for (const shown of schemes)
        out.push({
          version: one,
          scheme: shown,
          sample,
          address:
            one === "draft"
              ? `draft/${head}/${shown}/${sample}`
              : `published/${themeName}@${publishedVersion}/${shown}/${sample}`,
        });
  return out;
}

/** The timer a coalescer runs on (a test passes its own clock). */
export interface CoalesceTimer {
  set: (run: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const REAL_TIMER: CoalesceTimer = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * K2: passes values on as a quick run arrives: the first at once, then, when `ms` pass without a
 * newer one, the last if it differs from what was passed. Five saves inside the window draw
 * twice.
 */
export function createCoalescer<T>(
  emit: (value: T) => void,
  ms: number,
  timer: CoalesceTimer = REAL_TIMER,
) {
  let handle: unknown = null;
  let last: { value: T } | null = null;
  let pending: { value: T } | null = null;
  const settle = () => {
    handle = null;
    if (pending && (!last || pending.value !== last.value)) {
      last = pending;
      pending = null;
      emit(last.value);
      handle = timer.set(settle, ms);
      return;
    }
    pending = null;
  };
  return {
    push(value: T) {
      if (handle === null) {
        if (last && last.value === value) return;
        last = { value };
        emit(value);
        handle = timer.set(settle, ms);
        return;
      }
      pending = { value };
      timer.clear(handle);
      handle = timer.set(settle, ms);
    },
    cancel() {
      if (handle !== null) timer.clear(handle);
      handle = null;
      pending = null;
    },
  };
}
