import { createHash } from "node:crypto";
import { emitThemeRoot } from "../../src/spec/theme-css.mjs";
import { contrastDrops } from "../../src/spec/colour-contrast.mjs";
import {
  followerIndex,
  impactIndexes,
  loadDesignEntries,
  resolveSubject,
  subjectData,
  withoutRecord,
} from "./design-resolution.mjs";
import { versionStep } from "./story-templates.mjs";
import { StoreError } from "./store-errors.mjs";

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
 * The documents that can follow a design of `kind`, each with what the resolver reads of them:
 * `{ subjects, truncated }`, `truncated` the stored kinds that had more than the bound.
 */
export async function contentSubjects(tx, kind) {
  const rows = [];
  const truncated = new Set();
  for (const stored of FOLLOWER_KINDS[kind]) {
    const found = await tx.designRecords.followerCandidates({
      kind: stored,
      limit: MAX_FOLLOWERS_PER_KIND,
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
    for (const row of slice)
      remember(
        row.revisionId,
        lean(row.kind, subjectData(row.kind, texts.get(row.revisionId))),
      );
  }
  const published = rows.flatMap((row) =>
    row.publicationId ? [row.publicationId] : [],
  );
  const records = await tx.designRecords.approvedRecords(published);
  return {
    truncated,
    subjects: rows.map((row) => {
      const data = cached(row.revisionId) ?? null;
      return {
        ...row,
        data,
        group: groupOf(row.kind, data),
        records: records.get(row.publicationId) ?? null,
      };
    }),
  };
}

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
function classified(subjects, loaded, target) {
  const out = [];
  for (const subject of subjects) {
    const resolution = resolveSubject(subject, loaded, { view: "live" });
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
 * A report's body for the proposal of `manifest` to design document `documentId` of `kind`. A
 * follower a major leaves on the old version is sampled as if it had moved, so a reviewer sees
 * what the move would do; `staysOnOldMajor` lists what actually stays.
 */
export async function impactReport(
  tx,
  { kind, documentId, manifest, readable, tenantId, mayRead },
) {
  const designs = await loadDesignEntries(tx, tenantId);
  const content = await contentSubjects(tx, kind);
  const subjects = [
    ...designSubjects(designs, kind, documentId),
    ...content.subjects.filter((row) => row.documentId !== documentId),
  ];
  const indexes = await impactIndexes(tx, designs, {
    kind,
    documentId,
    manifest,
    readable,
    subjects: subjects.map((s) => ({ kind: s.kind, data: s.data })),
  });
  const name = indexes.next.name;
  const target = { kind, name, version: manifest.version };
  const currentVersion = indexes.own?.version ?? null;
  const step = currentVersion
    ? versionStep(currentVersion, manifest.version)
    : null;
  const found = classified(subjects, indexes.proposed, target);
  const titles = await tx.designRecords.documentFacts(
    found.filter((s) => s.group === "designs").map((s) => s.documentId),
  );
  const titled = (s) => s.title ?? titles.get(s.documentId)?.title ?? "";
  const lookList = looks();
  const groups = {};
  const sampleLimit = kind === "theme" ? THEME_SAMPLES : DESIGN_SAMPLES;
  for (const group of FOLLOWER_GROUPS[kind]) {
    const members = found.filter((s) => s.group === group);
    const samples = [];
    let attempts = 0;
    for (const s of [
      ...members.filter((m) => m.outcome === "follows"),
      ...members.filter((m) => m.outcome === "stays"),
    ]) {
      if (samples.length >= sampleLimit || attempts >= SAMPLE_ATTEMPTS) break;
      attempts += 1;
      if (!(await mayRead(s))) continue;
      const before = resolveSubject(s, indexes.current, { view: "live" });
      const after =
        s.outcome === "stays"
          ? resolveSubject(
              { ...s, records: withoutRecord(s.records, kind) },
              indexes.followed,
              { view: "live" },
            )
          : resolveSubject(s, indexes.proposed, { view: "live" });
      samples.push({
        kind: s.kind,
        documentId: s.documentId,
        title: titled(s),
        publicationId: s.publicationId,
        revisionId: s.revisionId,
        outcome: s.outcome,
        current: {
          version: versionIn(before, target),
          look: lookList.of(before),
        },
        proposed: {
          version: versionIn(after, target),
          look: lookList.of(after),
        },
      });
    }
    groups[group] = {
      count: members.filter((m) => m.outcome === "follows").length,
      stays: members.filter((m) => m.outcome === "stays").length,
      pinned: members.filter((m) => m.outcome === "pinned").length,
      // Designs come from the design index, which refuses rather than truncates.
      complete: !content.truncated.has(GROUP_KIND[group]),
      samples,
    };
  }
  // Whatever a major leaves behind, designs first, as far as this reader may read them.
  const staying =
    step === "major" ? found.filter((s) => s.outcome === "stays") : [];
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
      version: s.link.version,
    });
  }
  return {
    kind,
    name,
    currentVersion,
    proposedVersion: manifest.version,
    step,
    followers: groups,
    looks: lookList.list(),
    contrastDrops:
      kind === "theme" ? themeContrastDrops(indexes, kind, manifest) : [],
    staysOnOldMajor: {
      total: staying.length,
      complete: attempts >= staying.length,
      items,
    },
    manifests:
      kind === "theme"
        ? null
        : { current: indexes.own?.manifest ?? null, proposed: manifest },
  };
}

/** Every contrast pair of the theme itself the proposal takes below its threshold, per scheme. */
function themeContrastDrops(indexes, kind, manifest) {
  const { own } = indexes;
  const before = own
    ? resolveSubject(
        {
          kind,
          data: own.manifest,
          records: own.records,
          publicationId: own.publicationId,
        },
        indexes.current,
        { view: "live" },
      )?.effective
    : null;
  const after = resolveSubject(
    {
      kind,
      data: manifest,
      records: own?.records ?? null,
      publicationId: null,
    },
    indexes.proposed,
    { view: "live" },
  )?.effective;
  return ["light", "dark"].flatMap((scheme) =>
    contrastDrops(before?.[scheme]?.roles, after?.[scheme]?.roles).map(
      (drop) => ({ scheme, ...drop }),
    ),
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
  const content = await contentSubjects(tx, kind);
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
      subjects: subjects.map((s) => ({ kind: s.kind, data: s.data })),
    });
    for (const subject of subjects) {
      const resolution = resolveSubject(subject, loaded, { view: "live" });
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
 * Whether `error` says this person may not do this, in any of the words the policy facts use. A
 * display hint or a sample turns it into false; anything else is a failure and propagates.
 */
const REFUSALS = Object.freeze([
  "not-found",
  "forbidden",
  "invalid-input",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);
export function isRefusal(error) {
  return error instanceof StoreError && REFUSALS.includes(error.code);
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

/** A proposal text with no manifest is no report. */
export function requireManifest(manifest) {
  if (!manifest || typeof manifest.version !== "string")
    throw new StoreError("invalid-content");
  return manifest;
}
