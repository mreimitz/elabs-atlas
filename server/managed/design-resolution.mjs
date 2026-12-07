/**
 * DG-321 D2 (RS-27 concept §2.4 and §3.5): theme resolution from the store. The resolver
 * (src/spec/theme-resolution.mjs) is pure and does no lookups; this module loads what it needs
 * in batches, builds one index and resolves every subject against it, and writes the
 * as-approved records an approval makes.
 *
 * Batching (acceptance: resolving 500 stories issues a bounded number of queries). One
 * `resolvePublications` call issues, whatever the number of subjects: one read of the
 * subjects' publications, one of their revision texts and one of their as-approved records
 * (the three record tables in one statement; texts and records only for publications not yet
 * cached), one read of every design publication, one of their texts and records (uncached
 * only), one read of the tenant defaults, and the reader's `publication.read` decision once
 * per default document, per version the follow rules choose or report as held back, and per
 * version refused on the way there (`chosenIndex`). A reader who may read the chosen versions
 * is asked nothing more however often a design is released; one who may read no version of it
 * is asked for each. A publication, its revision and its as-approved records are immutable once
 * its approval commits, so what was read of one is cached by publication id (bounded); only
 * readability and the follow rule are evaluated per call. The one exception is the publication
 * an approval is writing: its records are written in its own transaction after
 * the publication row, so `recordApprovalDesigns` drops whatever that transaction cached of it
 * (`forgetPublication`), and a later read loads it with its records.
 *
 * Permissions: `readable` is the caller's `publication.read` decision (story-templates.mjs
 * `publicationReader`). A design publication the caller may not read is left out of the index
 * entirely, so its values never reach an effective theme: the link falls back as the resolver
 * says (a theme to its parent or base, a design contributes nothing) with a problem that names
 * only what the subject's own text names.
 *
 * Defaults (concept §2.4): the newest design_defaults row of each kind whose document is live
 * and has a publication the caller may read. A story without `template:` uses the default story
 * design, a document without `design:` the default document design, and everything without a
 * theme the default theme; `defaults` in the result names which defaults were used.
 *
 * Exports
 * - `RESOLVER_KIND` the resolver's subject kind of each stored kind.
 * - `subjectData(kind, text)` the front matter (content) or manifest (design kinds) of a text.
 * - `loadVisitedIndex(tx, { readable, tenantId, subjects })` `{ index, defaults, entries }`,
 *   deciding readability only for what resolving `subjects` can visit, whatever their records.
 * - `resolveSubject(subject, loaded, { view, chainOnly })` one subject against a loaded index.
 * - `resolvePublications(tx, { publicationIds, view, readable, tenantId })` a Map from
 *   publication id to `EffectiveTheme` (see `presentResolution`), in one batch.
 * - `presentResolution(resolution, { artworkFallback })` the contract form (no manifests);
 *   `artworkOverDefault(own, fallback)` the DG-569 picture order it applies.
 * - `recordApprovalDesigns(tx, {...})` the as-approved theme and document design records (and
 *   the default story design of a story that names none).
 * - `forgetPublication(publicationId)` drops what is cached of one publication.
 * - `previousRecords(tx, documentId, number)` the as-approved records of the publication
 *   before `number`.
 * - `effectivePair(tx, {...})` the effective manifests a design approval compares.
 * - `checkDesignApproval(tx, {...})` the version rules of a theme or document design approval.
 * - `clearDesignResolutionCache()` for tests.
 */
import {
  MAX_THEME_DEPTH,
  contentLinks,
  createDesignIndex,
  effectiveManifest,
  resolveTheme,
  selectPublication,
} from "../../src/spec/theme-resolution.mjs";
import { emitThemeRoot } from "../../src/spec/theme-css.mjs";
import { parseTemplate } from "./story-template.mjs";
import { parseTheme } from "./theme.mjs";
import { parseDocumentDesign } from "./document-design.mjs";
import { parsePresentation } from "./story-source.mjs";
import { frontMatterOf } from "./document-inspection.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import { StoreError } from "./store-errors.mjs";
import { checkDesignPublication } from "./design-versions.mjs";
import { MAX_DESIGN_BATCH } from "./repositories/design-records.mjs";

/** The most design publications one index holds (`capacity-exceeded` past it). */
export const MAX_DESIGN_PUBLICATIONS = 2000;
/** The most subjects one `resolvePublications` call takes. */
export const MAX_RESOLUTION_BATCH = 500;
const CACHE_ENTRIES = 4096;

/** The resolver's subject kind of each stored kind that resolves a theme. */
export const RESOLVER_KIND = Object.freeze({
  story: "story",
  doc: "document",
  diagram: "diagram",
  "story-template": "story-template",
  "document-design": "document-design",
  theme: "theme",
});
const NAME_KEY = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
});
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

/** A bounded least-recently-used map of immutable values. */
function lru(limit) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    has: (key) => map.has(key),
    delete: (key) => map.delete(key),
    set(key, value) {
      map.set(key, value);
      if (map.size > limit) map.delete(map.keys().next().value);
    },
    clear: () => map.clear(),
  };
}
const facts = lru(CACHE_ENTRIES);

/** Drops the cached publication facts (tests). */
export function clearDesignResolutionCache() {
  facts.clear();
}

/**
 * Drops the cached facts of publication `publicationId`: the publication an approval is
 * writing, whose as-approved records the approval's transaction writes after the publication
 * row (a read before them would cache "no record").
 */
export function forgetPublication(publicationId) {
  facts.delete(publicationId);
}

/**
 * The YAML mapping of `text`, or null. DG-443: a text past the YAML write bounds
 * (safe-yaml.mjs `yamlWriteProblem`, `YAML_WRITE_LIMITS`: a diagram's, and those a story's front
 * matter is held to) is never parsed and has none; a revision stored before DG-64 may be past one.
 */
function yamlObject(text) {
  if (yamlWriteProblem(text) !== null) return null;
  try {
    const parsed = safeYaml(text);
    return parsed.ok && isObject(parsed.value) ? parsed.value : null;
  } catch {
    return null;
  }
}

/**
 * The data the resolver reads of a stored text of `kind`: a story's front matter, a document's
 * front matter, a diagram's top-level mapping, a design's or a theme's valid manifest. Null
 * when there is none (an invalid design manifest is no design; a text or front matter past a
 * YAML write bound has none, DG-443).
 */
export function subjectData(kind, text) {
  if (typeof text !== "string") return null;
  switch (kind) {
    case "story":
      try {
        const data = parsePresentation(text).frontMatter?.data;
        return isObject(data) ? data : null;
      } catch {
        return null;
      }
    case "doc": {
      const front = frontMatterOf(text);
      return front?.closed && front.yaml !== null
        ? yamlObject(front.yaml)
        : null;
    }
    case "diagram":
      return yamlObject(text);
    case "story-template":
      return parseTemplate(text).manifest ?? null;
    case "document-design":
      return parseDocumentDesign(text).manifest ?? null;
    case "theme":
      return parseTheme(text).manifest ?? null;
    default:
      return null;
  }
}

/** The version of `record` when it is of the link named `name` now, else null. */
function linked(record, name) {
  return record && typeof name === "string" && record.name === name
    ? (record.version ?? null)
    : null;
}

/**
 * The as-approved versions of a design or theme publication's `records` that still apply to
 * its `manifest` (resolver kind `kind`), as the resolver takes them: a theme's `extends`, a
 * design's `theme`. A record is about the link it was made for: it applies only while the
 * manifest's link of that layer (a design without a theme link: the tenant default theme
 * `defaultTheme`) names the record's name, so a manifest that names another theme, or a
 * changed default, follows that theme's own line (the highest).
 */
function designApproved(kind, manifest, records, defaultTheme) {
  if (!records) return {};
  const link = contentLinks(kind, manifest).theme;
  if (kind === "theme") return { extends: linked(records.theme, link?.name) };
  return { theme: linked(records.theme, link?.name ?? defaultTheme) };
}

/**
 * The as-approved versions of a subject's `records` (stored kind `kind`, `data` with any
 * default design filled in) that apply to the links `data` reaches now, as the resolver takes
 * them (`designApproved` for a design or theme). A story's template record (a document's
 * design record) applies while it names that design, a default story design recorded at
 * approval while the tenant default is still that design; a theme record while the theme the
 * subject reaches is of its name: a diagram's own theme link (else the default theme), a
 * story's or document's that of the design publication `view` resolves (else the default).
 * The default here is `loaded.defaults.theme`, the default the reader may read; a design entry
 * (`designEntries`) is matched against the default's name whether readable or not. The two may
 * differ only when the reader cannot read the default theme, and then no theme is reached, so
 * the recorded version is never used.
 */
function subjectApproved(kind, data, records, loaded, view) {
  if (!records) return {};
  const rk = RESOLVER_KIND[kind];
  if (rk === "theme" || rk === "story-template" || rk === "document-design")
    return designApproved(rk, data, records, loaded.defaults.theme);
  const links = contentLinks(rk, data);
  if (rk !== "story" && rk !== "document")
    return {
      theme: linked(records.theme, links.theme?.name ?? loaded.defaults.theme),
    };
  const design = links.design
    ? linked(
        rk === "story" ? records.template : records.design,
        links.design.name,
      )
    : null;
  let themeName = loaded.defaults.theme;
  if (links.design) {
    const found = selectPublication(
      loaded.index.publications(links.design.kind, links.design.name),
      { pin: links.design.pin, approved: design, view },
    ).publication;
    if (found)
      themeName =
        contentLinks(links.design.kind, found.manifest).theme?.name ??
        loaded.defaults.theme;
  }
  return { design, theme: linked(records.theme, themeName) };
}

/**
 * The cached facts of `rows` (publications), reading texts and records of the uncached ones in
 * one statement each: a Map from publication id to `{ publicationId, documentId, kind,
 * createdAt, data, records }`.
 */
async function publicationFacts(tx, rows) {
  const out = new Map();
  const missing = [];
  for (const row of rows) {
    const hit = facts.get(row.publicationId);
    if (hit) out.set(row.publicationId, hit);
    else missing.push(row);
  }
  for (let at = 0; at < missing.length; at += MAX_DESIGN_BATCH) {
    const part = missing.slice(at, at + MAX_DESIGN_BATCH);
    const texts = await tx.designRecords.revisionTexts(
      part.map((row) => row.revisionId),
    );
    const records = await tx.designRecords.approvedRecords(
      part.map((row) => row.publicationId),
    );
    for (const row of part) {
      const value = deepFreeze({
        publicationId: row.publicationId,
        documentId: row.documentId,
        kind: row.kind,
        createdAt: row.createdAt,
        data: subjectData(row.kind, texts.get(row.revisionId)),
        records: records.get(row.publicationId) ?? null,
      });
      facts.set(row.publicationId, value);
      out.set(row.publicationId, value);
    }
  }
  return out;
}

/**
 * Every valid design publication (readable or not) with the tenant's chosen default documents:
 * `{ entries, current, chosen }`. `current` maps a document id to its current publication's
 * entry. No readability is decided here.
 */
async function designEntries(tx, tenantId) {
  if (!tx.designRecords) throw new StoreError("unavailable");
  const rows = await tx.designRecords.designPublications({
    limit: MAX_DESIGN_PUBLICATIONS,
  });
  if (rows.length > MAX_DESIGN_PUBLICATIONS)
    throw new StoreError("capacity-exceeded");
  const known = await publicationFacts(tx, rows);
  const entries = [];
  const current = new Map();
  for (const row of rows) {
    const fact = known.get(row.publicationId);
    if (!fact?.data) continue;
    const entry = {
      publicationId: row.publicationId,
      documentId: row.documentId,
      kind: row.kind,
      revisionId: row.revisionId,
      createdAt: row.createdAt,
      current: row.current,
      name: fact.data[NAME_KEY[row.kind]],
      version: fact.data.version,
      manifest: fact.data,
      records: fact.records,
      approved: {},
    };
    entries.push(entry);
    if (row.current) current.set(row.documentId, entry);
  }
  const chosen = tenantId
    ? await tx.designRecords.defaults(tenantId)
    : { theme: null, "story-template": null, "document-design": null };
  // A design's theme record applies to the theme its manifest reaches now (`designApproved`);
  // the default theme by name, readable or not: an unreadable default reaches no theme, so its
  // version is never used.
  const fallback = current.get(chosen.theme);
  const defaultTheme =
    fallback?.kind === "theme" && typeof fallback.name === "string"
      ? fallback.name
      : null;
  for (const entry of entries)
    entry.approved = designApproved(
      entry.kind,
      entry.manifest,
      entry.records,
      defaultTheme,
    );
  return { entries, current, chosen };
}

/** The loaded form of `readableEntries` (readable design publications) and `defaults`. */
function designIndexOf(entries, readableEntries, defaults) {
  const lists = {
    theme: [],
    "story-template": [],
    "document-design": [],
  };
  for (const entry of readableEntries) lists[entry.kind].push(entry);
  return {
    index: createDesignIndex({
      themes: lists.theme,
      storyDesigns: lists["story-template"],
      documentDesigns: lists["document-design"],
    }),
    defaults,
    entries,
    byPublication: new Map(entries.map((e) => [e.publicationId, e])),
  };
}

/**
 * `readable` memoised per transaction: each publication's `publication.read` decision is asked
 * at most once per transaction and reader function.
 */
const readMemo = new WeakMap();
function memoised(tx, readable) {
  let byReader = readMemo.get(tx);
  if (!byReader) readMemo.set(tx, (byReader = new WeakMap()));
  let decided = byReader.get(readable);
  if (!decided) byReader.set(readable, (decided = new Map()));
  return async (publicationId) => {
    if (!decided.has(publicationId))
      decided.set(publicationId, Boolean(await readable({ publicationId })));
    return decided.get(publicationId);
  };
}

/**
 * Production 2026-11-08 (chatty reads): the index `subjects` (`[{ kind, data }]`, stored kinds)
 * need, deciding readability only for the publications their resolution can visit: each
 * default document's current publication, every publication of each design name a subject (or
 * a default) names, every publication of each theme name a subject, a readable visited design
 * or a default names, and of those themes' parents, to the resolver's depth. The decisions are
 * memoised per transaction, so their number is bounded by the names the subjects reach and
 * their versions, never by the tenant's design publications. An unvisited publication is left
 * out of the index like an unreadable one, so nothing the reader may not read reaches it.
 */
export async function loadVisitedIndex(tx, { readable, tenantId, subjects }) {
  return visitedIndex(tx, await designEntries(tx, tenantId), {
    readable,
    subjects,
  });
}

/** The names of the default documents' current publications, each only when `may` reads it. */
async function readableDefaults({ current, chosen }, may) {
  const nameOf = async (kind) => {
    const entry = current.get(chosen[kind]);
    return entry &&
      entry.kind === kind &&
      typeof entry.name === "string" &&
      (await may(entry.publicationId))
      ? entry.name
      : null;
  };
  return {
    theme: await nameOf("theme"),
    storyDesign: await nameOf("story-template"),
    documentDesign: await nameOf("document-design"),
  };
}

/**
 * The index exactly `subjects` (`[{ kind, data, records, publicationId, view }]`, as
 * `resolveSubject` takes them) resolve with, over loaded `designs` (`designEntries`). Each
 * resolves as over every publication the reader may read, but readability is asked only for the
 * versions the rules choose, best candidate first (as story-templates.mjs `resolveTemplate`
 * does), so a design's or theme's number of releases adds no decisions for its readers. A
 * refused version costs one decision: someone who may read none is asked for each. (Every
 * decision reads that version's whole copy history: deciding all versions of a theme grew with
 * the square of its releases, until a reader's request passed its read budget.)
 *
 * A round resolves the subject with every version not refused yet and decides what it used: the
 * chosen version of each link and the version reported as `heldBack`. A refused one is left out
 * and the subject resolves again. A chosen version that is readable is also the choice among all
 * readable ones, because the rules take the first that fits in a fixed order. The index returned
 * holds only publications `readable` accepted, so nothing else reaches a result.
 */
async function chosenIndex(tx, designs, { readable, subjects }) {
  const may = memoised(tx, readable);
  const defaults = await readableDefaults(designs, may);
  const candidates = designIndexOf(designs.entries, designs.entries, defaults);
  const refused = new Set();
  const lists = new Map();
  /** The versions of `name` not refused yet, best first. */
  const publications = (kind, name) => {
    const key = `${kind}\u0000${name}`;
    if (!lists.has(key))
      lists.set(key, candidates.index.publications(kind, name));
    return lists.get(key).filter((entry) => !refused.has(entry.publicationId));
  };
  const open = { ...candidates, index: { publications } };
  const accepted = new Set();
  for (const { view = "live", ...subject } of subjects)
    for (let settled = false; !settled;) {
      settled = true;
      const used = resolveSubject(subject, open, { view, chainOnly: true });
      for (const link of used?.chain ?? []) {
        if (link.rule === "own" || link.rule === "base") continue;
        const ids = [link.publicationId];
        // The same-major rule reports the best version of all when its major is greater.
        if (link.heldBack !== null)
          ids.push(publications(link.kind, link.name)[0].publicationId);
        for (const id of ids)
          if (await may(id)) accepted.add(id);
          else {
            refused.add(id);
            settled = false;
          }
        // A farther link depends on this one: never decide a version only a refused one names.
        if (!settled) break;
      }
    }
  // In the store's order, not the order of acceptance: one subject never reorders another's ties.
  return designIndexOf(
    designs.entries,
    designs.entries.filter((entry) => accepted.has(entry.publicationId)),
    defaults,
  );
}

/** `loadVisitedIndex` over loaded `designEntries`. */
async function visitedIndex(
  tx,
  { entries, current, chosen },
  { readable, subjects },
) {
  const may = memoised(tx, readable);
  const byName = new Map();
  for (const entry of entries) {
    const key = `${entry.kind}\u0000${entry.name}`;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(entry);
  }
  const defaults = await readableDefaults({ current, chosen }, may);
  const readableEntries = new Map();
  const visited = new Set();
  /** The readable publications of `kind` named `name` (each decided once). */
  const visit = async (kind, name) => {
    if (typeof name !== "string") return [];
    const key = `${kind}\u0000${name}`;
    const out = [];
    for (const entry of byName.get(key) ?? []) {
      if (!(await may(entry.publicationId))) continue;
      readableEntries.set(entry.publicationId, entry);
      out.push(entry);
    }
    visited.add(key);
    return out;
  };
  const themes = new Set();
  const designs = new Set();
  if (defaults.theme) themes.add(defaults.theme);
  for (const subject of subjects) {
    const kind = RESOLVER_KIND[subject.kind];
    if (!kind) continue;
    const links = contentLinks(kind, subject.data);
    if (links.design)
      designs.add(`${links.design.kind}\u0000${links.design.name}`);
    else if (kind === "story" && defaults.storyDesign)
      designs.add(`story-template\u0000${defaults.storyDesign}`);
    else if (kind === "document" && defaults.documentDesign)
      designs.add(`document-design\u0000${defaults.documentDesign}`);
    if (links.theme) themes.add(links.theme.name);
  }
  for (const key of designs) {
    const [kind, name] = key.split("\u0000");
    for (const entry of await visit(kind, name)) {
      const link = contentLinks(kind, entry.manifest).theme;
      if (link) themes.add(link.name);
    }
  }
  // A stored theme chain is at most MAX_THEME_DEPTH deep; one level more names the theme the
  // resolver reports as too deep without reading it.
  let level = [...themes];
  for (let depth = 0; depth < MAX_THEME_DEPTH && level.length; depth++) {
    const next = [];
    for (const name of level) {
      if (visited.has(`theme\u0000${name}`)) continue;
      for (const entry of await visit("theme", name)) {
        const parent = contentLinks("theme", entry.manifest).theme;
        if (parent) next.push(parent.name);
      }
    }
    level = next;
  }
  return designIndexOf(entries, [...readableEntries.values()], defaults);
}

/**
 * Resolves one subject (`{ kind, data, records, publicationId }`, `kind` a stored kind,
 * `records` its as-approved records, or a previous publication's for an approval) against
 * `loaded` (`chosenIndex`, `loadVisitedIndex`): the resolver's result plus `defaults`, the defaults it used
 * (`story-template`, `document-design`, `theme`). Only the records of the links `data` reaches
 * now apply (`subjectApproved`). `chainOnly` leaves `effective` null (`resolveTheme`).
 */
export function resolveSubject(
  subject,
  loaded,
  { view = "live", chainOnly = false } = {},
) {
  const kind = RESOLVER_KIND[subject.kind];
  if (!kind) return null;
  const data = isObject(subject.data) ? { ...subject.data } : {};
  const used = [];
  if (
    kind === "story" &&
    !contentLinks(kind, data).design &&
    loaded.defaults.storyDesign
  ) {
    data.template = loaded.defaults.storyDesign;
    used.push("story-template");
  }
  if (
    kind === "document" &&
    !contentLinks(kind, data).design &&
    loaded.defaults.documentDesign
  ) {
    data.design = loaded.defaults.documentDesign;
    used.push("document-design");
  }
  const result = resolveTheme(
    {
      kind,
      data,
      approved: subjectApproved(
        subject.kind,
        data,
        subject.records ?? null,
        loaded,
        view,
      ),
      publicationId: subject.publicationId ?? null,
    },
    loaded.index,
    { defaultTheme: loaded.defaults.theme, view, chainOnly },
  );
  const themeLinked =
    contentLinks(kind, data).theme ??
    (result.design
      ? contentLinks(result.design.kind, result.design.manifest).theme
      : null);
  if (
    !themeLinked &&
    kind !== "theme" &&
    loaded.defaults.theme &&
    result.theme.name === loaded.defaults.theme
  )
    used.push("theme");
  return { ...result, defaults: used };
}

/** The most artwork pieces an effective theme lists (`EffectiveTheme.effective.artwork`). */
export const MAX_EFFECTIVE_ARTWORK = 200;

/**
 * DG-569: the order a `design/<slug>` picture resolves in. The artwork the design's own theme
 * chain sets (`own`, by slug) comes first, a null piece included (retired: nothing is drawn);
 * a slug it does not set takes the tenant default theme's piece (`fallback`); a slug neither
 * sets is the release's file, which the caller draws. Changing the default theme therefore
 * never takes a piece away from a design whose own theme sets it. At most `max` slugs: every
 * own one, then the default's in their order.
 */
export function artworkOverDefault(own, fallback, max = Infinity) {
  const mine = own && typeof own === "object" ? own : {};
  const out = { ...mine };
  let count = Object.keys(out).length;
  if (fallback && typeof fallback === "object")
    for (const [slug, piece] of Object.entries(fallback)) {
      if (Object.hasOwn(out, slug)) continue;
      if (count >= max) break;
      out[slug] = piece;
      count += 1;
    }
  return out;
}

/**
 * The contract form of a resolution (`EffectiveTheme` in schema/managed-api.v1.json): the
 * effective theme, its content-root CSS (`data-atlas-theme` and the inline custom properties
 * per scheme), the nearest theme, the design (without its manifest), the chain nearest first,
 * the problems and the defaults used.
 *
 * DG-569: `artworkFallback`, the tenant default theme's effective artwork, fills the slugs the
 * resolved chain does not set (`artworkOverDefault`), so a reader drawing only this answer (the
 * render page of a story PDF, which cannot read the design state) draws what the screen draws.
 */
export function presentResolution(resolution, { artworkFallback = null } = {}) {
  const { manifest: _manifest, ...design } = resolution.design ?? {};
  const effective = artworkFallback
    ? {
        ...resolution.effective,
        artwork: artworkOverDefault(
          resolution.effective?.artwork,
          artworkFallback,
          MAX_EFFECTIVE_ARTWORK,
        ),
      }
    : resolution.effective;
  return {
    theme: { ...resolution.theme },
    design: resolution.design ? design : null,
    chain: resolution.chain.map((link) => ({ ...link })),
    problems: resolution.problems.map((p) => ({ ...p })),
    defaults: [...resolution.defaults],
    effective,
    root: emitThemeRoot(effective),
  };
}

/**
 * Resolves the publications `publicationIds` (any kind that resolves a theme; at most
 * `MAX_RESOLUTION_BATCH`) for a caller who may read them (the caller checks each subject's own
 * `publication.read`; `readable` decides the design layers). `view` `live` follows the
 * same-major rule from each publication's as-approved record; `as-approved` resolves exactly
 * the recorded versions. Returns a Map from publication id to the resolution
 * (`resolveSubject`); an unknown publication, a deleted document or a kind without a theme is
 * absent.
 */
export async function resolvePublications(
  tx,
  { publicationIds, view = "live", readable, tenantId },
) {
  if (
    !Array.isArray(publicationIds) ||
    publicationIds.length > MAX_RESOLUTION_BATCH ||
    !["live", "as-approved"].includes(view)
  )
    throw new StoreError("invalid-input");
  if (!tx.designRecords) throw new StoreError("unavailable");
  const out = new Map();
  if (!publicationIds.length) return out;
  const rows = (await tx.designRecords.publications(publicationIds)).filter(
    (row) => row.live && RESOLVER_KIND[row.kind],
  );
  const known = await publicationFacts(tx, rows);
  const subjects = rows.map((row) => {
    const fact = known.get(row.publicationId);
    return {
      kind: row.kind,
      data: fact?.data ?? null,
      records: fact?.records ?? null,
      publicationId: row.publicationId,
      view,
    };
  });
  const loaded = await chosenIndex(tx, await designEntries(tx, tenantId), {
    readable,
    subjects,
  });
  for (const subject of subjects)
    out.set(subject.publicationId, resolveSubject(subject, loaded, { view }));
  return out;
}

/** The as-approved records of the publication before `number` of `documentId` (or none). */
export async function previousRecords(tx, documentId, number) {
  if (!Number.isSafeInteger(number) || number <= 1) return null;
  const previous = await tx.presentationTemplates.previousPublication(
    documentId,
    number,
  );
  if (!previous) return null;
  return (
    (await tx.designRecords.approvedRecords([previous.publicationId])).get(
      previous.publicationId,
    ) ?? null
  );
}

/**
 * In an approval's own transaction (the seal triggers refuse any later write), records what
 * the approved `text` of stored kind `kind` resolves for the approver (`readable`, their
 * publication.read), live, following the same majors as the document's previous publication
 * recorded: the document design of a document (document_publication_designs), the default
 * story design of a story that names no `template:` (story_publication_templates, so its live
 * view holds that design's major as a named template's does; `recordStoryTemplate` records a
 * named one), and the theme every theme-resolving kind reaches (content_theme_publications: a
 * theme records its parent). Nothing is recorded for base, for an unreadable or missing link,
 * or for a link to the document itself. Readability is decided only for the versions the
 * subject's resolution chooses (`chosenIndex`). Returns `{ design, theme }` (and `template` when
 * a default story design was recorded), each the row written or null.
 *
 * Cache: whatever this transaction cached of `publicationId` is dropped when the call ends
 * (`forgetPublication`), written or not. Every other cached fact is of a publication whose
 * approval committed before this transaction read it (a transaction sees no other's
 * uncommitted rows), and its revision and records can no longer change. If this transaction
 * rolls back, a fact it cached of its own publication after this call names an id no
 * committed row has, so no later read reaches it.
 */
export async function recordApprovalDesigns(
  tx,
  { kind, publicationId, documentId, number, text, readable, tenantId },
) {
  try {
    return await recordDesigns(tx, {
      kind,
      publicationId,
      documentId,
      number,
      text,
      readable,
      tenantId,
    });
  } finally {
    forgetPublication(publicationId);
  }
}

async function recordDesigns(
  tx,
  { kind, publicationId, documentId, number, text, readable, tenantId },
) {
  const none = { design: null, theme: null };
  if (!RESOLVER_KIND[kind] || !tx.designRecords) return none;
  const records = await previousRecords(tx, documentId, number);
  const data = subjectData(kind, text);
  const subject = { kind, data, records, publicationId };
  const loaded = await chosenIndex(tx, await designEntries(tx, tenantId), {
    readable,
    subjects: [subject],
  });
  const resolution = resolveSubject(subject, loaded, { view: "live" });
  if (!resolution) return none;
  const out = { ...none };
  const designLink = resolution.chain.find(
    (link) => link.layer === "design" && link.rule !== "own",
  );
  if (kind === "doc" && designLink?.publicationId) {
    const entry = loaded.byPublication.get(designLink.publicationId);
    if (entry && entry.documentId !== documentId) {
      out.design = {
        publicationId,
        documentId,
        designDocumentId: entry.documentId,
        designPublicationId: entry.publicationId,
        name: entry.name,
        version: entry.version,
        pinned: designLink.rule === "pin",
      };
      await tx.designRecords.recordDocumentDesign(out.design);
    }
  }
  // A story naming no template follows the default story design (resolveSubject); record the
  // version it resolved, so its live view keeps that major until the story is approved again.
  if (
    kind === "story" &&
    resolution.defaults.includes("story-template") &&
    designLink?.publicationId &&
    tx.presentationTemplates?.recordStoryTemplate
  ) {
    const entry = loaded.byPublication.get(designLink.publicationId);
    if (entry && entry.documentId !== documentId) {
      out.template = {
        publicationId,
        documentId,
        templateDocumentId: entry.documentId,
        templatePublicationId: entry.publicationId,
        name: entry.name,
        version: entry.version,
        pinned: false,
      };
      await tx.presentationTemplates.recordStoryTemplate(out.template);
    }
  }
  const themeLink = resolution.chain.find((link) =>
    kind === "theme"
      ? link.layer === "parent"
      : link.layer === "theme" && link.kind === "theme",
  );
  if (themeLink?.publicationId) {
    const entry = loaded.byPublication.get(themeLink.publicationId);
    if (entry && entry.documentId !== documentId) {
      out.theme = {
        publicationId,
        documentId,
        themeDocumentId: entry.documentId,
        themePublicationId: entry.publicationId,
        name: entry.name,
        version: entry.version,
        pinned: themeLink.rule === "pin",
      };
      await tx.designRecords.recordTheme(out.theme);
    }
  }
  return out;
}

/**
 * The effective manifests a design approval compares (concept §3.5, bump on the effective
 * manifest): `{ previous, next, entries }`. `previous` is the document's current publication
 * resolved as approved (null for a first publication), `next` the submitted `manifest`
 * resolved live under the majors the previous publication recorded (for the links it still
 * names). Both resolve over the approver's readable designs (`readable`, decided only for
 * the versions the two chains choose), so a refusal's reasons never draw on a layer the
 * approver may not read. `entries` are every valid design publication, readable or not (the
 * name check).
 */
export async function effectivePair(
  tx,
  { kind, documentId, manifest, readable, tenantId },
) {
  const designs = await designEntries(tx, tenantId);
  const own = documentId
    ? designs.entries.find(
        (entry) => entry.documentId === documentId && entry.current,
      )
    : null;
  const previous = own
    ? {
        kind,
        data: own.manifest,
        records: own.records,
        publicationId: own.publicationId,
        view: "as-approved",
      }
    : null;
  // `next` resolves under the records of the current publication, each only while the
  // submitted manifest still links what it was recorded for.
  const next = {
    kind,
    data: manifest,
    records: own?.records ?? null,
    publicationId: null,
    view: "live",
  };
  const loaded = await chosenIndex(tx, designs, {
    readable,
    subjects: previous ? [previous, next] : [next],
  });
  const resolve = (subject) =>
    effectiveManifest(
      kind,
      subject.data,
      resolveSubject(subject, loaded, { view: subject.view }).effective,
    );
  return {
    previous: previous ? resolve(previous) : null,
    previousVersion: own?.version ?? null,
    previousName: own?.name ?? null,
    next: resolve(next),
    entries: loaded.entries,
  };
}

/** DG-326: the name and version a design's or theme's stored `text` declares, or null. */
export function designIdentity(kind, text) {
  const data = subjectData(kind, text);
  if (!data || !NAME_KEY[kind]) return null;
  const name = data[NAME_KEY[kind]];
  return typeof name === "string" && typeof data.version === "string"
    ? { name, version: data.version }
    : null;
}

/** DG-326: the tenant's design publications, for `impactIndexes` and `followerIndex`. */
export const loadDesignEntries = designEntries;

/**
 * DG-326: the index `subjects` (with their `records`) resolve with, live, over already loaded
 * `designs`.
 */
export function followerIndex(tx, designs, { readable, subjects }) {
  return chosenIndex(tx, designs, { readable, subjects });
}

/** The as-approved records' key of a design kind's link. */
const RECORD_KEY = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
});

/** DG-326: `records` without the record of the link to a design of `kind`. */
export function withoutRecord(records, kind) {
  if (!records) return null;
  const { [RECORD_KEY[kind]]: _dropped, ...rest } = records;
  return rest;
}

/**
 * The publication id of a proposal's text in `impactIndexes`: it has no publication yet, so its
 * entry is named by this, and its text is never read through it.
 */
const PROPOSED_PUBLICATION = "proposed";

/**
 * DG-326: the three indexes an impact report resolves one proposal's followers under:
 * - `current`, the tenant's designs as they are;
 * - `proposed`, as if `manifest` (of design document `documentId`, resolver kind `kind`) were
 *   published as its next version, under the records of its current publication, as
 *   `effectivePair` resolves it;
 * - `followed`, `proposed` with every design's as-approved record of this design's name left
 *   out, which draws what a follower held back on the old major becomes once it moves.
 * `subjects` carry their `records`; each index is for resolving them live, `followed` without
 * their record of this design's kind (`withoutRecord`). Readability is decided as in any
 * resolution: only for the versions chosen (`chosenIndex`), memoised.
 * Also returns the design's current entry, `own` (null before its first publication), and its
 * entry as proposed, `next`.
 */
export async function impactIndexes(
  tx,
  designs,
  { kind, documentId, manifest, readable, subjects },
) {
  const own = designs.current.get(documentId) ?? null;
  const fallback = designs.current.get(designs.chosen.theme);
  const defaultTheme =
    fallback?.kind === "theme" && typeof fallback.name === "string"
      ? fallback.name
      : null;
  const next = {
    publicationId: PROPOSED_PUBLICATION,
    documentId,
    kind,
    revisionId: null,
    createdAt: new Date().toISOString(),
    current: true,
    name: manifest[NAME_KEY[kind]],
    version: manifest.version,
    manifest,
    records: own?.records ?? null,
    approved: designApproved(
      kind,
      manifest,
      own?.records ?? null,
      defaultTheme,
    ),
  };
  const replaced = (entries) => [
    ...entries.map((entry) =>
      entry === own ? { ...entry, current: false } : entry,
    ),
    next,
  ];
  const proposedDesigns = {
    entries: replaced(designs.entries),
    current: new Map(designs.current).set(documentId, next),
    chosen: designs.chosen,
  };
  // A link to this design's name: a design's theme is its manifest's, else the default theme.
  const isLink = (entry) => {
    const link = contentLinks(entry.kind, entry.manifest);
    if (kind !== "theme") return false;
    return (
      (link.theme?.name ?? (entry.kind === "theme" ? null : defaultTheme)) ===
      next.name
    );
  };
  const followedEntries = proposedDesigns.entries.map((entry) =>
    isLink(entry) ? { ...entry, approved: {} } : entry,
  );
  const followedDesigns = {
    entries: followedEntries,
    current: new Map(
      followedEntries.filter((e) => e.current).map((e) => [e.documentId, e]),
    ),
    chosen: designs.chosen,
  };
  // One reader for the three, so each publication's decision is asked once.
  const may = async ({ publicationId }) =>
    publicationId === PROPOSED_PUBLICATION || readable({ publicationId });
  const proposal = { kind, data: manifest, records: own?.records ?? null };
  return {
    own,
    next,
    current: await chosenIndex(tx, designs, {
      readable: may,
      subjects: own
        ? [...subjects, { ...proposal, data: own.manifest }]
        : subjects,
    }),
    proposed: await chosenIndex(tx, proposedDesigns, {
      readable: may,
      subjects: [...subjects, proposal],
    }),
    followed: await chosenIndex(tx, followedDesigns, {
      readable: may,
      subjects: subjects.map((subject) => ({
        ...subject,
        records: withoutRecord(subject.records, kind),
      })),
    }),
  };
}

/** What a theme or document design version reason is about, by its path, in plain words. */
const DESIGN_REASON_SUBJECTS = Object.freeze([
  [/^\/effective\/(light|dark)\/tokens(\/|$)/, "a base token"],
  [/^\/effective\/(light|dark)\/roles(\/|$)/, "a theme role"],
  [/^\/effective\/artwork(\/|$)/, "an artwork piece"],
  [/^\/effective\/fonts(\/|$)/, "the fonts"],
  [/^\/effective\/logos(\/|$)/, "the logos"],
  [/^\/zones(\/|$)/, "a zone"],
  [/^\/family$/, "the layout family"],
  [/^\/contents$/, "the contents page"],
  [/^\/design$/, "the name"],
  [/^\/theme(-version)?$/, "the theme name or the theme it follows"],
  [/^\/label$/, "the label"],
  [/^\/description$/, "the description"],
]);
const RANK = Object.freeze({ patch: 1, minor: 2, major: 3 });
const VERBS = Object.freeze({
  major: "removes or narrows",
  minor: "adds or widens",
  patch: "changes",
});
function designRefusalSentences(check, { previousVersion, version, what }) {
  return check.problems.map((problem) => {
    if (problem.code !== "version-bump-too-small")
      return `Version ${version} must be greater than version ${previousVersion} of this ${what}.`;
    const why = [
      ...new Set(
        check.reasons
          .filter((reason) => RANK[reason.bump] > RANK[check.declared])
          .map((reason) => {
            const subject =
              DESIGN_REASON_SUBJECTS.find(([pattern]) =>
                pattern.test(reason.path ?? ""),
              )?.[1] ?? `a part of the ${what}`;
            return `This version ${VERBS[reason.bump] ?? "changes"} ${subject}.`;
          }),
      ),
    ];
    return `Version ${version} is a ${check.declared} release after ${previousVersion}, but the change needs a ${check.required} release. ${why.join(" ")}`.trim();
  });
}

/**
 * DG-321 D2 (concept §3.5): the version rules of approving `text` (a submitted theme or
 * document design revision) as the next publication of document `documentId` (null for a
 * document the approval creates), on effective manifests (`checkDesignPublication`). Takes the
 * name's lock first. Refuses `template-version-refused` (with `reasons`, plain sentences that
 * name versions only) when the manifest is not valid, another live document already publishes
 * the name, the name differs from the document's current publication, or the step is too
 * small. Returns `{ name, version, previousVersion, declared }`.
 */
export async function checkDesignApproval(
  tx,
  { kind, documentId, text, readable, tenantId },
) {
  const what = kind === "theme" ? "theme" : "document design";
  const refuse = (reasons) => {
    throw Object.assign(new StoreError("template-version-refused"), {
      reasons: reasons.slice(0, 20),
    });
  };
  const manifest = subjectData(kind, text);
  if (!manifest)
    refuse([
      `The ${what} is not valid. Fix its diagnostics, save it and propose it again.`,
    ]);
  const name = manifest[NAME_KEY[kind]];
  await tx.designRecords.lockName(kind, name);
  const pair = await effectivePair(tx, {
    kind,
    documentId,
    manifest,
    readable,
    tenantId,
  });
  if (
    pair.entries.some(
      (entry) =>
        entry.kind === kind &&
        entry.name === name &&
        entry.documentId !== documentId,
    )
  )
    refuse([
      `Another ${what} document already publishes this name. Choose another name, or propose the change to that document.`,
    ]);
  if (pair.previousName !== null && pair.previousName !== name)
    refuse([
      `This document publishes its ${what} under another name; a new version cannot rename it. Keep the name, or publish the new name from a new ${what} document.`,
    ]);
  const result = checkDesignPublication(kind, pair.previous, pair.next);
  if (!result.ok)
    refuse(
      designRefusalSentences(result, {
        previousVersion: pair.previousVersion,
        version: manifest.version,
        what,
      }),
    );
  return {
    name,
    version: manifest.version,
    previousVersion: pair.previousVersion,
    declared: result.declared,
  };
}
