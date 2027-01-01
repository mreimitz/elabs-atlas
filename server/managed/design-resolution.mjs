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
 * per design and theme package publication an answer rests on (design-decisions.mjs: the default
 * documents, the versions the subjects resolve to, what holds them back, and the unreadable ones
 * passed over), never per version of a name or per design publication of the tenant. A
 * publication, its revision and its as-approved records are
 * immutable once its approval commits, so what was read of one is cached by publication id
 * (bounded); only readability and the follow rule are evaluated per call. The one exception is
 * the publication an approval is writing: its records are written in its own transaction after
 * the publication row, so `recordApprovalDesigns` drops whatever that transaction cached of it
 * (`forgetPublication`), and a later read loads it with its records.
 *
 * Permissions: `readable` is the caller's `publication.read` decision (story-templates.mjs
 * `publicationReader`). A design publication the caller may not read is dropped before an answer
 * is given, so its values never reach an effective theme: the link falls back as the resolver
 * says (a theme to its parent or base, a design contributes nothing) with a problem that names
 * only what the subject's own text names.
 *
 * Defaults (concept §2.4): the newest design_defaults row of each kind whose document is live
 * and lies in the Design area, or is the release story design awaiting its move there (DG-682,
 * repositories/design-records.mjs `countingDefaults`), and has a publication the caller may read. A story without `template:` uses the default story
 * design, a document without `design:` the default document design, and everything without a
 * theme the default theme; `defaults` in the result names which defaults were used.
 *
 * Exports
 * - `RESOLVER_KIND` the resolver's subject kind of each stored kind.
 * - `subjectData(kind, text)` the front matter (content) or manifest (design kinds) of a text.
 * - `loadVisitedIndex(tx, { readable, tenantId, subjects })` what resolving `subjects` needs:
 *   the versions not yet decided, the defaults, and the reader's decisions.
 * - `resolveSubject(subject, loaded, { view })` one subject against it (async: it decides the
 *   versions the answer rests on).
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
 * - `loadDesignEntries`, `followerIndex`, `withProposedDesigns`, `impactIndexes` the designs as
 *   they are and as a proposal (a theme package's: several designs at once) would leave them.
 * - `checkDesignApproval(tx, {...})` the version rules of a theme or document design approval.
 * - `clearDesignResolutionCache()` for tests.
 */
import {
  CHOICE_KEY,
  contentLinks,
  createDesignIndex,
  effectiveManifest,
  folderStep,
  followsFolder,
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
import { lru } from "./lru.mjs";
import { checkDesignPublication } from "./design-versions.mjs";
import { createDecisions } from "./design-decisions.mjs";
import { MAX_EFFECTIVE_ARTWORK_PIECES } from "../../src/spec/theme-artwork-rules.mjs";
import {
  forgetPackagePublication,
  loadPackageEntries,
  packageMembers,
} from "./design-packages.mjs";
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

const facts = lru(CACHE_ENTRIES);

/** Drops the cached publication facts (tests). */
export function clearDesignResolutionCache() {
  facts.clear();
  forgetPackagePublication();
}

/**
 * Drops the cached facts of publication `publicationId`: the publication an approval is
 * writing, whose as-approved records the approval's transaction writes after the publication
 * row (a read before them would cache "no record"). DG-547: also a theme package's.
 */
export function forgetPublication(publicationId) {
  facts.delete(publicationId);
  forgetPackagePublication(publicationId);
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
function subjectApproved(kind, data, records, loaded, view, used) {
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
  // Only a theme record needs the theme's name, and of the choice only the publication.
  if (links.design && records.theme) {
    const found = selectPublication(
      loaded.index.publications(links.design.kind, links.design.name),
      { pin: links.design.pin, approved: design, view },
    ).publication;
    if (found) used.add(found.publicationId);
    if (found)
      themeName =
        contentLinks(links.design.kind, found.manifest).theme?.name ??
        loaded.defaults.theme;
  }
  // DG-547: the package version the approval recorded (content_package_publications), read
  // before the legacy records; the resolver uses it only while the design is in that package,
  // and the legacy records still apply to everything else.
  return {
    design,
    theme: linked(records.theme, themeName),
    package: records.package
      ? { name: records.package.name, version: records.package.version }
      : null,
  };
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
 * `{ entries, current, chosen, packages }`. `current` maps a document id to its current
 * publication's entry; `packages` (DG-547) every theme package publication with the member
 * publications it froze (design-packages.mjs `loadPackageEntries`), none before migration 138
 * or when a test double has no package reads. No readability is decided here.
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
  const packages = await loadPackageEntries(tx, MAX_DESIGN_PUBLICATIONS);
  return { entries, current, chosen, packages };
}

/**
 * Production 2026-11-08 (chatty reads): what resolving `subjects` (`[{ kind, data }]`, stored
 * kinds) needs: `{ index, defaults, entries, packages, byPublication, decisions }`. Here only each
 * default document's current publication is decided. DG-547: `index`, `entries` and `packages`
 * hold every version, decided or not, so nothing may be read from them for an answer except
 * through `resolveSubject`, which decides what its answer rests on (`decisions`,
 * design-decisions.mjs). A subject may not be resolved against it unless it was in `subjects`:
 * `packages` holds only the theme package versions that hold a design they reach.
 */
export async function loadVisitedIndex(tx, { readable, tenantId, subjects }) {
  return visitedIndex(tx, await designEntries(tx, tenantId), {
    readable,
    subjects,
  });
}

/** `loadVisitedIndex` over loaded `designEntries`. */
async function visitedIndex(
  tx,
  { entries, current, chosen, packages = [] },
  { readable, subjects },
) {
  // DG-611: the current publication of every package a subject's nearest folder names. What a
  // reader of a following subject may read through it is decided per package (`scoped`), never
  // for the whole batch: another subject's own choice gains nothing from it.
  const folderSystems = currentPackages(packages, subjects);
  const decisions = createDecisions(tx, readable);
  const nameOf = async (kind) => {
    const entry = current.get(chosen[kind]);
    return entry &&
      entry.kind === kind &&
      typeof entry.name === "string" &&
      (await decisions.may(entry.publicationId))
      ? entry.name
      : null;
  };
  const defaults = {
    theme: await nameOf("theme"),
    storyDesign: await nameOf("story-template"),
    documentDesign: await nameOf("document-design"),
  };
  // DG-547: the designs the subjects name (or are themselves), whose theme packages are needed.
  const designs = new Set();
  for (const subject of subjects) {
    const kind = RESOLVER_KIND[subject.kind];
    if (!kind) continue;
    if (kind === "story-template" || kind === "document-design")
      designs.add(`${kind}\u0000${subject.data?.[NAME_KEY[kind]]}`);
    const { design } = contentLinks(
      kind,
      folderStep(
        kind,
        subject.data,
        folderSystems.get(subject.folder?.packageId) ?? null,
      ).data,
    );
    if (design) designs.add(`${design.kind}\u0000${design.name}`);
    else if (kind === "story" && defaults.storyDesign)
      designs.add(`story-template\u0000${defaults.storyDesign}`);
    else if (kind === "document" && defaults.documentDesign)
      designs.add(`document-design\u0000${defaults.documentDesign}`);
  }
  const reached = packages.filter(
    (entry) =>
      entry.members.some((m) => designs.has(`${m.kind}\u0000${m.name}`)) ||
      // DG-611: a diagram following a folder reaches the package's theme by name only.
      [...folderSystems.values()].some((f) => f.name === entry.name),
  );
  const of = (kind) => entries.filter((entry) => entry.kind === kind);
  const indexOver = (excluded) =>
    createDesignIndex({
      themes: of("theme"),
      storyDesigns: of("story-template"),
      documentDesigns: of("document-design"),
      packages: reached,
      excluded,
    });
  // DG-611: one `{ decisions, index }` per folder package, made when a subject first follows it.
  const scopes = new Map();
  const scoped = (packageId) => {
    const system = folderSystems.get(packageId);
    if (!system) return null;
    let scope = scopes.get(packageId);
    if (!scope) {
      const own = createDecisions(
        tx,
        grantedReader(readable, folderGrants(system)),
      );
      scope = { decisions: own, index: indexOver(own.excluded) };
      scopes.set(packageId, scope);
    }
    return scope;
  };
  return {
    index: indexOver(decisions.excluded),
    defaults,
    entries,
    packages: reached,
    byPublication: new Map(entries.map((e) => [e.publicationId, e])),
    decisions,
    folderSystems,
    scoped,
  };
}

/**
 * DG-611: the current publication of each package document a subject's nearest folder names
 * (`subject.folder.packageId`): a Map from package document ID to `{ documentId, publicationId,
 * name, members }`. The nearest walk (folder-design-systems.mjs `nearest`) already passes over
 * a package with no current publication, as one in the Trash, so its folders follow the next
 * folder up; a package absent here all the same (its publication not a valid package, or
 * unpublished between the two reads) leaves its subjects on the workspace default.
 */
function currentPackages(packages, subjects) {
  const wanted = new Set(
    subjects.map((s) => s.folder?.packageId).filter((id) => id),
  );
  const out = new Map();
  if (!wanted.size) return out;
  for (const entry of packages)
    if (entry.current && wanted.has(entry.documentId))
      out.set(entry.documentId, {
        documentId: entry.documentId,
        publicationId: entry.publicationId,
        name: entry.name,
        members: entry.members,
      });
  return out;
}

/**
 * DG-611 (RS-50 output 2026-12-19 §2: readers of an asset read the resolved values of its design
 * system): the publications a reader of a subject that follows `system` may read through it, the
 * folder package's current publication and the member publications it froze. Only subjects the
 * caller has already authorized carry a `folder` (resolvePublications: the caller checks each
 * subject's `publication.read`), and only a subject whose step is that folder resolves with it
 * (`resolveSubject`, `loaded.scoped`), so this grants nothing past what that subject draws with.
 */
function folderGrants(system) {
  const out = new Set([system.publicationId]);
  for (const m of system.members) out.add(m.publicationId);
  return out;
}

const grantedReaders = new WeakMap();
/** `readable` that also answers true for every publication of `granted` (memoised per reader). */
function grantedReader(readable, granted) {
  let byGrant = grantedReaders.get(readable);
  if (!byGrant) grantedReaders.set(readable, (byGrant = new Map()));
  const key = [...granted].sort().join(",");
  let reader = byGrant.get(key);
  if (!reader) {
    reader = async (p) => granted.has(p?.publicationId) || readable(p);
    byGrant.set(key, reader);
  }
  return reader;
}

/**
 * DG-611: the step a subject's design comes from and its front matter for that step: `{ step,
 * data, folder }` (`folderStep`). As approved, content that follows keeps the design its
 * approval recorded (owner 2026-12-19: a later change of folder or design system never changes
 * approved content silently), so a folder-aware subject (one that carries `folder`, set or
 * null) with a recorded design of its kind resolves that name, step `as-approved`.
 */
function subjectStep(kind, data, subject, loaded, view) {
  const system = loaded.folderSystems?.get(subject.folder?.packageId) ?? null;
  const key = CHOICE_KEY[kind];
  if (
    view === "as-approved" &&
    key &&
    subject.folder !== undefined &&
    followsFolder(kind, data)
  ) {
    const record =
      kind === "story"
        ? subject.records?.template
        : kind === "document"
          ? subject.records?.design
          : subject.records?.theme;
    if (typeof record?.name === "string")
      return {
        step: "as-approved",
        data: { ...data, [key]: record.name },
        folder: null,
      };
  }
  const found = folderStep(kind, data, system);
  return {
    ...found,
    folder:
      found.step === "folder"
        ? {
            folderId: subject.folder.folderId,
            packageId: system.documentId,
            name: system.name,
          }
        : null,
  };
}

/**
 * Resolves one subject (`{ kind, data, records, publicationId }`, `kind` a stored kind,
 * `records` its as-approved records, or a previous publication's for an approval) against
 * `loaded` (`loadVisitedIndex`): the resolver's result plus `defaults`, the defaults it used
 * (`story-template`, `document-design`, `theme`). Only the records of the links `data` reaches
 * now apply (`subjectApproved`). Async: the reader decides each version the answer rests on, and
 * an unreadable one is as if it did not exist.
 */
export async function resolveSubject(subject, loaded, { view = "live" } = {}) {
  const kind = RESOLVER_KIND[subject.kind];
  if (!kind) return null;
  // DG-611: the asset's own choice, else the nearest folder's design system, else the defaults.
  const step = subjectStep(
    kind,
    isObject(subject.data) ? subject.data : {},
    subject,
    loaded,
    view,
  );
  // DG-611: a subject that follows a folder resolves in that folder package's scope, so the grant
  // reaches it alone.
  const scope = (step.folder && loaded.scoped?.(step.folder.packageId)) || {
    decisions: loaded.decisions,
    index: loaded.index,
  };
  const at = { ...loaded, ...scope };
  const data = { ...step.data };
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
  const result = await at.decisions.settle((rests) =>
    resolveTheme(
      {
        kind,
        data,
        approved: subjectApproved(
          subject.kind,
          data,
          subject.records ?? null,
          at,
          view,
          rests,
        ),
        publicationId: subject.publicationId ?? null,
      },
      at.index,
      {
        defaultTheme: loaded.defaults.theme,
        view,
        used: rests,
        folder: step.folder,
      },
    ),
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
  return {
    ...result,
    defaults: used,
    ...(CHOICE_KEY[kind]
      ? {
          source: {
            step: step.step,
            folderId: step.folder?.folderId ?? null,
            packageId: step.folder?.packageId ?? null,
          },
        }
      : {}),
  };
}

/** The most artwork pieces an effective theme lists (`EffectiveTheme.effective.artwork`). */
export const MAX_EFFECTIVE_ARTWORK = MAX_EFFECTIVE_ARTWORK_PIECES;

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
 * per scheme), the nearest theme, the design (without its manifest), the theme package version
 * the design resolved through (DG-547; null for none), the chain nearest first, the problems and
 * the defaults used.
 *
 * DG-569: `artworkFallback`, the tenant default theme's effective artwork, fills the slugs the
 * resolved chain does not set (`artworkOverDefault`), so a reader drawing only this answer (the
 * render page of a story PDF, which cannot read the design state) draws what the screen draws.
 *
 * It hides nothing (`source` keeps the raw folder and package ids), so it must not be given a
 * subject that carries a folder for an answer to a caller.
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
    package: resolution.package ? { ...resolution.package } : null,
    chain: resolution.chain.map((link) => ({ ...link })),
    problems: resolution.problems.map((p) => ({ ...p })),
    defaults: [...resolution.defaults],
    // DG-611: which step the design came from (content kinds only).
    ...(resolution.source ? { source: { ...resolution.source } } : {}),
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
  const folders = await nearestFolders(tx, rows);
  const subjectOf = (row) => {
    const fact = known.get(row.publicationId);
    return {
      kind: row.kind,
      data: fact?.data ?? null,
      records: fact?.records ?? null,
      publicationId: row.publicationId,
      ...folderOf(folders, row),
    };
  };
  const loaded = await loadVisitedIndex(tx, {
    readable,
    tenantId,
    subjects: rows.map(subjectOf),
  });
  for (const row of rows)
    out.set(
      row.publicationId,
      await resolveSubject(subjectOf(row), loaded, { view }),
    );
  return out;
}

/**
 * DG-611: the nearest folder design system of each content row's document (`{ documentId,
 * kind }`; a design or a theme has none): a Map from document ID to `{ folderId, packageId }`,
 * or null when the store has no folder design systems (a test double, an older schema).
 */
export async function nearestFolders(tx, rows) {
  if (typeof tx.folderDesignSystems?.forDocuments !== "function") return null;
  const ids = [
    ...new Set(
      rows
        .filter((row) => CHOICE_KEY[RESOLVER_KIND[row.kind]])
        .map((row) => row.documentId),
    ),
  ];
  return ids.length ? tx.folderDesignSystems.forDocuments(ids) : new Map();
}

/**
 * DG-611: `{ folder }` for a subject of `row` (`subject.folder`, read by `resolveSubject`):
 * `{ folderId, packageId }` of its nearest folder design system, null when none (the subject
 * is folder-aware and follows the default), or nothing when `folders` is null.
 */
export function folderOf(folders, row) {
  if (folders === null || !CHOICE_KEY[RESOLVER_KIND[row.kind]]) return {};
  const found = folders.get(row.documentId);
  return {
    folder: found
      ? { folderId: found.folderId, packageId: found.packageId }
      : null,
  };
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
 * or for a link to the document itself. Readability is decided only for what the subject's
 * resolution rests on (`resolveSubject`). DG-547: a story or document whose design resolved
 * through a theme package also records that package version (content_package_publications).
 * Returns `{ design, theme }` (and `template` when a default story design was recorded,
 * `package` when a package version was), each the row written or null. `packageVersion`
 * (`{ documentId, manifest }`, DG-547) is the theme package version the same transaction is
 * about to publish: a changed design records the theme that version gives it.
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
  {
    kind,
    publicationId,
    documentId,
    number,
    text,
    readable,
    tenantId,
    packageVersion = null,
  },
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
      packageVersion,
    });
  } finally {
    forgetPublication(publicationId);
  }
}

async function recordDesigns(
  tx,
  {
    kind,
    publicationId,
    documentId,
    number,
    text,
    readable,
    tenantId,
    packageVersion,
  },
) {
  const none = { design: null, theme: null };
  if (!RESOLVER_KIND[kind] || !tx.designRecords) return none;
  const records = await previousRecords(tx, documentId, number);
  const data = subjectData(kind, text);
  const designs = await designEntries(tx, tenantId);
  // DG-611: the approval records what the content draws now, its nearest folder's design system
  // included; the records themselves are as before.
  const folder = folderOf(await nearestFolders(tx, [{ documentId, kind }]), {
    documentId,
    kind,
  });
  const loaded = await visitedIndex(
    tx,
    packageVersion ? withProposedDesigns(designs, [], packageVersion) : designs,
    {
      readable: packageVersion ? proposedReader(readable) : readable,
      subjects: [{ kind, data, ...folder }],
    },
  );
  const resolution = await resolveSubject(
    {
      kind,
      data,
      records,
      publicationId,
      ...folder,
    },
    loaded,
    { view: "live" },
  );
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
    (resolution.defaults.includes("story-template") ||
      resolution.source?.step === "folder") &&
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
  // DG-547: the theme package version the design resolved through, so the as-approved view
  // resolves exactly that version and the live view follows its package major.
  if (
    resolution.package?.publicationId &&
    typeof tx.designRecords.recordPackage === "function"
  ) {
    const entry = loaded.packages.find(
      (p) => p.publicationId === resolution.package.publicationId,
    );
    if (entry && entry.documentId !== documentId) {
      out.package = {
        publicationId,
        documentId,
        packageDocumentId: entry.documentId,
        packagePublicationId: entry.publicationId,
        name: entry.name,
        version: entry.version,
        pinned: resolution.package.rule === "pin",
      };
      await tx.designRecords.recordPackage(out.package);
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
 * what the two answers rest on), so a refusal's reasons never draw on a layer the
 * approver may not read. `entries` are every valid design publication, readable or not (the
 * name check). DG-547: `proposed` are the other designs the same theme package proposes
 * (`[{ kind, documentId, manifest }]`), which `next` resolves over as if already published, as
 * the package's approval publishes them first; `packageVersion` (`{ documentId, manifest }`)
 * the package version proposed, whose theme `next` then takes as new content on it would;
 * `designs` the entries when already loaded. The `previous` of a design its package already
 * published is what that package version draws, not the theme its own approval recorded: a
 * package major changed the theme under an unchanged design, and that step is already taken.
 */
export async function effectivePair(
  tx,
  {
    kind,
    documentId,
    manifest,
    readable,
    tenantId,
    proposed = [],
    packageVersion = null,
    designs,
  },
) {
  const loadedDesigns = designs ?? (await designEntries(tx, tenantId));
  const own = documentId
    ? (loadedDesigns.entries.find(
        (entry) => entry.documentId === documentId && entry.current,
      ) ?? null)
    : null;
  // Readability only for what the two resolutions can visit (production 2026-11-08).
  const may = proposedReader(readable);
  const subjects = [
    ...(own ? [{ kind, data: own.manifest }] : []),
    { kind, data: manifest },
  ];
  const loaded = await visitedIndex(tx, loadedDesigns, {
    readable: may,
    subjects,
  });
  const others = proposed.filter((p) => p.documentId !== documentId);
  const ahead =
    others.length || packageVersion
      ? await visitedIndex(
          tx,
          withProposedDesigns(loadedDesigns, others, packageVersion),
          { readable: may, subjects },
        )
      : loaded;
  // Whether a package release the approver may read froze the current version, newest first.
  let packaged = false;
  if (own && kind !== "theme")
    for (const p of [...loaded.packages].reverse()) {
      packaged =
        !p.version.includes("-") &&
        p.members.some((m) => m.publicationId === own.publicationId) &&
        (await loaded.decisions.may(p.publicationId));
      if (packaged) break;
    }
  const resolve = async (index, data, records, view, publicationId = null) =>
    effectiveManifest(
      kind,
      data,
      (
        await resolveSubject({ kind, data, records, publicationId }, index, {
          view,
        })
      ).effective,
    );
  // `next` resolves under the records of the current publication, each only while the
  // submitted manifest still links what it was recorded for.
  return {
    previous: own
      ? await resolve(
          loaded,
          own.manifest,
          own.records,
          packaged ? "live" : "as-approved",
          own.publicationId,
        )
      : null,
    previousVersion: own?.version ?? null,
    previousName: own?.name ?? null,
    next: await resolve(ahead, manifest, own?.records ?? null, "live"),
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

/** DG-326: the index `subjects` reach, over already loaded `designs`. */
export function followerIndex(tx, designs, { readable, subjects }) {
  return visitedIndex(tx, designs, { readable, subjects });
}

/** The as-approved records' key of a design kind's link. */
const RECORD_KEY = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
});

/**
 * DG-326: `records` without the record of the link to a design of `kind` (DG-547: and without
 * the package record, which holds every member of the package the same way).
 */
export function withoutRecord(records, kind) {
  if (!records) return null;
  const { [RECORD_KEY[kind]]: _dropped, package: _package, ...rest } = records;
  return rest;
}

/**
 * The publication id a proposed design text has in an index: it has no publication yet, so its
 * entry is named by this, and its text is never read through it. DG-547: one per document,
 * because a theme package proposes several designs at once.
 */
const proposedPublication = (documentId) => `proposed:${documentId}`;
/** DG-547: the publication id of a proposed theme package version. */
const PROPOSED_PACKAGE = "proposed-package";
const isProposed = (publicationId) =>
  publicationId === PROPOSED_PACKAGE || publicationId.startsWith("proposed:");

/** `readable` that also answers for proposed entries; one function per reader (`memoised`). */
const proposedReaders = new WeakMap();
function proposedReader(readable) {
  if (!proposedReaders.has(readable))
    proposedReaders.set(
      readable,
      async ({ publicationId }) =>
        isProposed(publicationId) || readable({ publicationId }),
    );
  return proposedReaders.get(readable);
}

/** The tenant default theme's name in loaded `designs`, readable or not, or null. */
function defaultThemeName(designs) {
  const fallback = designs.current.get(designs.chosen.theme);
  return fallback?.kind === "theme" && typeof fallback.name === "string"
    ? fallback.name
    : null;
}

/**
 * Loaded `designs` (`loadDesignEntries`) as if every design of `proposed` (`[{ kind, documentId,
 * manifest }]`) were published as its document's next version, under the records of its current
 * publication, as `effectivePair` resolves it. DG-547: `packageVersion` (`{ documentId,
 * manifest }`) is also published as its package's next version, each member its proposed entry,
 * else its current publication.
 */
export function withProposedDesigns(designs, proposed, packageVersion = null) {
  const defaultTheme = defaultThemeName(designs);
  const createdAt = new Date().toISOString();
  const next = proposed.map(({ kind, documentId, manifest }) => {
    const records = designs.current.get(documentId)?.records ?? null;
    return {
      publicationId: proposedPublication(documentId),
      documentId,
      kind,
      revisionId: null,
      createdAt,
      current: true,
      name: manifest[NAME_KEY[kind]],
      version: manifest.version,
      manifest,
      records,
      approved: designApproved(kind, manifest, records, defaultTheme),
    };
  });
  const current = new Map(designs.current);
  for (const entry of next) current.set(entry.documentId, entry);
  const entries = [
    ...designs.entries.map((entry) =>
      entry.current && current.get(entry.documentId) !== entry
        ? { ...entry, current: false }
        : entry,
    ),
    ...next,
  ];
  let packages = designs.packages ?? [];
  if (packageVersion) {
    const { documentId, manifest } = packageVersion;
    const members = packageMembers(manifest).flatMap((member) => {
      const entry = [...current.values()].find(
        (e) => e.kind === member.kind && e.name === member.name,
      );
      return entry
        ? [
            {
              kind: entry.kind,
              name: entry.name,
              version: entry.version,
              publicationId: entry.publicationId,
              documentId: entry.documentId,
            },
          ]
        : [];
    });
    packages = [
      ...packages.map((p) =>
        p.documentId === documentId ? { ...p, current: false } : p,
      ),
      {
        publicationId: PROPOSED_PACKAGE,
        documentId,
        createdAt,
        number:
          Math.max(
            0,
            ...packages
              .filter((p) => p.documentId === documentId)
              .map((p) => p.number ?? 0),
          ) + 1,
        current: true,
        name: manifest.package,
        version: manifest.version,
        manifest,
        firstMajor:
          packages.find((p) => p.documentId === documentId)?.firstMajor ?? null,
        members,
      },
    ];
  }
  return { entries, current, chosen: designs.chosen, packages, next };
}

/**
 * DG-326: the three indexes an impact report resolves a proposal's followers under:
 * - `current`, the tenant's designs as they are;
 * - `proposed`, as if every design of `proposed` (`[{ kind, documentId, manifest }]`; one for a
 *   design's own proposal, DG-547: each changed member of a theme package, with
 *   `packageVersion` the package version proposed) were published (`withProposedDesigns`);
 * - `followed`, `proposed` with every design's as-approved record of a proposed theme's name
 *   left out, which draws what a follower held back on the old major becomes once it moves.
 * Readability is decided as in any resolution: only for what an answer rests on, memoised.
 * Also returns, in the order of `proposed`, each design's current entry `own` (null before its
 * first publication) and its entry as proposed `next`.
 */
export async function impactIndexes(
  tx,
  designs,
  { proposed, packageVersion = null, readable, subjects },
) {
  const proposedDesigns = withProposedDesigns(
    designs,
    proposed,
    packageVersion,
  );
  const { next } = proposedDesigns;
  const own = proposed.map((p) => designs.current.get(p.documentId) ?? null);
  const defaultTheme = defaultThemeName(designs);
  const themes = new Set(
    next.filter((entry) => entry.kind === "theme").map((entry) => entry.name),
  );
  // A link to a proposed theme's name: a design's theme is its manifest's, else the default.
  const isLink = (entry) =>
    themes.has(
      contentLinks(entry.kind, entry.manifest).theme?.name ??
        (entry.kind === "theme" ? null : defaultTheme),
    );
  const followedEntries = proposedDesigns.entries.map((entry) =>
    isLink(entry) ? { ...entry, approved: {} } : entry,
  );
  const followedDesigns = {
    entries: followedEntries,
    current: new Map(
      followedEntries.filter((e) => e.current).map((e) => [e.documentId, e]),
    ),
    chosen: designs.chosen,
    packages: proposedDesigns.packages,
  };
  // One reader for the three, so each publication's decision is asked once.
  const may = proposedReader(readable);
  const allSubjects = [
    ...subjects,
    ...proposed.map(({ kind, manifest }) => ({ kind, data: manifest })),
  ];
  return {
    own,
    next,
    current: await visitedIndex(tx, designs, {
      readable: may,
      subjects: [
        ...subjects,
        ...own.flatMap((entry) =>
          entry ? [{ kind: entry.kind, data: entry.manifest }] : [],
        ),
      ],
    }),
    proposed: await visitedIndex(tx, proposedDesigns, {
      readable: may,
      subjects: allSubjects,
    }),
    followed: await visitedIndex(tx, followedDesigns, {
      readable: may,
      subjects: allSubjects,
    }),
  };
}

/**
 * DG-552: the index `subjects` resolve in over `designs` with proposed versions
 * (`withProposedDesigns`), for a preview of them alone: `impactIndexes` without the two it
 * compares with.
 */
export function proposedIndex(tx, designs, { readable, subjects }) {
  return visitedIndex(tx, designs, {
    readable: proposedReader(readable),
    subjects,
  });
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
/** What a person calls each design kind. */
export const DESIGN_WORDS = Object.freeze({
  theme: "theme",
  "story-template": "story design",
  "document-design": "document design",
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
 * small. `packageVersion` (DG-547) is the theme package version the same approval publishes
 * (`effectivePair`). Returns `{ name, version, previousVersion, declared }`.
 */
export async function checkDesignApproval(
  tx,
  { kind, documentId, text, readable, tenantId, packageVersion = null },
) {
  const what = DESIGN_WORDS[kind];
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
  const { pair, check, problems } = await designPublication(tx, {
    kind,
    documentId,
    manifest,
    readable,
    tenantId,
    packageVersion,
  });
  if (problems.length) refuse(problems);
  return {
    name,
    version: manifest.version,
    previousVersion: pair.previousVersion,
    declared: check.declared,
  };
}

/**
 * What publishing `manifest` as the next version of design document `documentId` (null for one
 * nobody published) comes to: `{ pair, check, problems }`, the two effective manifests
 * (`effectivePair`), the version rules' answer (`checkDesignPublication`) and the sentences that
 * refuse it, none when it may be published. Writes and locks nothing.
 */
export async function designPublication(
  tx,
  { kind, documentId, manifest, readable, tenantId, packageVersion = null },
) {
  const what = DESIGN_WORDS[kind];
  const name = manifest[NAME_KEY[kind]];
  const pair = await effectivePair(tx, {
    kind,
    documentId,
    manifest,
    readable,
    tenantId,
    packageVersion,
  });
  const check = checkDesignPublication(kind, pair.previous, pair.next);
  const problems = [];
  if (
    pair.entries.some(
      (entry) =>
        entry.kind === kind &&
        entry.name === name &&
        entry.documentId !== documentId,
    )
  )
    problems.push(
      `Another ${what} document already publishes this name. Choose another name, or propose the change to that document.`,
    );
  else if (pair.previousName !== null && pair.previousName !== name)
    problems.push(
      `This document publishes its ${what} under another name; a new version cannot rename it. Keep the name, or publish the new name from a new ${what} document.`,
    );
  else if (!check.ok)
    problems.push(
      ...designRefusalSentences(check, {
        previousVersion: pair.previousVersion,
        version: manifest.version,
        what,
      }),
    );
  return { pair, check, problems };
}
