import { createHash } from "node:crypto";
import { emitThemeRoot } from "../../src/spec/theme-css.mjs";
import { contrastDrops } from "../../src/spec/colour-contrast.mjs";
import {
  folderOf,
  followerIndex,
  impactIndexes,
  loadDesignEntries,
  nearestFolders,
  resolveSubject,
  subjectData,
  withoutRecord,
} from "./design-resolution.mjs";
import { brandOf } from "./brand-mode.mjs";
import { packageMembers } from "./design-packages.mjs";
import { versionStep } from "./story-templates.mjs";
import { StoreError, isRefusal } from "./store-errors.mjs";
import { decorationSlugs } from "./design-system-artwork-logos.mjs";
import { slideLayoutsOf } from "./design-system-slides.mjs";

/**
 * DG-326 (RS-27 concept §4.2, §6): who follows a design, and what a new version does to them.
 *
 * Nothing here decides who may read what, except through the `mayRead` a caller passes for the
 * samples and lists. The counts are of the whole tenant, private documents included, because a
 * reviewer has to know how far a change reaches; they carry no title, no owner and no id.
 *
 * Every read is batched: one candidate statement per stored kind, texts in slices and only for
 * revisions not cached yet (a revision is immutable), one statement for the as-approved records.
 * A kind with more than `MAX_FOLLOWERS_PER_KIND` documents counts its newest and says so
 * (`complete: false`).
 */
export const MAX_FOLLOWERS_PER_KIND = 500;
const TEXT_SLICE = 50;
/** How many documents of one group a report tries, to find its samples among the readable. */
const SAMPLE_ATTEMPTS = 12;
export const THEME_SAMPLES = 3;
export const DESIGN_SAMPLES = 5;
/** How many followers a major's list names, and how many it tries to find them. */
const MAX_LISTED = 100;
const LIST_ATTEMPTS = 100;

const overBudget = (error) =>
  error instanceof StoreError &&
  ["read-budget-exceeded", "capacity-exceeded"].includes(error.code);

/** The stored kinds whose documents can follow a design of a kind. */
const FOLLOWER_KINDS = Object.freeze({
  theme: ["story", "doc", "diagram"],
  "document-design": ["doc"],
  "story-template": ["story"],
});
/** Every group of a report, by design kind. Designs follow only a theme. */
export const FOLLOWER_GROUPS = Object.freeze({
  theme: ["designs", "stories", "documents", "diagrams", "illustrations"],
  "document-design": ["documents"],
  "story-template": ["stories"],
});

/** DG-547: the groups of a theme package's report, in order. */
const PACKAGE_GROUPS = FOLLOWER_GROUPS.theme;

/** The stored kind whose bound a group is subject to. */
const GROUP_KIND = Object.freeze({
  stories: "story",
  documents: "doc",
  diagrams: "diagram",
  illustrations: "diagram",
});

/** The group of a document of stored `kind`. An illustration is a stored diagram. */
function groupOf(kind, data) {
  if (kind === "story") return "stories";
  if (kind === "doc") return "documents";
  if (kind === "diagram")
    return data?.kind === "illustration" ? "illustrations" : "diagrams";
  return "designs";
}

/**
 * What the chain of a subject resolved with a proposed version says about the subject: `follows`
 * the proposed version, `stays` on another version of the design (held back on the old major, or
 * behind a higher version), is `pinned`, or null when it does not reach the design at all.
 */
export function followOutcome(chain, { kind, name, version }) {
  const link = (chain ?? []).find(
    (entry) => entry.kind === kind && entry.name === name,
  );
  if (!link) return null;
  if (link.rule === "pin") return { outcome: "pinned", link };
  return { outcome: link.version === version ? "follows" : "stays", link };
}

/**
 * Parsed data of revisions already read, by revision id (immutable): the second report of a
 * proposal reads no text. A diagram keeps only the fields the resolver and the group read.
 * DG-605: each entry is `{ data, artRefs }`, `artRefs` the artwork slugs a document's text
 * places (`decorationSlugs`; empty for other kinds), so the Artwork page counts usage from it.
 * DG-623: a story's entry also has `slideLayouts` (`slideLayoutsOf`: its slides by the layout
 * they name), so the Slides page counts layout usage from it; null for other kinds.
 * DG-610: `brand` is the text's brand mode (`brandOf`: "on", "off" or null), read from the whole
 * text because a diagram's kept data does not hold it.
 */
const DATA_CACHE_ENTRIES = 5000;
const dataCache = new Map();
function lean(kind, data) {
  if (kind !== "diagram" || !data) return data;
  return { theme: data.theme, kind: data.kind };
}
function cached(revisionId) {
  if (!dataCache.has(revisionId)) return undefined;
  const value = dataCache.get(revisionId);
  dataCache.delete(revisionId);
  dataCache.set(revisionId, value);
  return value;
}
function remember(revisionId, value) {
  dataCache.set(revisionId, value);
  if (dataCache.size > DATA_CACHE_ENTRIES)
    dataCache.delete(dataCache.keys().next().value);
}

/**
 * The documents of the stored kinds `kinds` (`FOLLOWER_KINDS` of a design's kind), each with
 * what the resolver reads of them (DG-605: and `artRefs`, the artwork slugs a document places):
 * `{ subjects, truncated }`, `truncated` the stored kinds that
 * had more than the bound. The documents `chosen` names are in it however many are newer.
 */
export async function contentSubjects(tx, kinds, { chosen = [] } = {}) {
  const rows = [];
  const truncated = new Set();
  for (const stored of kinds) {
    const found = await tx.designRecords.followerCandidates({
      kind: stored,
      limit: MAX_FOLLOWERS_PER_KIND,
      first: chosen,
    });
    if (found.length > MAX_FOLLOWERS_PER_KIND) truncated.add(stored);
    rows.push(...found.slice(0, MAX_FOLLOWERS_PER_KIND));
  }
  const unread = rows.filter((row) => cached(row.revisionId) === undefined);
  for (let start = 0; start < unread.length; start += TEXT_SLICE) {
    const slice = unread.slice(start, start + TEXT_SLICE);
    const texts = await tx.designRecords.revisionTexts(
      slice.map((row) => row.revisionId),
    );
    for (const row of slice) {
      const text = texts.get(row.revisionId);
      const data = subjectData(row.kind, text);
      remember(row.revisionId, {
        data: lean(row.kind, data),
        artRefs: row.kind === "doc" ? decorationSlugs(text) : [],
        slideLayouts: row.kind === "story" ? slideLayoutsOf(text) : null,
        brand: brandOf(row.kind, text, data),
      });
    }
  }
  const published = rows.flatMap((row) =>
    row.publicationId ? [row.publicationId] : [],
  );
  const records = await tx.designRecords.approvedRecords(published);
  // DG-611 (RS-50 output 2026-12-19 §8.2): content that follows a folder draws that folder's
  // design system, so it counts where its nearest folder's system leads (a system based on an
  // official one reaches that one through its theme's `extends`), never as the default's.
  const folders = await nearestFolders(tx, rows);
  return {
    truncated,
    subjects: rows.map((row) => {
      const entry = cached(row.revisionId);
      const data = entry?.data ?? null;
      return {
        ...row,
        ...folderOf(folders, row),
        data,
        artRefs: entry?.artRefs ?? [],
        slideLayouts: entry?.slideLayouts ?? null,
        brand: entry?.brand ?? null,
        group: groupOf(row.kind, data),
        records: records.get(row.publicationId) ?? null,
      };
    }),
  };
}

/**
 * DG-611: what an index needs of a subject: its kind, its data and its nearest folder system.
 * design-systems.mjs `loadDesignSystems` builds its index with it too, so content that follows a
 * folder design system counts as that system's use, not the default's.
 */
export const indexSubject = (s) =>
  s.folder === undefined
    ? { kind: s.kind, data: s.data }
    : { kind: s.kind, data: s.data, folder: s.folder };

/** The current design and theme publications that can follow a theme (`documentId` is the theme). */
function designSubjects(designs, kind, documentId) {
  if (kind !== "theme") return [];
  const out = [];
  for (const entry of designs.current.values())
    if (entry.documentId !== documentId)
      out.push({
        documentId: entry.documentId,
        kind: entry.kind,
        publicationId: entry.publicationId,
        revisionId: entry.revisionId,
        headRevisionId: null,
        data: entry.manifest,
        records: entry.records,
        group: "designs",
      });
  return out;
}

/** Each of `subjects` that reaches the target under `loaded`, with its outcome and link. */
async function classified(subjects, loaded, target) {
  const out = [];
  for (const subject of subjects) {
    const resolution = await resolveSubject(subject, loaded, { view: "live" });
    const found = resolution && followOutcome(resolution.chain, target);
    if (found) out.push({ ...subject, ...found });
  }
  return out;
}

/** The look a client draws a sample with: the content-root CSS of both schemes, deduplicated. */
function looks() {
  const known = new Map();
  return {
    of(resolution) {
      if (!resolution?.effective) return null;
      const root = emitThemeRoot(resolution.effective);
      const value = {
        attributes: root.attributes,
        light: { style: root.light.style },
        dark: { style: root.dark.style },
      };
      const id = createHash("sha256")
        .update(JSON.stringify(value))
        .digest("hex")
        .slice(0, 16);
      if (!known.has(id)) known.set(id, { id, ...value });
      return id;
    },
    list: () => [...known.values()],
  };
}

const versionIn = (resolution, target) =>
  resolution?.chain?.find(
    (entry) => entry.kind === target.kind && entry.name === target.name,
  )?.version ?? null;

/**
 * The groups of the classified followers `found`, with samples the reader may read, each drawn
 * by the async `pair(subject)` (`{ before, after }` resolutions, `after` of a follower that stays
 * as if it had moved) and versioned by `versionOf(resolution)`; and `listed`, the list of `staying`.
 *
 * DG-552: of a group the samples are the documents `chosen` (ids) names, in that order; Atlas
 * picks followers itself only when none of them follows the design and may be read.
 */
async function followerGroups(
  tx,
  {
    groupNames,
    found,
    staying,
    truncated,
    sampleLimit,
    lookList,
    mayRead,
    pair,
    versionOf,
    chosen = [],
  },
) {
  const titles = await tx.designRecords.documentFacts(
    found.filter((s) => s.group === "designs").map((s) => s.documentId),
  );
  const titled = (s) => s.title ?? titles.get(s.documentId)?.title ?? "";
  const groups = {};
  for (const group of groupNames) {
    const members = found.filter((s) => s.group === group);
    const samples = [];
    const drawn = members.filter((m) => m.outcome !== "pinned");
    const own = chosen.flatMap(
      (id) => drawn.find((m) => m.documentId === id) ?? [],
    );
    let attempts = 0;
    for (const s of [
      ...own,
      ...drawn.filter((m) => m.outcome === "follows" && !own.includes(m)),
      ...drawn.filter((m) => m.outcome === "stays" && !own.includes(m)),
    ]) {
      if (samples.length >= sampleLimit) break;
      if (!own.includes(s)) {
        if (samples.some((sample) => chosen.includes(sample.documentId))) break;
        if (attempts >= SAMPLE_ATTEMPTS) break;
        attempts += 1;
      }
      if (!(await mayRead(s))) continue;
      const { before, after } = await pair(s);
      samples.push({
        kind: s.kind,
        documentId: s.documentId,
        title: titled(s),
        publicationId: s.publicationId,
        revisionId: s.revisionId,
        outcome: s.outcome,
        current: {
          version: versionOf(before),
          look: lookList.of(before),
        },
        proposed: {
          version: versionOf(after),
          look: lookList.of(after),
        },
      });
    }
    groups[group] = {
      count: members.filter((m) => m.outcome === "follows").length,
      stays: members.filter((m) => m.outcome === "stays").length,
      pinned: members.filter((m) => m.outcome === "pinned").length,
      // Designs come from the design index, which refuses rather than truncates.
      complete: !truncated.has(GROUP_KIND[group]),
      samples,
    };
  }
  // Whatever a major leaves behind, designs first, as far as this reader may read them.
  const items = [];
  let attempts = 0;
  for (const s of staying) {
    if (items.length >= MAX_LISTED || attempts >= LIST_ATTEMPTS) break;
    attempts += 1;
    if (!(await mayRead(s))) continue;
    items.push({
      kind: s.kind,
      documentId: s.documentId,
      title: titled(s),
      version: s.version ?? s.link.version,
    });
  }
  return {
    groups,
    listed: {
      total: staying.length,
      complete: attempts >= staying.length,
      items,
    },
  };
}

/**
 * The report of one proposed design (the `at`th of `indexes`' proposed ones) over `subjects`:
 * `{ kind, name, currentVersion, proposedVersion, step, followers, contrastDrops,
 * staysOnOldMajor, manifests }`.
 */
async function memberReport(
  tx,
  { indexes, at, subjects, truncated, lookList, mayRead, chosen },
) {
  const own = indexes.own[at];
  const { kind, name, documentId, manifest } = indexes.next[at];
  const target = { kind, name, version: manifest.version };
  const currentVersion = own?.version ?? null;
  const step = currentVersion
    ? versionStep(currentVersion, manifest.version)
    : null;
  const found = await classified(
    subjects.filter(
      (s) =>
        s.documentId !== documentId && FOLLOWER_GROUPS[kind].includes(s.group),
    ),
    indexes.proposed,
    target,
  );
  const { groups, listed } = await followerGroups(tx, {
    groupNames: FOLLOWER_GROUPS[kind],
    found,
    staying: step === "major" ? found.filter((s) => s.outcome === "stays") : [],
    truncated,
    sampleLimit: kind === "theme" ? THEME_SAMPLES : DESIGN_SAMPLES,
    lookList,
    mayRead,
    pair: async (s) => ({
      before: await resolveSubject(s, indexes.current, { view: "live" }),
      after:
        s.outcome === "stays"
          ? await resolveSubject(
              { ...s, records: withoutRecord(s.records, kind) },
              indexes.followed,
              { view: "live" },
            )
          : await resolveSubject(s, indexes.proposed, { view: "live" }),
    }),
    versionOf: (resolution) => versionIn(resolution, target),
    chosen,
  });
  return {
    kind,
    name,
    currentVersion,
    proposedVersion: manifest.version,
    step,
    followers: groups,
    contrastDrops:
      kind === "theme" ? await themeContrastDrops(indexes, own, manifest) : [],
    staysOnOldMajor: listed,
    manifests:
      kind === "theme"
        ? null
        : { current: own?.manifest ?? null, proposed: manifest },
  };
}

/**
 * A report's body for the proposal of `manifest` to design document `documentId` of `kind`. A
 * follower a major leaves on the old version is sampled as if it had moved, so a reviewer sees
 * what the move would do; `staysOnOldMajor` lists what actually stays. `package` and `members`
 * are a theme package's (`packageImpactReport`). `chosen` are the ids of the documents the design
 * is tried out on (design-samples.mjs).
 */
export async function impactReport(
  tx,
  { kind, documentId, manifest, readable, tenantId, mayRead, chosen = [] },
) {
  const designs = await loadDesignEntries(tx, tenantId);
  const content = await contentSubjects(tx, FOLLOWER_KINDS[kind], { chosen });
  const subjects = [
    ...designSubjects(designs, kind, documentId),
    ...content.subjects.filter((row) => row.documentId !== documentId),
  ];
  const indexes = await impactIndexes(tx, designs, {
    proposed: [{ kind, documentId, manifest }],
    readable,
    subjects: subjects.map(indexSubject),
  });
  const lookList = looks();
  const report = await memberReport(tx, {
    indexes,
    at: 0,
    subjects,
    truncated: content.truncated,
    lookList,
    mayRead,
    chosen,
  });
  return { ...report, looks: lookList.list(), package: null, members: [] };
}

/**
 * DG-547 (RS-41 build plan §4 "Impact"): the report of a theme package proposal. `manifest` is
 * the proposed package, `proposed` its changed members (`[{ kind, documentId, manifest }]`,
 * theme first), `current` the package's current manifest, `check` the version rule's result
 * (package-plan.mjs).
 *
 * `members` holds each changed member's own report; the top level counts each document once,
 * by what happens to it as a whole: `count` when it takes any proposed version, `stays` when it
 * stays on an older one, `pinned` when it is pinned. A theme also reaches the content on the
 * package's unchanged designs, through the proposed package version. `staysOnOldMajor` lists
 * everything a package major holds back, also when no design it draws changes its own major.
 */
export async function packageImpactReport(
  tx,
  {
    documentId,
    manifest,
    current,
    proposed,
    check,
    readable,
    tenantId,
    mayRead,
    chosen = [],
  },
) {
  const designs = await loadDesignEntries(tx, tenantId);
  const step = current ? versionStep(current.version, manifest.version) : null;
  const kinds = new Set(proposed.flatMap((p) => FOLLOWER_KINDS[p.kind]));
  // A package major holds back the content on every design of the package.
  if (step === "major")
    for (const member of packageMembers(current))
      if (member.kind !== "theme")
        for (const kind of FOLLOWER_KINDS[member.kind]) kinds.add(kind);
  const content = await contentSubjects(tx, [...kinds], { chosen });
  const theme = proposed.find((p) => p.kind === "theme");
  const changed = new Set(proposed.map((p) => p.documentId));
  const subjects = [
    ...designSubjects(designs, theme?.kind ?? null, theme?.documentId).filter(
      (s) => !changed.has(s.documentId),
    ),
    ...content.subjects,
  ];
  const indexes = await impactIndexes(tx, designs, {
    proposed,
    packageVersion: { documentId, manifest },
    readable,
    subjects: subjects.map(indexSubject),
  });
  const lookList = looks();
  const members = [];
  for (const at of proposed.keys())
    members.push(
      await memberReport(tx, {
        indexes,
        at,
        subjects,
        truncated: content.truncated,
        lookList,
        mayRead,
        chosen,
      }),
    );
  const titles = await tx.designRecords.documentFacts(
    indexes.next.map((next) => next.documentId),
  );
  const targets = indexes.next.map(({ kind, name, version }) => ({
    kind,
    name,
    version,
  }));
  const found = [];
  for (const subject of subjects) {
    const resolution = await resolveSubject(subject, indexes.proposed, {
      view: "live",
    });
    const held = resolution?.package?.heldBack === manifest.version;
    const outcomes = targets
      .map((target) => followOutcome(resolution?.chain, target)?.outcome)
      .filter(Boolean);
    if (!held && !outcomes.length) continue;
    found.push({
      ...subject,
      version: versionOfPackage(resolution, manifest),
      held,
      outcome: held
        ? "stays"
        : (["follows", "stays", "pinned"].find((o) => outcomes.includes(o)) ??
          "stays"),
    });
  }
  const groupNames = PACKAGE_GROUPS.filter(
    (group) =>
      found.some((s) => s.group === group) ||
      proposed.some((p) => FOLLOWER_GROUPS[p.kind].includes(group)),
  );
  const { groups, listed } = await followerGroups(tx, {
    groupNames,
    found,
    staying: step === "major" ? found.filter((s) => s.outcome === "stays") : [],
    truncated: content.truncated,
    sampleLimit: THEME_SAMPLES,
    lookList,
    mayRead,
    pair: async (s) => ({
      before: await resolveSubject(s, indexes.current, { view: "live" }),
      // Moved to the proposed package: what content that was never approved draws on it.
      after: await resolveSubject(
        s.outcome === "stays" ? { ...s, records: null } : s,
        s.outcome === "stays" ? indexes.followed : indexes.proposed,
        { view: "live" },
      ),
    }),
    versionOf: (resolution) => versionOfPackage(resolution, manifest),
    chosen,
  });
  return {
    kind: "design-package",
    name: manifest.package,
    currentVersion: current?.version ?? null,
    proposedVersion: manifest.version,
    step,
    followers: groups,
    looks: lookList.list(),
    contrastDrops: members.flatMap((m) => m.contrastDrops),
    staysOnOldMajor: listed,
    manifests: null,
    package: {
      required: check?.required ?? null,
      reasons: (check?.reasons ?? [])
        .slice(0, MAX_LISTED)
        .map((reason) => reason.message),
    },
    // DG-326: a design is named by its document's title, as the Design area names it.
    members: members.map(({ contrastDrops: _drops, ...member }, at) => ({
      ...member,
      title: titles.get(indexes.next[at].documentId)?.title ?? null,
    })),
  };
}

/**
 * The version a package report names of a document: the package version its design resolves
 * through, else (a diagram, a design) its theme's version when that is the package's theme.
 */
function versionOfPackage(resolution, manifest) {
  return (
    resolution?.package?.version ??
    versionIn(resolution, { kind: "theme", name: manifest.theme })
  );
}

/** Every contrast pair of the theme itself the proposal takes below its threshold, per scheme. */
async function themeContrastDrops(indexes, own, manifest) {
  const kind = "theme";
  const before = own
    ? await resolveSubject(
        {
          kind,
          data: own.manifest,
          records: own.records,
          publicationId: own.publicationId,
        },
        indexes.current,
        { view: "live" },
      )
    : null;
  const after = await resolveSubject(
    {
      kind,
      data: manifest,
      records: own?.records ?? null,
      publicationId: null,
    },
    indexes.proposed,
    { view: "live" },
  );
  return ["light", "dark"].flatMap((scheme) =>
    contrastDrops(
      before?.effective?.[scheme]?.roles,
      after?.effective?.[scheme]?.roles,
    ).map((drop) => ({ scheme, ...drop })),
  );
}

/**
 * What a publication of a design with `kind`, already written and current in this transaction,
 * did to its followers: `{ previousVersion, version, name, step, followers, complete }`, each
 * follower with `outcome`, or null when it is no newer version of the same name. `readable` is
 * the approver's `publication.read`.
 */
export async function publishedFollowers(
  tx,
  { kind, documentId, identity, previous, readable, tenantId },
) {
  if (!identity || !previous || identity.name !== previous.name) return null;
  const step = versionStep(previous.version, identity.version);
  if (!step) return null;
  // A theme's minor or patch announces nothing, so it scans nothing inside the approval.
  if (kind === "theme" && step !== "major") return null;
  const designs = await loadDesignEntries(tx, tenantId);
  const content = await contentSubjects(tx, FOLLOWER_KINDS[kind]);
  const subjects = [
    ...designSubjects(designs, kind, documentId),
    ...content.subjects.filter((row) => row.documentId !== documentId),
  ];
  const target = { kind, name: identity.name, version: identity.version };
  const followers = [];
  let withinBudget = true;
  try {
    const loaded = await followerIndex(tx, designs, {
      readable,
      subjects: subjects.map(indexSubject),
    });
    for (const subject of subjects) {
      const resolution = await resolveSubject(subject, loaded, {
        view: "live",
      });
      const found = resolution && followOutcome(resolution.chain, target);
      if (found)
        followers.push({
          ...subject,
          ...found,
          problems: resolution.problems ?? [],
        });
    }
  } catch (error) {
    // The approval stands; its report says it could not tell everyone, as a story design's does.
    if (!overBudget(error)) throw error;
    withinBudget = false;
    // All or nobody: the budget may end between two followers.
    followers.length = 0;
  }
  const titles = await tx.designRecords.documentFacts(
    followers.filter((f) => f.group === "designs").map((f) => f.documentId),
  );
  return {
    kind,
    name: identity.name,
    version: identity.version,
    previousVersion: previous.version,
    step,
    complete: withinBudget && content.truncated.size === 0,
    followers: followers.map((f) => ({
      ...f,
      title: f.title ?? titles.get(f.documentId)?.title ?? "",
      ownerId: f.ownerId ?? titles.get(f.documentId)?.ownerId ?? null,
    })),
  };
}

/**
 * The fan-out of a published design, as entries and diagnostics rows, never a write: a document
 * design tells its followers and whoever pins a lower version, as a story design does; a theme
 * reaches too many documents to tell of each minor, so only a major is announced, to those who
 * follow it. A major's entries carry the resolver's
 * problems as their diagnostics.
 */
export function fanOutOf({ kind, step, followers, version }) {
  const entries = [];
  const rows = [];
  for (const f of followers) {
    if (!f.ownerId) continue;
    const base = { ownerId: f.ownerId, documentId: f.documentId };
    if (f.outcome === "pinned") {
      if (kind !== "theme" && lowerThan(f.link.version, version))
        entries.push({ ...base, event: "template-published" });
      continue;
    }
    if (step !== "major") {
      if (kind !== "theme")
        entries.push({ ...base, event: "template-published" });
      continue;
    }
    const diagnostics = f.problems.map((problem) => ({
      slide: null,
      ...problem,
    }));
    rows.push({
      documentId: f.documentId,
      revisionId: f.revisionId,
      valid: diagnostics.length === 0,
      diagnosticTotal: Math.min(diagnostics.length, 1000000),
      diagnostics,
      // The approval alone knows this: the inbox line says it, whatever happens to the follower.
      outcome: f.outcome,
    });
    entries.push({ ...base, event: "template-migration" });
  }
  return { entries, rows };
}

function lowerThan(version, than) {
  return version !== than && versionStep(version, than) !== null;
}

/** A major's report, bounded as the story design's: what the approver may read. */
export async function designMigrationReport(result, { mayRead }) {
  if (!result || result.step !== "major") return null;
  const followers = [];
  let attempts = 0;
  let withinBudget = true;
  const counted = { follows: 0, stays: 0, pinned: 0 };
  for (const f of result.followers) counted[f.outcome] += 1;
  for (const f of result.followers) {
    if (f.outcome === "pinned") continue;
    if (followers.length >= MAX_LISTED || attempts >= LIST_ATTEMPTS) break;
    attempts += 1;
    let may;
    try {
      may = await mayRead(f);
    } catch (error) {
      if (!overBudget(error)) throw error;
      withinBudget = false;
      break;
    }
    if (!may) continue;
    followers.push({
      kind: f.kind,
      documentId: f.documentId,
      title: f.title,
      version: f.link.version,
      stays: f.outcome === "stays",
      diagnosticTotal: f.problems.length,
    });
  }
  return {
    kind: result.kind,
    name: result.name,
    version: result.version,
    previousVersion: result.previousVersion,
    // The counts stand or fall with the scan alone; a list that stops early leaves them exact.
    complete: result.complete,
    listStopped:
      !withinBudget ||
      !result.complete ||
      attempts < counted.follows + counted.stays,
    follows: counted.follows,
    stays: counted.stays,
    pinned: counted.pinned,
    followers,
  };
}

/**
 * `authorized(action, resource)` as a predicate over a follower: its publication's
 * `publication.read`, or for a document never published its head's `document.read`. A refusal
 * is false; infrastructure errors propagate.
 */
export function followerReader(authorized) {
  return async (subject) => {
    try {
      await (subject.publicationId
        ? authorized("publication.read", {
            kind: "publication",
            id: subject.publicationId,
          })
        : authorized("document.read", {
            kind: "document",
            id: subject.documentId,
            revisionId: subject.headRevisionId,
          }));
      return true;
    } catch (e) {
      if (isRefusal(e)) return false;
      throw e;
    }
  };
}

/**
 * DG-608 (C7): a report's `followers` added up over its groups, `{ follows, stays, pinned,
 * complete }`: each document sits in one group, so each counts once. `complete` is false when a
 * kind had more documents than the bound.
 */
export function followerCounts(followers) {
  const counts = { follows: 0, stays: 0, pinned: 0, complete: true };
  for (const group of Object.values(followers ?? {})) {
    counts.follows += group.count;
    counts.stays += group.stays;
    counts.pinned += group.pinned;
    counts.complete &&= group.complete;
  }
  return counts;
}

/** A proposal text with no manifest is no report. */
export function requireManifest(manifest) {
  if (!manifest || typeof manifest.version !== "string")
    throw new StoreError("invalid-content");
  return manifest;
}
