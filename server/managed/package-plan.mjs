/**
 * DG-547 (RS-41 build plan 2026-12-06 §4): what proposing a theme package draft would publish.
 * One computation for the submit (which appends the stepped texts and snapshots the result), a
 * dry run's `packageBump` and the impact report, so all three say the same.
 *
 * The person sets the package: its version, label and description and which designs it names.
 * The server sets every member version line (lead decision 2026-12-07): a changed member keeps
 * the version its draft declares when that version may follow its published one, and otherwise
 * gets the smallest that may; every other member is at its current publication. A member draft
 * that differs from its publication in nothing but the version is unchanged.
 *
 * DG-548: a package may hold designs that do not exist yet, and may itself be new. A draft of
 * such a design is its own member document and has no publication it is based on (`isNewDesign`);
 * the version it declares is its first. A new package has no current version (`current` null):
 * any release may be its first one, and its name must be free.
 *
 * Read only: every read goes through `tx`.
 *
 * Exports
 * - `isNewDesign(draft)` whether a member draft is of a design that does not exist yet.
 * - `memberDraftTexts(tx, packageDraftId, replace)` the live member drafts with their texts.
 * - `proposalSnapshot(tx, proposalId)` the member snapshot of a package proposal.
 * - `withPackageMembers(tx, dto)` a package proposal's single read with its `packageMembers`.
 * - `packageDocuments(tx, {...})` the documents a plan can touch, for the submit's locks.
 * - `packagePlan(tx, {...})` the plan.
 * - `packageBump(plan)` a plan as a dry run answers it.
 * - `requirePlan(plan)` refuses a plan that cannot be proposed.
 */
import { StoreError } from "./store-errors.mjs";
import {
  checkDesignPublication,
  checkPackagePublication,
  versionStep,
} from "./design-versions.mjs";
import {
  DESIGN_WORDS,
  effectivePair,
  loadDesignEntries,
  subjectData,
} from "./design-resolution.mjs";
import { designDraftText } from "./design-draft-text.mjs";
import { FIRST_VERSION } from "./design-start.mjs";
import {
  packageMembers,
  parsePackage,
  sameExceptVersion,
  stepVersion,
  withDesignVersion,
  withMemberVersions,
} from "./design-packages.mjs";

const NAME_KEY = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
});
export const MEMBER_WORDS = DESIGN_WORDS;
const keyOf = (kind, name) => `${kind}\u0000${name}`;
const RANK = Object.freeze({ patch: 1, minor: 2, major: 3 });
/** The most sentences one refusal carries. */
const MAX_REASONS = 20;

/** DG-548: whether member `draft` is of a design that is not published under any document yet. */
export const isNewDesign = (draft) =>
  draft.basePublicationId === null && draft.memberDocumentId === draft.draftId;

/** The publications of the rows or drafts that name one, by id. */
async function publicationsById(tx, ids) {
  return new Map(
    (await tx.designRecords.publications(ids.filter((id) => id !== null))).map(
      (pub) => [pub.publicationId, pub],
    ),
  );
}

/**
 * The live member drafts of package draft `packageDraftId`, `[{ memberDocumentId, draftId, kind,
 * revisionId, basePublicationId, text }]`. `replace` maps a draft's document id to the text a dry
 * run would save.
 */
export async function memberDraftTexts(
  tx,
  packageDraftId,
  replace = new Map(),
) {
  const rows = (
    await tx.designRecords.packageDraftMembers(packageDraftId)
  ).filter((row) => row.live);
  const texts = await tx.designRecords.revisionTexts(
    rows.map((row) => row.headRevisionId),
  );
  return rows.map((row) => ({
    memberDocumentId: row.memberDocumentId,
    draftId: row.memberDraftId,
    kind: row.kind,
    revisionId: row.headRevisionId,
    basePublicationId: row.basePublicationId,
    text: replace.get(row.memberDraftId) ?? texts.get(row.headRevisionId) ?? "",
  }));
}

/**
 * The member snapshot of package proposal `proposalId`: `{ rows, isChanged, drafts }`. A row whose
 * submitted revision is its expected publication's own is a member the proposal adds or removes;
 * every other row is `isChanged`, and `drafts` holds those as `packagePlan` takes them. DG-548: a
 * design the proposal publishes for the first time is one of those.
 */
export async function proposalSnapshot(tx, proposalId) {
  const rows = await tx.designRecords.proposalMembers(proposalId);
  const published = await publicationsById(
    tx,
    rows.map((row) => row.expectedPublicationId),
  );
  const isChanged = (row) =>
    published.get(row.expectedPublicationId)?.revisionId !==
    row.submittedRevisionId;
  const changed = rows.filter(isChanged);
  const texts = await tx.designRecords.revisionTexts(
    changed.map((row) => row.submittedRevisionId),
  );
  return {
    rows,
    isChanged,
    drafts: changed.map((row) => ({
      memberDocumentId: row.memberDocumentId,
      draftId: row.submittedDocumentId,
      kind: row.kind,
      revisionId: row.submittedRevisionId,
      basePublicationId: row.expectedPublicationId,
      text: texts.get(row.submittedRevisionId) ?? "",
    })),
  };
}

/**
 * `dto` (a `ReviewProposal`, its read decided), a theme package's with `packageMembers`: the
 * designs it changes, adds or removes, the theme first.
 */
export async function withPackageMembers(tx, dto) {
  if (dto.kind !== "design-package") return dto;
  const texts = await tx.designRecords.revisionTexts([dto.submittedRevisionId]);
  dto.packageMembers = await proposedMembers(tx, {
    proposalId: dto.id,
    text: texts.get(dto.submittedRevisionId) ?? "",
  });
  return dto;
}
/**
 * The `PackageProposalMember`s of package proposal `proposalId` with package text `text`. Read
 * from the snapshot alone, so a decided proposal answers what it answered when it was open; only
 * a member's `title` is its document's current one (DG-326).
 */
async function proposedMembers(tx, { proposalId, text }) {
  const { rows, isChanged } = await proposalSnapshot(tx, proposalId);
  const before = await publicationsById(
    tx,
    rows.map((row) => row.expectedPublicationId),
  );
  const texts = await tx.designRecords.revisionTexts([
    ...new Set(
      rows.flatMap((row) => [
        ...(row.expectedPublicationId === null
          ? []
          : [before.get(row.expectedPublicationId).revisionId]),
        row.submittedRevisionId,
      ]),
    ),
  ]);
  // DG-326: a design is named by its document's title, as the Design area names it.
  const titles = await tx.designRecords.documentFacts(
    rows.map((row) => row.memberDocumentId),
  );
  const { manifest } = parsePackage(text);
  const order = new Map(
    (manifest ? packageMembers(manifest) : []).map((m, at) => [
      keyOf(m.kind, m.name),
      at,
    ]),
  );
  return rows
    .map((row) => {
      const { kind } = row;
      const first = row.expectedPublicationId === null;
      const next = subjectData(kind, texts.get(row.submittedRevisionId) ?? "");
      const current = first
        ? null
        : subjectData(
            kind,
            texts.get(before.get(row.expectedPublicationId).revisionId) ?? "",
          );
      const name = (current ?? next)?.[NAME_KEY[kind]] ?? null;
      const at = order.get(keyOf(kind, name)) ?? Infinity;
      const change =
        !first && isChanged(row)
          ? "changed"
          : at === Infinity
            ? "removed"
            : "added";
      return {
        at,
        member: {
          documentId: row.memberDocumentId,
          kind,
          name,
          title: titles.get(row.memberDocumentId)?.title ?? null,
          change,
          currentVersion:
            change === "added" ? null : (current?.version ?? null),
          proposedVersion:
            change === "removed" ? null : (next?.version ?? null),
          submittedRevisionId: row.submittedRevisionId,
          expectedPublicationId: row.expectedPublicationId,
        },
      };
    })
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map(({ member }) => member);
}

/**
 * The ids of the documents that `packagePlan` can name for package draft `packageDraftId` with
 * `text`, found without deciding what anyone may read: its live member drafts with their
 * designs, every published design the text names, and the designs of the current package version
 * that are still published. A text that is not a valid package names none; its plan is refused.
 *
 * Only for the row locks a submit takes before it plans: some of them may be designs the person
 * cannot read, so the ids never go into an answer.
 */
export async function packageDocuments(
  tx,
  { packageDocumentId, packageDraftId, text, tenantId },
) {
  const drafts = (
    await tx.designRecords.packageDraftMembers(packageDraftId)
  ).filter((row) => row.live);
  const designs = await loadDesignEntries(tx, tenantId);
  const { manifest } = parsePackage(text);
  const named = new Set(
    (manifest ? packageMembers(manifest) : []).map((m) =>
      keyOf(m.kind, m.name),
    ),
  );
  const before = designs.packages.find(
    (p) => p.documentId === packageDocumentId && p.current,
  );
  return [
    ...new Set([
      ...drafts.flatMap((row) => [row.memberDraftId, row.memberDocumentId]),
      ...[...designs.current.values()]
        .filter((entry) => named.has(keyOf(entry.kind, entry.name)))
        .map((entry) => entry.documentId),
      ...(before?.members ?? [])
        .map((m) => m.documentId)
        .filter((id) => designs.current.has(id)),
    ]),
  ];
}

/**
 * The version a changed member is published under: the draft's own when it may follow
 * `previousVersion`, else the smallest step that may. `next` is its effective manifest.
 */
export function memberVersion(kind, pair) {
  const check = (version) =>
    checkDesignPublication(kind, pair.previous, { ...pair.next, version });
  const declared = check(pair.next.version);
  if (declared.ok) return { version: pair.next.version, check: declared };
  for (const step of ["patch", "minor", "major"]) {
    const version = stepVersion(pair.previousVersion, step);
    const result = version && check(version);
    if (result?.ok) return { version, check: result };
  }
  return null;
}

/**
 * A sentence for each of `drafts` that was edited although the package names no such design
 * (`entries`): it would be left out without a word. Edited means it differs, beyond its version,
 * from the publication it began on; that design may have been published again since.
 */
async function editedOutside(tx, drafts, entries) {
  const named = new Set(entries.map((e) => e.documentId));
  const outside = drafts.filter((d) => !named.has(d.memberDocumentId));
  if (!outside.length) return [];
  const starts = await publicationsById(
    tx,
    outside.map((d) => d.basePublicationId),
  );
  const texts = await tx.designRecords.revisionTexts(
    [...starts.values()].map((pub) => pub.revisionId),
  );
  return outside.flatMap((draft) => {
    const { kind, revisionId } = starts.get(draft.basePublicationId);
    const start = texts.get(revisionId) ?? "";
    if (sameExceptVersion(draft.text, designDraftText(start).text)) return [];
    const name = subjectData(kind, start)?.[NAME_KEY[kind]];
    return [
      `The draft of the ${MEMBER_WORDS[kind]} ${name} has changes, but the theme package does not include it. Add it to the package, or delete that draft.`,
    ];
  });
}

/**
 * DG-548: the new designs among `drafts` as entries like a published design's, by kind and name,
 * and why one of them cannot be proposed: `{ fresh, problems }`. `taken` holds the published
 * designs by kind and name.
 */
function newDesigns(drafts, { named, taken }) {
  const fresh = new Map();
  const problems = [];
  for (const draft of drafts) {
    const word = MEMBER_WORDS[draft.kind];
    const manifest = subjectData(draft.kind, draft.text);
    if (!manifest) {
      problems.push(
        `The draft of a new ${word} is not valid. Fix its diagnostics and save it.`,
      );
      continue;
    }
    const name = manifest[NAME_KEY[draft.kind]];
    const key = keyOf(draft.kind, name);
    if (taken.has(key))
      problems.push(
        `A ${word} named ${name} already exists. Give the new one another name, in its draft and in the package.`,
      );
    else if (fresh.has(key))
      problems.push(
        `Two new drafts are both the ${word} ${name}. Rename one, or delete it.`,
      );
    else if (!named.has(key))
      problems.push(
        `The new ${word} ${name} is not in the theme package. Add it to the package, or delete that draft.`,
      );
    else
      fresh.set(key, {
        kind: draft.kind,
        name,
        version: manifest.version,
        documentId: draft.draftId,
        publicationId: null,
        revisionId: draft.revisionId,
        manifest,
        draft,
      });
  }
  return { fresh, problems };
}

/**
 * The plan of proposing package draft `text` of package document `packageDocumentId` with the
 * member `drafts` (`memberDraftTexts`), over the designs `readable` admits. DG-548: `newPackage`
 * says that the package is not published yet; `packageDocumentId` is then its draft's id.
 *
 * `{ manifest, text, current, members, check, suggested, stale, problems }`
 * - `manifest`, `text` the package as it would be published, member lines set; `manifest` null
 *   when the draft is not a valid package.
 * - `current` the package's current entry (design-packages.mjs `packageEntries`), null for a new
 *   package.
 * - `members` what differs from the current version, the theme first: `{ change, kind, name,
 *   memberDocumentId, publicationId, revisionId, previousVersion, version, reasons }`, `change`
 *   `changed` (also with `draftId`, `draftRevisionId`, `text`, `stepped`, `manifest`), `added` or
 *   `removed` (as published now). `publicationId` is the member's current publication. DG-548: a
 *   design published for the first time is `added` and has its draft's fields as a changed one
 *   does, with `publicationId` null.
 * - `check` `checkPackagePublication`'s result, `suggested` the version it asks for at least.
 * - `stale` the members whose draft is based on an overtaken publication.
 * - `problems` plain sentences; none means it can be proposed.
 */
export async function packagePlan(
  tx,
  { packageDocumentId, newPackage = false, text, drafts, readable, tenantId },
) {
  const problems = [];
  const done = (extra) => ({
    manifest: null,
    text,
    current: null,
    members: [],
    check: null,
    suggested: null,
    stale: [],
    problems,
    ...extra,
  });
  const designs = await loadDesignEntries(tx, tenantId);
  const current =
    designs.packages.find(
      (p) => p.documentId === packageDocumentId && p.current,
    ) ?? null;
  if (!current && !newPackage) throw new StoreError("not-found");
  const parsed = parsePackage(text);
  if (!parsed.manifest) {
    problems.push(
      ...parsed.diagnostics.map((d) => d.message),
      "The theme package is not valid. Fix it and propose it again.",
    );
    return done({ current });
  }
  const named = packageMembers(parsed.manifest);
  const published = new Map();
  for (const entry of designs.current.values())
    published.set(keyOf(entry.kind, entry.name), entry);
  const before = new Map(
    (current?.members ?? []).map((m) => [keyOf(m.kind, m.name), m]),
  );
  const held = new Set(named.map((m) => keyOf(m.kind, m.name)));

  const unpublished = newDesigns(drafts.filter(isNewDesign), {
    named: held,
    taken: published,
  });
  problems.push(...unpublished.problems);
  if (
    !current &&
    designs.packages.some(
      (p) => p.current && p.name === parsed.manifest.package,
    )
  )
    problems.push(
      `A theme package named ${parsed.manifest.package} already exists. Give the new one another name.`,
    );
  if (problems.length)
    return done({ current, manifest: parsed.manifest, text });

  // Which design each named member is, and that it belongs to no other package.
  const memberships = await tx.designRecords.packageMemberships(
    named
      .map((m) => published.get(keyOf(m.kind, m.name))?.documentId)
      .filter(Boolean),
  );
  const entries = [];
  for (const member of named) {
    const key = keyOf(member.kind, member.name);
    const entry = published.get(key) ?? unpublished.fresh.get(key);
    const other = entry && memberships.get(entry.documentId);
    const what = `The ${MEMBER_WORDS[member.kind]} ${member.name}`;
    if (!entry)
      problems.push(
        `${what} is not published. Publish it first, or remove it from the package.`,
      );
    else if (other && other.packageDocumentId !== packageDocumentId)
      problems.push(
        `${what} belongs to another theme package. A design is in one package only.`,
      );
    else entries.push(entry);
  }
  if (current && parsed.manifest.package !== current.name)
    problems.push("A theme package keeps its name.");
  if (problems.length)
    return done({ current, manifest: parsed.manifest, text });

  // The member drafts that change something, theme first: the designs draw on its new version.
  const byMember = new Map(drafts.map((d) => [d.memberDocumentId, d]));
  const publishedTexts = await tx.designRecords.revisionTexts(
    entries
      .filter((e) => !e.draft && byMember.has(e.documentId))
      .map((e) => e.revisionId),
  );
  problems.push(
    ...(await editedOutside(
      tx,
      drafts.filter((d) => !isNewDesign(d)),
      entries,
    )),
  );
  const stale = [];
  const versions = new Map(
    entries.map((e) => [keyOf(e.kind, e.name), e.version]),
  );
  const manifests = new Map();
  const remember = (kind, name, version, manifest) =>
    manifests.set(`${keyOf(kind, name)}\u0000${version}`, manifest);
  const proposed = [];
  const changed = new Map();
  const packageVersion = () => ({
    documentId: packageDocumentId,
    manifest: parsed.manifest,
  });
  for (const entry of entries) {
    if (entry.draft) {
      await addNew(entry);
      continue;
    }
    const draft = byMember.get(entry.documentId);
    if (!draft) continue;
    const start = designDraftText(publishedTexts.get(entry.revisionId) ?? "");
    if (sameExceptVersion(draft.text, start.text)) continue;
    const word = MEMBER_WORDS[entry.kind];
    if (draft.basePublicationId !== entry.publicationId) {
      stale.push({ kind: entry.kind, name: entry.name });
      continue;
    }
    const manifest = subjectData(entry.kind, draft.text);
    if (!manifest) {
      problems.push(
        `The draft of the ${word} ${entry.name} is not valid. Fix its diagnostics and save it.`,
      );
      continue;
    }
    if (manifest[NAME_KEY[entry.kind]] !== entry.name) {
      problems.push(
        `The draft of the ${word} ${entry.name} changes its name. A new version keeps the name.`,
      );
      continue;
    }
    const pair = await effectivePair(tx, {
      kind: entry.kind,
      documentId: entry.documentId,
      manifest,
      readable,
      tenantId,
      proposed,
      packageVersion: packageVersion(),
      designs,
    });
    const chosen = pair.previous && memberVersion(entry.kind, pair);
    const stepped = chosen && withDesignVersion(draft.text, chosen.version);
    if (!stepped) {
      problems.push(
        `The version line of the ${word} ${entry.name} cannot be read. Write it as version: ${entry.version}.`,
      );
      continue;
    }
    const next = { ...manifest, version: chosen.version };
    remember(entry.kind, entry.name, entry.version, pair.previous);
    remember(entry.kind, entry.name, chosen.version, {
      ...pair.next,
      version: chosen.version,
    });
    versions.set(keyOf(entry.kind, entry.name), chosen.version);
    proposed.push({
      kind: entry.kind,
      documentId: entry.documentId,
      manifest: next,
    });
    changed.set(entry.documentId, {
      change: "changed",
      kind: entry.kind,
      name: entry.name,
      memberDocumentId: entry.documentId,
      publicationId: entry.publicationId,
      revisionId: entry.revisionId,
      previousVersion: entry.version,
      version: chosen.version,
      reasons: chosen.check.reasons.map((r) => r.message),
      draftId: draft.draftId,
      draftRevisionId: draft.revisionId,
      text: stepped,
      stepped: stepped !== draft.text,
      manifest: next,
    });
  }

  const nextText = withMemberVersions(
    text,
    entries.map((e) => ({
      kind: e.kind,
      name: e.name,
      version: versions.get(keyOf(e.kind, e.name)),
    })),
  );
  const manifest = nextText && parsePackage(nextText).manifest;
  if (!manifest) throw new StoreError("invalid-content");
  const members = [];
  for (const entry of entries) {
    const own = changed.get(entry.documentId);
    const old = before.get(keyOf(entry.kind, entry.name));
    if (own) members.push(own);
    else if (!old)
      members.push(asPublished("added", entry, { previousVersion: null }));
  }
  for (const [key, old] of before) {
    if (held.has(key)) continue;
    const entry = designs.current.get(old.documentId);
    // A removed design whose document is gone has nothing to snapshot or recheck.
    if (entry)
      members.push(
        asPublished("removed", entry, {
          previousVersion: old.version,
          version: null,
        }),
      );
  }

  const checked = (inherited) =>
    checkPackagePublication(current?.manifest ?? null, manifest, {
      manifest: (kind, name, version) =>
        manifests.get(`${keyOf(kind, name)}\u0000${version}`) ?? null,
      inherited,
    });
  let check = checked([]);
  if (current && check.required !== "major") {
    const inherited = await themeMajorsOfDesigns();
    if (inherited.length) check = checked(inherited);
  }
  const suggested = current
    ? stepVersion(
        current.version,
        check.reasons.reduce(
          (top, reason) => (RANK[reason.bump] > RANK[top] ? reason.bump : top),
          "patch",
        ),
      )
    : check.ok
      ? manifest.version
      : FIRST_VERSION;
  problems.push(...packageSentences(check, { current, manifest, suggested }));
  return done({
    current,
    manifest,
    text: nextText,
    members,
    check,
    suggested,
    stale,
  });

  /** DG-548: new design `entry` as its draft declares it, its first version. */
  async function addNew({ draft, ...entry }) {
    const pair = await effectivePair(tx, {
      kind: entry.kind,
      documentId: entry.documentId,
      manifest: entry.manifest,
      readable,
      tenantId,
      proposed,
      packageVersion: packageVersion(),
      designs,
    });
    remember(entry.kind, entry.name, entry.version, pair.next);
    proposed.push({
      kind: entry.kind,
      documentId: entry.documentId,
      manifest: entry.manifest,
    });
    changed.set(entry.documentId, {
      ...asPublished("added", entry, { previousVersion: null }),
      draftId: draft.draftId,
      draftRevisionId: draft.revisionId,
      text: draft.text,
      stepped: false,
      manifest: entry.manifest,
    });
  }

  /**
   * Lead decision 2026-12-07: a theme major reaches content only through a package major. The
   * package's own lines do not show every such step: a theme that joins a package in a later
   * major applies to designs held on its older major until now. Those steps, as reasons for the
   * package's version rule. What a theme changes within its major never needs a major: every
   * theme has the keys of the shipped base. A design that pins its theme is not moved.
   */
  async function themeMajorsOfDesigns() {
    const needs = [];
    if (!members.some((m) => m.kind === "theme")) return needs;
    for (const entry of entries) {
      const design = changed.get(entry.documentId)?.manifest ?? entry.manifest;
      if (entry.kind === "theme" || design["theme-version"]) continue;
      const pair = await effectivePair(tx, {
        kind: entry.kind,
        documentId: entry.documentId,
        manifest: design,
        readable,
        tenantId,
        proposed,
        packageVersion: { documentId: packageDocumentId, manifest },
        designs,
      });
      const from = pair.previous?.effective;
      const to = pair.next?.effective;
      if (!from || !to || from.name !== to.name || from.version === to.version)
        continue;
      if (versionStep(from.version, to.version) !== "major") continue;
      needs.push({
        bump: "major",
        path: "/theme",
        message: `The ${MEMBER_WORDS[entry.kind]} ${entry.name} moves from version ${from.version} of the theme ${to.name} to ${to.version}.`,
      });
    }
    return needs;
  }
}

/** A plan member taken as it is published now. */
function asPublished(change, entry, extra) {
  return {
    change,
    kind: entry.kind,
    name: entry.name,
    memberDocumentId: entry.documentId,
    publicationId: entry.publicationId,
    revisionId: entry.revisionId,
    version: entry.version,
    reasons: [],
    ...extra,
  };
}

/** Why `check` refuses the package's version, naming the version to set. */
function packageSentences(check, { current, manifest, suggested }) {
  if (check.ok) return [];
  if (check.problems.some((p) => p.code === "package-unchanged"))
    return [
      `Nothing in this theme package differs from version ${current.version}. Change a design, its label or its description first.`,
    ];
  return check.problems.map((problem) => {
    if (problem.code === "version-pre-release") return problem.message;
    if (problem.code !== "version-bump-too-small")
      return `Version ${manifest.version} of the theme package must be greater than ${current.version}. Set the package version to ${suggested}.`;
    const why = check.reasons
      .filter((r) => r.bump === check.required)
      .slice(0, 5)
      .map((r) => r.message);
    return `Version ${manifest.version} of the theme package is a ${check.declared} release after ${current.version}, but the change needs a ${check.required} release. Set the package version to ${suggested}. ${why.join(" ")}`.trim();
  });
}

/** `plan` as a dry run answers it: the package first, each changed member as detail. */
export function packageBump(plan) {
  return {
    ok: plan.problems.length === 0 && plan.stale.length === 0,
    name: plan.current?.name ?? plan.manifest?.package ?? null,
    currentVersion: plan.current?.version ?? null,
    proposedVersion: plan.manifest?.version ?? null,
    required: plan.check?.required ?? null,
    suggestedVersion: plan.suggested,
    problems: [...plan.stale.map(staleSentence), ...plan.problems].slice(
      0,
      MAX_REASONS,
    ),
    members: plan.members.map((m) => ({
      documentId: m.memberDocumentId,
      draftId: m.draftId ?? null,
      kind: m.kind,
      name: m.name,
      change: m.change,
      currentVersion: m.previousVersion,
      proposedVersion: m.version,
      reasons: m.reasons.slice(0, MAX_REASONS),
    })),
  };
}

const staleSentence = ({ kind, name }) =>
  `The ${MEMBER_WORDS[kind]} ${name} has a newer published version than this draft started from. Open a new package draft and make the change there.`;

/**
 * Refuses a `plan` that cannot be proposed: `conflict` when a member moved on since its draft
 * began, else `template-version-refused` with the sentences.
 */
export function requirePlan(plan) {
  if (plan.stale.length) throw new StoreError("conflict");
  if (plan.problems.length)
    throw Object.assign(new StoreError("template-version-refused"), {
      reasons: plan.problems.slice(0, MAX_REASONS),
    });
  return plan;
}
