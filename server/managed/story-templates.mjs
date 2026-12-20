/**
 * DG-222-D: the published brand templates, resolved from the store (server only; the parsing,
 * the contract and the version rules are story-template.mjs, shared with the client).
 *
 * A template is named by its manifest (`template:`) and versioned by it (`version:`), so the
 * stored publications of `story-template` documents are read with their revision text
 * and parsed here. A revision is immutable, so a parse is cached by revision id (bounded).
 *
 * Exports
 * - `presentationFront(text)` `{ name, version, packageVersion, pinned }`: the template a
 *   story's front matter names, the version it pins and (DG-547) the theme package version it
 *   pins (`package-version:`), each null when absent; `pinned` when either is set.
 * - `templateOf(tx, revisionId)` `{ name, version, manifest }` of a stored manifest revision, or
 *   null when it is not a valid manifest.
 * - `publishedTemplates(tx, name)` every valid publication of template `name`, oldest first:
 *   `[{ publicationId, documentId, revisionId, number, createdAt, current, name, version }]`.
 * - `resolveTemplate(tx, { name, version, packageVersion, approved, readable })` the
 *   publication a story compiles against: exactly `version` when pinned, else the highest
 *   version of `name` with the major of `approved` (`{ name, version }`, DG-321 D2 same-major
 *   follow; only when its name is `name`), else the highest, among those
 *   `readable(publication)` accepts; null when there is none. With its `manifest`. DG-547: a
 *   template in a theme package resolves through the package first (theme-resolution.mjs
 *   `selectPackageVersion`), and the result then carries `package`.
 * - `approvedTemplateVersion(tx, documentId)` `{ name, version }` of the template a story's
 *   current publication recorded (DG-321 D2), or null.
 * - `approvedVersionFor(approved, name)` the recorded version when it is of template `name`.
 * - `MAX_TEMPLATE_PUBLICATIONS`, the bound of one resolution's scan (`capacity-exceeded` past it).
 * - `checkTemplateApproval(tx, { documentId, text })` the version rules an approval enforces
 *   (`template-version-refused` with `reasons`).
 * - `templateMigrationReport(tx, { documentId, number, revisionId, readable, inspect })` the
 *   stories following the template with their diagnostics under a major publication.
 *
 * DG-228 D3 (template versions, schema 79):
 * - `versionStep(from, to)` `major`, `minor` or `patch` when `to` is greater, else null.
 * - `groupDiagnostics(text, issues)` a story's inspection issues grouped per slide
 *   (`TemplateDiagnosticGroups`), with the total; `storedDiagnostics` and `regroup` the capped
 *   stored form of template_migration_diagnostics and back.
 * - `recordStoryTemplate(tx, { publicationId, documentId, text, readable })` records, in a story
 *   approval's own transaction, the template publication the approved text resolves.
 * - `templateFanOut(tx, { documentId, number, revisionId, inspect })` the inbox entries and
 *   migration diagnostics of a new template publication (see there).
 * - `publicationReader(c, tx, actor, state)` the caller's `publication.read` decision as an
 *   async predicate over `{ publicationId }`.
 */
import { parsePresentation } from "./story-source.mjs";
import {
  checkPublication,
  compareVersions,
  parseTemplate,
} from "./story-template.mjs";
import { StoreError } from "./store-errors.mjs";
import { mapScopedDiagnostic } from "./projections.mjs";
import {
  createDesignIndex,
  selectPackageVersion,
  selectPublication,
  FOLLOW,
  folderChoice,
} from "../../src/spec/theme-resolution.mjs";
import { checkDesignPublication } from "./design-versions.mjs";
import { createDecisions } from "./design-decisions.mjs";
import { loadPackageEntries } from "./design-packages.mjs";

export const MAX_TEMPLATE_PUBLICATIONS = 2000;
const CACHE_ENTRIES = 256;
const parsed = new Map();

/** The template a story names and the version it pins. */
export function presentationFront(text) {
  let data = null;
  try {
    data = parsePresentation(text).frontMatter?.data ?? null;
  } catch {
    data = null;
  }
  // DG-611: `template: follow` names no design: the story follows its folder (as no key).
  const name =
    data &&
    typeof data.template === "string" &&
    data.template &&
    data.template !== FOLLOW
      ? data.template
      : null;
  const pinned = data?.["template-version"];
  const packagePinned = data?.["package-version"];
  const version =
    name && pinned !== undefined && pinned !== null ? String(pinned) : null;
  // DG-547: the theme package version the story pins (the whole package, theme included).
  const packageVersion =
    name && packagePinned !== undefined && packagePinned !== null
      ? String(packagePinned)
      : null;
  return {
    name,
    version,
    packageVersion,
    pinned: version !== null || packageVersion !== null,
  };
}

/** The parsed manifest of a stored revision (cached), or null when it is not valid. */
export async function templateOf(tx, revisionId) {
  if (parsed.has(revisionId)) {
    const hit = parsed.get(revisionId);
    parsed.delete(revisionId);
    parsed.set(revisionId, hit);
    return hit && structuredClone(hit);
  }
  const row = await tx.presentationTemplates.revisionText(revisionId);
  if (!row) throw new StoreError("not-found");
  const { manifest } = parseTemplate(row.text);
  const value = manifest
    ? { name: manifest.template, version: manifest.version, manifest }
    : null;
  parsed.set(revisionId, value);
  if (parsed.size > CACHE_ENTRIES) parsed.delete(parsed.keys().next().value);
  return value && structuredClone(value);
}

/** Every valid publication of template `name`, oldest first (without the manifests). */
export async function publishedTemplates(tx, name) {
  const rows = await tx.presentationTemplates.publications({
    limit: MAX_TEMPLATE_PUBLICATIONS,
  });
  if (rows.length > MAX_TEMPLATE_PUBLICATIONS)
    throw new StoreError("capacity-exceeded");
  const out = [];
  for (const row of rows) {
    const template = await templateOf(tx, row.revisionId);
    if (template && template.name === name)
      out.push({ ...row, name: template.name, version: template.version });
  }
  return out;
}

/**
 * DG-321 D2: the version of `approved` (`{ name, version }`, the template a story's publication
 * recorded at approval) when it is a version of template `name`, else null. A record is about
 * the template it was made for: a story that now names another template (or a default story
 * design recorded before the story named one) follows that template's own line.
 */
export function approvedVersionFor(approved, name) {
  return approved &&
    typeof approved === "object" &&
    typeof name === "string" &&
    approved.name === name &&
    typeof approved.version === "string"
    ? approved.version
    : null;
}

/**
 * The publication a story naming `name` compiles against, among the publications `readable`
 * accepts (async; the caller's `publication.read` decision); null when none. DG-321 D2 (RS-27
 * concept §3.5): the follow rule of src/spec/theme-resolution.mjs `selectPublication`:
 * exactly `version` when pinned; else the highest version with the major of `approved` (the
 * template `{ name, version }` the story's current publication recorded at approval, so a new
 * major is held back until the story accepts it; ignored unless its name is `name`, see
 * `approvedVersionFor`); else, never approved, the highest. Equal versions
 * (two documents publishing one name, which approval refuses) go to the oldest publication.
 * Readability is decided lazily, best candidate first, at most once per publication, transaction
 * and `readable` (design-decisions.mjs), so a caller that passes the same reader to the theme
 * resolution asks nothing twice.
 */
export async function resolveTemplate(
  tx,
  { name, version = null, packageVersion = null, approved = null, readable },
) {
  if (!name) return null;
  let pool = await publishedTemplates(tx, name);
  const decisions = createDecisions(tx, readable);
  const packaged = await packagedTemplate(tx, {
    name,
    pool,
    version,
    packageVersion,
    approved,
    decisions,
  });
  if (packaged) return packaged;
  for (;;) {
    const { publication } = selectPublication(pool, {
      pin: version,
      approved: approvedVersionFor(approved, name),
    });
    if (!publication) return null;
    if (await decisions.may(publication.publicationId)) {
      const { manifest } = await templateOf(tx, publication.revisionId);
      return { ...publication, manifest };
    }
    pool = pool.filter((p) => p !== publication);
  }
}

/**
 * DG-611: the story design a story that names none compiles against in folder `folderId`: the
 * story design member of the nearest folder's design system (its current publication, the
 * member `folderChoice` takes), as `resolveTemplate` answers it with the package's `{ name,
 * version, publicationId }`; null when no folder at or above it names a published system with
 * such a member (the story then takes the workspace default). As on reading (RS-50 output
 * 2026-12-19 §2), the story draws with the folder's system without its saver reading the system.
 */
export async function folderTemplate(tx, folderId) {
  if (!folderId || typeof tx.folderDesignSystems?.nearest !== "function")
    return null;
  const found = (await tx.folderDesignSystems.nearest([folderId])).get(
    folderId,
  );
  if (!found) return null;
  const system = (await loadPackageEntries(tx, MAX_TEMPLATE_PUBLICATIONS)).find(
    (entry) => entry.current && entry.documentId === found.packageId,
  );
  const choice = system ? folderChoice("story", system) : null;
  if (!choice) return null;
  const member = system.members.find(
    (m) => m.kind === choice.kind && m.name === choice.name,
  );
  const publication = (await publishedTemplates(tx, choice.name)).find(
    (p) => p.publicationId === member.publicationId,
  );
  if (!publication) return null;
  const { manifest } = await templateOf(tx, publication.revisionId);
  return {
    ...publication,
    manifest,
    package: {
      name: system.name,
      version: system.version,
      publicationId: system.publicationId,
    },
  };
}

/**
 * DG-547: the publication of template `name` (among `pool`) a story resolves through the
 * template's theme package (theme-resolution.mjs `selectPackageVersion`, as the theme
 * resolver does), with `package` `{ name, version, publicationId, rule }`; null when the
 * template is in no package, no package version applies, or the reader may not read the
 * package version or its member (the caller then takes the legacy rule, exactly as before).
 * Only the package versions the choice rests on are decided (`decisions.settle`).
 */
async function packagedTemplate(
  tx,
  { name, pool, version, packageVersion, approved, decisions },
) {
  const all = await loadPackageEntries(tx, MAX_TEMPLATE_PUBLICATIONS);
  const holding = all.filter((entry) =>
    entry.members.some((m) => m.kind === "story-template" && m.name === name),
  );
  if (!holding.length) return null;
  const packageName = holding.at(-1).name;
  const index = createDesignIndex({
    packages: all.filter((entry) => entry.name === packageName),
    excluded: decisions.excluded,
  });
  const step = await decisions.settle((used) =>
    selectPackageVersion(
      index,
      {
        kind: "story-template",
        name,
        pin: version,
        packagePin: packageVersion,
      },
      {
        design: approvedVersionFor(approved, name),
        package: approved?.package ?? null,
      },
      "live",
      used,
    ),
  );
  if (!step?.member) return null;
  const publication = pool.find(
    (p) => p.publicationId === step.member.publicationId,
  );
  if (!publication || !(await decisions.may(publication.publicationId)))
    return null;
  const { manifest } = await templateOf(tx, publication.revisionId);
  return {
    ...publication,
    manifest,
    package: {
      name: step.name,
      version: step.version,
      publicationId: step.publicationId,
      rule: step.rule,
    },
  };
}

/**
 * DG-329: the name of the tenant's default story design (`design_defaults`), the design a story
 * that names none is drawn with; null without a default, or when its text cannot be read. The
 * reader's right to it is decided by `resolveTemplate`, as for a name a story writes itself.
 */
export async function defaultTemplateName(tx, tenantId) {
  if (!tenantId || !tx.designRecords?.defaults) return null;
  const { "story-template": documentId } =
    await tx.designRecords.defaults(tenantId);
  if (!documentId) return null;
  const row = (await templatePublications(tx)).find(
    (p) => p.documentId === documentId,
  );
  if (!row) return null;
  return (await templateOf(tx, row.revisionId))?.name ?? null;
}

/**
 * DG-321 D2: the template `{ name, version }` story document `documentId`'s current
 * publication recorded at approval (story_publication_templates), the same-major line of its
 * live view while the story names that template (`approvedVersionFor`); null when it has none
 * (never approved, or approved before schema 79). DG-547: with `package`, the theme package
 * version the approval recorded (content_package_publications), read first by
 * `resolveTemplate`, or null.
 */
export async function approvedTemplateVersion(tx, documentId) {
  if (!documentId || !tx.presentationTemplates?.document) return null;
  const document = await tx.presentationTemplates.document(documentId);
  if (!document?.publicationId) return null;
  const recorded = await tx.presentationTemplates.storyTemplate(
    document.publicationId,
  );
  const records =
    typeof tx.designRecords?.approvedRecords === "function"
      ? await tx.designRecords.approvedRecords([document.publicationId])
      : null;
  const pkg = records?.get(document.publicationId)?.package ?? null;
  const packageRecord = pkg ? { name: pkg.name, version: pkg.version } : null;
  if (recorded)
    return {
      name: recorded.name,
      version: recorded.version,
      ...(packageRecord ? { package: packageRecord } : {}),
    };
  return packageRecord
    ? { name: null, version: null, package: packageRecord }
    : null;
}

/** The live template publications, refusing past the scan bound. */
async function templatePublications(tx) {
  if (!tx.presentationTemplates) throw new StoreError("unavailable");
  const rows = await tx.presentationTemplates.publications({
    limit: MAX_TEMPLATE_PUBLICATIONS,
  });
  if (rows.length > MAX_TEMPLATE_PUBLICATIONS)
    throw new StoreError("capacity-exceeded");
  return rows;
}

/**
 * DG-228 D3 (owner rule: what a person reads names no id). What a version reason is about, by
 * the JSON pointer of its `path`, in plain words. Kinds, layouts, regions and the other manifest
 * entries have no display titles, so the sentence names the sort of entry, never its key; the
 * key stays in the reason's `path` (and in the template text the author edits).
 */
const REASON_SUBJECTS = Object.freeze([
  [/^\/layouts\/[^/]+\/regions(\/|$)/, "a region of a layout"],
  [/^\/layouts(\/|$)/, "a layout"],
  [/^\/kinds(\/|$)/, "a story kind"],
  [/^\/primitives\/[^/]+\/attributes(\/|$)/, "an attribute of a primitive"],
  [/^\/primitives(\/|$)/, "a primitive"],
  [/^\/parts(\/|$)/, "a part"],
  [/^\/tokens(\/|$)/, "a colour token"],
  [/^\/scale(\/|$)/, "a scale step"],
  [/^\/surfaces(\/|$)/, "a surface"],
  [/^\/defaultSurface$/, "the default surface"],
  [/^\/fonts(\/|$)/, "the fonts"],
  [/^\/contrast(\/|$)/, "the contrast rules"],
  [/^\/fixed(\/|$)/, "a fixed zone"],
  [/^\/artwork(\/|$)/, "the artwork"],
  [/^\/icons(\/|$)/, "the icons"],
  [/^\/motion\/animations(\/|$)/, "an animation"],
  [/^\/motion\/transitions(\/|$)/, "a transition"],
  [/^\/motion\/exits(\/|$)/, "an exit effect"],
  [/^\/motion\/speeds(\/|$)/, "a motion speed"],
  [/^\/motion\/easings(\/|$)/, "an easing"],
  [/^\/motion\/meaning(\/|$)/, "the transition for a navigation meaning"],
  [/^\/tones(\/|$)/, "an accent tone"],
  [/^\/vocabulary(\/|$)/, "the class vocabulary"],
  [/^\/template$/, "the template name"],
  [/^\/title$/, "the title"],
  [/^\/description$/, "the description"],
]);
const RANK = Object.freeze({ patch: 1, minor: 2, major: 3 });
const REASON_VERBS = Object.freeze({
  major: "removes or narrows",
  minor: "adds or widens",
  patch: "changes",
});

/** DG-228 D3: one version reason (`{ bump, path }`) as a plain sentence that names no id. */
export function plainReason(reason) {
  const path = typeof reason?.path === "string" ? reason.path : "";
  const subject =
    REASON_SUBJECTS.find(([pattern]) => pattern.test(path))?.[1] ??
    "a part of the template";
  return `This version ${REASON_VERBS[reason?.bump] ?? "changes"} ${subject}.`;
}

/**
 * DG-228 D3: the sentences of a refused `checkPublication` step that a person reads. Versions
 * stay (they are what the approver chooses); each reason that needs the larger step becomes a
 * `plainReason` sentence, once per sentence. `checkPublication`'s own messages (which name the
 * manifest's keys) stay its machine detail.
 */
export function refusalSentences(check, { previousVersion, version }) {
  return check.problems.map((problem) => {
    if (problem.code !== "version-bump-too-small") return problem.message;
    const why = [
      ...new Set(
        check.reasons
          .filter((reason) => RANK[reason.bump] > RANK[check.declared])
          .map(plainReason),
      ),
    ];
    return `Version ${version} is a ${check.declared} release after ${previousVersion}, but the change needs a ${check.required} release. ${why.join(" ")}`.trim();
  });
}

/** A refused template approval: `template-version-refused` with its reasons. */
function refuse(reasons) {
  throw Object.assign(new StoreError("template-version-refused"), {
    reasons: reasons.slice(0, 20),
  });
}

/**
 * DG-222-D: the version rules of approving `text` (a submitted `story-template`
 * revision) as the next publication of document `documentId` (null for a document the approval
 * creates). Takes the template name's lock first. Refuses `template-version-refused` (with
 * `reasons`, plain sentences that name no kind, layout, region or template name) when the manifest is not valid,
 * another live document already publishes the name, the name differs from the document's
 * current publication, or `checkPublication` refuses the step (a version not greater, or a
 * removal or narrowing published below major; DG-321 D2: on effective manifests when
 * `effective` is given). Returns `{ name, version, previousVersion,
 * declared }` (`previousVersion` and `declared` null for a first publication).
 */
export async function checkTemplateApproval(
  tx,
  { documentId, text, effective = null },
) {
  const { manifest } = parseTemplate(text);
  if (!manifest)
    refuse([
      "The template manifest is not valid. Fix its diagnostics, save it and propose it again.",
    ]);
  if (!tx.presentationTemplates) throw new StoreError("unavailable");
  await tx.presentationTemplates.lockName(manifest.template);
  const rows = await templatePublications(tx);
  let previous = null;
  for (const row of rows) {
    if (row.documentId === documentId) {
      if (row.current) previous = await templateOf(tx, row.revisionId);
      continue;
    }
    const other = await templateOf(tx, row.revisionId);
    if (other && other.name === manifest.template)
      refuse([
        "Another template document already publishes this template's name. Choose another name, or propose the change to that document.",
      ]);
  }
  if (previous && previous.name !== manifest.template)
    refuse([
      "This document publishes its template under another name; a new version cannot rename it. Keep the name, or publish the new name from a new template document.",
    ]);
  // DG-321 D2 (concept §3.5): with `effective` (async, `manifest` to `{ previous, next }`, the
  // effective manifests of design-resolution.mjs `effectivePair`), the step is judged on
  // effective manifests (`checkDesignPublication`), so moving tokens into the theme is a
  // patch; without it, or when the approver cannot resolve the previous publication, on the
  // manifests as before.
  const pair = previous && effective ? await effective(manifest) : null;
  const check = pair?.previous
    ? checkDesignPublication("story-template", pair.previous, pair.next)
    : checkPublication(previous?.manifest ?? null, manifest);
  if (!check.ok)
    refuse(
      refusalSentences(check, {
        previousVersion: previous?.version ?? null,
        version: manifest.version,
      }),
    );
  return {
    name: manifest.template,
    version: manifest.version,
    previousVersion: previous?.version ?? null,
    declared: check.declared,
  };
}

export const MAX_MIGRATION_PRESENTATIONS = 500;
export const MAX_MIGRATION_DIAGNOSTICS = 100;
const BUDGET = Object.freeze(["read-budget-exceeded", "capacity-exceeded"]);

/**
 * DG-222-D: the migration report of publication `number` (revision `revisionId`) of template
 * document `documentId`, or null unless it is a major step after that document's previous
 * publication. Lists the live shared stories whose head revision names the template
 * without pinning a version (they follow the latest, so this publication), that
 * `readable({ documentId, headRevisionId })` accepts (async, false for a denial), oldest first,
 * each with `inspect(text, manifest)`'s `{ valid, diagnostics }` under the new manifest
 * (diagnostics capped at `MAX_MIGRATION_DIAGNOSTICS`). At most `limit` stories are
 * examined; `complete` is false when more exist or the read budget stopped the scan.
 */
export async function templateMigrationReport(
  tx,
  {
    documentId,
    number,
    revisionId,
    readable,
    inspect,
    limit = MAX_MIGRATION_PRESENTATIONS,
  },
) {
  const own = (await templatePublications(tx))
    .filter((row) => row.documentId === documentId && row.number < number)
    .sort((a, b) => b.number - a.number);
  if (!own.length) return null;
  const next = await templateOf(tx, revisionId);
  const previous = await templateOf(tx, own[0].revisionId);
  if (!next || !previous || next.name !== previous.name) return null;
  if (checkPublication(previous.manifest, next.manifest).declared !== "major")
    return null;
  const candidates = await tx.presentationTemplates.presentations({ limit });
  let complete = candidates.length <= limit;
  const presentations = [];
  try {
    for (const candidate of candidates.slice(0, limit)) {
      const row = await tx.presentationTemplates.revisionText(
        candidate.headRevisionId,
      );
      if (!row) continue;
      const front = presentationFront(row.text);
      if (front.name !== next.name || front.pinned) continue;
      if (!(await readable(candidate))) continue;
      const { valid, diagnostics } = await inspect(row.text, next.manifest);
      presentations.push({
        documentId: candidate.documentId,
        revisionId: candidate.headRevisionId,
        title: candidate.title,
        valid,
        diagnostics: diagnostics.slice(0, MAX_MIGRATION_DIAGNOSTICS),
      });
    }
  } catch (error) {
    if (!(error instanceof StoreError) || !BUDGET.includes(error.code))
      throw error;
    complete = false;
  }
  return {
    template: next.name,
    version: next.version,
    previousVersion: previous.version,
    complete,
    stories: presentations,
  };
}

/** DG-228 D3: how `to` differs from `from` (`major`, `minor`, `patch`), or null when not greater. */
export function versionStep(from, to) {
  if (compareVersions(to, from) !== 1) return null;
  const [x, y] = [from, to].map((v) => v.split(/[.-]/, 3).map(Number));
  if (x[0] !== y[0]) return "major";
  if (x[1] !== y[1]) return "minor";
  return "patch";
}

/**
 * DG-228 D3: the publication.read decision of `actor` as an async predicate over
 * `{ publicationId }` (false for a refusal; infrastructure errors propagate).
 */
export function publicationReader(c, tx, actor, state) {
  return async ({ publicationId }) => {
    const resource = { kind: "publication", id: publicationId };
    try {
      const facts = await c.load(
        tx,
        actor,
        state,
        "publication.read",
        resource,
      );
      c.decide(facts, actor, state.now, "publication.read", resource);
      return true;
    } catch (e) {
      if (
        e instanceof StoreError &&
        ["not-found", "forbidden"].includes(e.code)
      )
        return false;
      throw e;
    }
  };
}

/** DG-228 D3: the slide (its id, or null) each string offset of story `text` falls in. */
function slideOfOffset(text) {
  let slides = [];
  try {
    slides = parsePresentation(text).slides ?? [];
  } catch {
    slides = [];
  }
  const marks = slides
    .map((slide) => ({
      line: slide.line,
      id:
        typeof slide.attributes?.id === "string" && slide.attributes.id
          ? slide.attributes.id
          : null,
    }))
    .filter((mark) => Number.isSafeInteger(mark.line));
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
    starts.push(i + 1);
  return (offset) => {
    if (!Number.isSafeInteger(offset) || offset < 0) return null;
    let low = 0,
      high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    const line = low + 1;
    let found = null;
    for (const mark of marks) if (mark.line <= line) found = mark;
    return found?.id ?? null;
  };
}

/**
 * DG-228 D3: a story's inspection `issues` (the content engine's, with string offset ranges)
 * as `{ total, stored }`: `total` counts every issue, `stored` holds the first
 * MAX_MIGRATION_DIAGNOSTICS in group order (diagnostics on no single slide first, then slide
 * order), each a contract Diagnostic with the `slide` it belongs to (null for none). This is the
 * form template_migration_diagnostics stores; `regroup` turns it into TemplateDiagnosticGroups.
 */
/**
 * DG-228 D3 (owner rule: what a person reads names no id): the sentence of a migration
 * diagnostic by its compiler code. The compiler's own messages name kinds, layouts and regions
 * by their keys; these say what sort of entry is affected, and the code, range and slide keep
 * where. A code without a sentence keeps `mapScopedDiagnostic`'s generic one.
 */
const MIGRATION_SENTENCES = Object.freeze({
  "L-001":
    "The template, the version or the kind this story names is not available.",
  "L-002": "A layout this story uses is no longer in the template.",
  "L-003": "A slide's regions no longer match its layout in the template.",
  "L-004": "Content no longer fits a limit the template sets.",
  "L-005": "A box no longer fits the region it is placed in.",
  "L-006":
    "A slide uses a surface, artwork, attribute or block the template no longer offers.",
  "L-007":
    "A transition, animation, exit effect, speed or easing this story uses is no longer in the template.",
  "L-008": "A region holds more boxes or items than the template now allows.",
  "L-102": "A class this story uses is no longer in the template.",
  "L-105": "An icon this story uses is no longer in the template's icon sets.",
});

export function storedDiagnostics(text, issues) {
  const slideAt = slideOfOffset(text);
  const order = new Map([[null, -1]]);
  try {
    parsePresentation(text).slides.forEach((slide, index) => {
      const id = slide.attributes?.id;
      if (typeof id === "string" && id && !order.has(id)) order.set(id, index);
    });
  } catch {
    // An unparsable text has no slides: every diagnostic belongs to no slide.
  }
  const rows = issues.map((issue, index) => {
    const offset = Array.isArray(issue?.range) ? issue.range[0] : undefined;
    const slide = slideAt(offset);
    const diagnostic = mapScopedDiagnostic(issue);
    if (Object.hasOwn(MIGRATION_SENTENCES, diagnostic.code ?? ""))
      diagnostic.message = MIGRATION_SENTENCES[diagnostic.code];
    return { slide, index, diagnostic };
  });
  rows.sort(
    (a, b) =>
      (order.get(a.slide) ?? 0) - (order.get(b.slide) ?? 0) ||
      a.index - b.index,
  );
  return {
    total: issues.length,
    stored: rows
      .slice(0, MAX_MIGRATION_DIAGNOSTICS)
      .map(({ slide, diagnostic }) => ({
        slide: slide === null ? null : slide.slice(0, 128),
        ...diagnostic,
      })),
  };
}

/** DG-228 D3: stored diagnostics (see `storedDiagnostics`) as TemplateDiagnosticGroups. */
export function regroup(stored) {
  const groups = [];
  for (const item of Array.isArray(stored) ? stored : []) {
    if (!item || typeof item !== "object") continue;
    const { slide = null, ...diagnostic } = item;
    const last = groups.at(-1);
    if (last && last.slide === slide) last.diagnostics.push(diagnostic);
    else groups.push({ slide, diagnostics: [diagnostic] });
  }
  return groups;
}

/** DG-228 D3: one compilation result as TemplateVersionCheck. */
export function versionCheck(text, { valid, issues }) {
  const { total, stored } = storedDiagnostics(text, issues);
  return { valid, diagnosticTotal: total, slides: regroup(stored) };
}

/**
 * DG-228 D3: in a story approval's own transaction (the seal trigger refuses any later write),
 * records the template publication the approved `text` resolves for the approver (`readable`,
 * their publication.read): the pinned `template-version`, else the highest readable version
 * with the major the story's previous publication recorded (`approved`, DG-321 D2), else the
 * highest readable version.
 * A text naming no template, or one that resolves none, records nothing (its as-approved view
 * resolves as before). Returns the recorded row or null.
 */
export async function recordStoryTemplate(
  tx,
  { publicationId, documentId, text, readable, approved = null },
) {
  const front = presentationFront(text);
  if (!front.name) return null;
  // DG-321 D2: the same-major line of the story's previous publication (`approved`, its
  // recorded `{ name, version }`; only for the template it was recorded for).
  const found = await resolveTemplate(tx, { ...front, approved, readable });
  if (!found || found.documentId === documentId) return null;
  const row = {
    publicationId,
    documentId,
    templateDocumentId: found.documentId,
    templatePublicationId: found.publicationId,
    name: found.name,
    version: found.version,
    pinned: front.pinned,
  };
  await tx.presentationTemplates.recordStoryTemplate(row);
  return row;
}

/**
 * DG-228 D3 (D24): the inbox fan-out of publication `number` (revision `revisionId`) of
 * template document `documentId`, written in the approval's own transaction. Nothing for a
 * first publication or a version that is not greater than the document's previous one.
 *
 * Examined: the live stories (shared and private), oldest first, at most
 * MAX_MIGRATION_PRESENTATIONS (500), whose head revision names the template. Past the cap the
 * later stories get no entry and no diagnostics row for this publication: they still follow
 * (or pin) as before, and their template panel shows the new version and what changed at read;
 * only the notice is missing. A read budget that runs out stops the scan the same way.
 *
 * - A story that follows (no `template-version`): for a minor or patch step one
 *   `template-published` entry; for a major step its head compiled against the new manifest
 *   (`inspect(text, manifest)` `{ valid, issues }`), the capped diagnostics stored
 *   (template_migration_diagnostics) and one `template-migration` entry.
 * - A story pinning a version lower than the new one: one `template-published` entry
 *   ("newer template available"), whatever the step.
 *
 * One entry per story, to its owner (`entries`: `{ ownerId, documentId, event }`); the caller
 * writes them (notification-services `recordTemplateEntries`). Readability is checked at read.
 */
export async function templateFanOut(
  tx,
  {
    documentId,
    number,
    revisionId,
    publicationId,
    inspect,
    limit = MAX_MIGRATION_PRESENTATIONS,
  },
) {
  const own = (await templatePublications(tx))
    .filter((row) => row.documentId === documentId && row.number < number)
    .sort((a, b) => b.number - a.number);
  if (!own.length) return null;
  const next = await templateOf(tx, revisionId);
  const previous = await templateOf(tx, own[0].revisionId);
  if (!next || !previous || next.name !== previous.name) return null;
  const step = versionStep(previous.version, next.version);
  if (!step) return null;
  const candidates = await tx.presentationTemplates.stories({ limit });
  let complete = candidates.length <= limit;
  const entries = [];
  const migrations = [];
  try {
    for (const candidate of candidates.slice(0, limit)) {
      const row = await tx.presentationTemplates.revisionText(
        candidate.headRevisionId,
      );
      if (!row) continue;
      const front = presentationFront(row.text);
      if (front.name !== next.name) continue;
      const base = {
        ownerId: candidate.ownerId,
        documentId: candidate.documentId,
      };
      // DG-547: a story pinning its theme package version is pinned too (no follower entry).
      if (front.pinned) {
        if (
          front.version !== null &&
          compareVersions(front.version, next.version) === -1
        )
          entries.push({ ...base, event: "template-published" });
        continue;
      }
      if (step !== "major") {
        entries.push({ ...base, event: "template-published" });
        continue;
      }
      const { valid, issues } = await inspect(row.text, next.manifest);
      const { total, stored } = storedDiagnostics(row.text, issues);
      const migration = {
        publicationId,
        templateDocumentId: documentId,
        documentId: candidate.documentId,
        revisionId: candidate.headRevisionId,
        valid,
        diagnosticTotal: Math.min(total, 1000000),
        diagnostics: stored,
      };
      await tx.presentationTemplates.recordMigration(migration);
      migrations.push(migration);
      entries.push({ ...base, event: "template-migration" });
    }
  } catch (error) {
    if (!(error instanceof StoreError) || !BUDGET.includes(error.code))
      throw error;
    complete = false;
  }
  return {
    template: next.name,
    version: next.version,
    previousVersion: previous.version,
    step,
    complete,
    entries,
    migrations,
  };
}
