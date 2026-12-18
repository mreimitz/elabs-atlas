import { createHash } from "node:crypto";
import {
  loadDesignEntries,
  presentResolution,
  proposedIndex,
  resolveSubject,
  withProposedDesigns,
} from "./design-resolution.mjs";
import { contentSubjects, followOutcome } from "./design-impact.mjs";
import { packageMembers } from "./design-packages.mjs";
import { withStoredTypefaces } from "./theme-font-services.mjs";

/**
 * DG-552: what proposed designs look like before anyone approves them. `designPreview` answers
 * each design of a proposal as it would resolve once published (`withProposedDesigns`), with its
 * effective theme, and a few stored documents a client can draw it on. Nothing is written and no
 * published resolution changes: the proposed versions exist only in the answer's own index.
 *
 * Nothing here decides who may read the proposal (the caller did). A published design is in the
 * answer only when `readable` allows its publication, a document only when `mayRead` does.
 */

/** The most designs one preview answers; the rest are counted in `omitted`. */
export const MAX_PREVIEW_DESIGNS = 60;
/** The most documents of one group Atlas picks itself to draw a design on. */
export const PREVIEW_SAMPLES = 3;
/** How many documents of one group a preview tries, to find those the reader may read. */
const SAMPLE_ATTEMPTS = 12;

/** The order a package lists its designs in. */
const KIND_ORDER = Object.freeze([
  "theme",
  "story-template",
  "document-design",
]);
/** The groups of stored content a design of a kind is drawn on, and their stored kinds. */
const GROUPS = Object.freeze({
  theme: ["diagrams", "illustrations"],
  "story-template": ["stories"],
  "document-design": ["documents"],
});
const STORED_KINDS = Object.freeze({
  theme: ["diagram"],
  "story-template": ["story"],
  "document-design": ["doc"],
});
/** Where a design's manifest names it. */
const NAME_KEY = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
});

const nameOf = (kind, manifest) => manifest[NAME_KEY[kind]];
const sameDesign = (a, b) => a.kind === b.kind && a.name === b.name;

/** A proposed version has no publication yet: its stand-in id never leaves the server. */
const published = (link) =>
  link && typeof link.publicationId === "string"
    ? {
        ...link,
        publicationId: link.publicationId.startsWith("proposed")
          ? null
          : link.publicationId,
      }
    : link;

/** `presentResolution`'s answer without the stand-in ids of proposed versions. */
function presented(resolution, artworkFallback) {
  const answer = presentResolution(resolution, { artworkFallback });
  return {
    ...answer,
    theme: published(answer.theme),
    design: published(answer.design),
    package: published(answer.package),
    chain: answer.chain.map(published),
  };
}

/** The effective themes of an answer, each once, by the hash of its content. */
function themeList() {
  const known = new Map();
  return {
    of(theme) {
      const id = createHash("sha256")
        .update(JSON.stringify(theme))
        .digest("hex")
        .slice(0, 16);
      if (!known.has(id)) known.set(id, { id, theme });
      return id;
    },
    list: () => [...known.values()],
  };
}

/** A published design `entry` as a preview shows it: nothing of it is proposed. */
const asPublished = (entry, change) => ({
  kind: entry.kind,
  documentId: entry.documentId,
  manifest: entry.manifest,
  name: entry.name,
  change,
  previousVersion: change === "unchanged" ? entry.version : null,
  records: entry.records,
  publicationId: entry.publicationId,
});

/**
 * The designs the proposal holds: `proposed` (`[{ kind, documentId, manifest }]`), added or
 * changed, and the published designs that join its package as they are (`added`), as far as the
 * reader may read them.
 */
async function proposalDesigns(
  designs,
  { proposed, packageVersion, readable },
) {
  const out = proposed.map((p) => {
    const before = designs.current.get(p.documentId) ?? null;
    return {
      ...p,
      name: nameOf(p.kind, p.manifest),
      change: before ? "changed" : "added",
      previousVersion: before?.version ?? null,
      records: before?.records ?? null,
      publicationId: null,
    };
  });
  if (packageVersion) {
    const previous = packageMembers(
      (designs.packages ?? []).find(
        (p) => p.documentId === packageVersion.documentId && p.current,
      )?.manifest ?? {},
    );
    for (const member of packageMembers(packageVersion.manifest)) {
      if ([...out, ...previous].some((d) => sameDesign(d, member))) continue;
      const entry = [...designs.current.values()].find((e) =>
        sameDesign(e, member),
      );
      if (entry && (await readable({ publicationId: entry.publicationId })))
        out.push(asPublished(entry, "added"));
    }
  }
  return out;
}

/**
 * The published designs the proposal does not hold and a proposed theme restyles all the same
 * (`unchanged`): those that would follow its new version, in a package or not, as far as the
 * reader may read them. One held on an older major keeps its look and is not here.
 */
async function restyledDesigns(candidates, { themes, resolve, readable }) {
  const out = [];
  for (const entry of candidates) {
    const { chain } = (await resolve(entry)) ?? {};
    const follows = themes.some(
      (theme) => followOutcome(chain, theme)?.outcome === "follows",
    );
    if (follows && (await readable({ publicationId: entry.publicationId })))
      out.push(asPublished(entry, "unchanged"));
  }
  return out;
}

/**
 * The documents design `design` is drawn on, per group: of those `chosen` (ids, in order) names
 * and the reader may read, the ones that use the design, or all of them when none does. Only
 * where that leaves none Atlas picks: the newest that would follow this version, then those that
 * stay on another version, then any other the reader may read (a design nobody uses yet has no
 * followers). `follows` says which.
 */
async function samplesOf(design, { subjects, chainOf, mayRead, chosen }) {
  const target = {
    kind: design.kind,
    name: design.name,
    version: design.manifest.version,
  };
  const rank = [];
  for (const subject of subjects) {
    const outcome = followOutcome(await chainOf(subject), target)?.outcome;
    rank.push({
      subject,
      follows: outcome === "follows",
      order: outcome === "follows" ? 0 : outcome === "stays" ? 1 : 2,
    });
  }
  const own = chosen.flatMap(
    (id) => rank.find((r) => r.subject.documentId === id) ?? [],
  );
  rank.sort((a, b) => a.order - b.order);
  const out = [];
  for (const group of GROUPS[design.kind]) {
    const inGroup = (r) => r.subject.group === group;
    let picked = [];
    for (const r of own.filter(inGroup))
      if (await mayRead(r.subject)) picked.push(r);
    if (picked.some((r) => r.order < 2))
      picked = picked.filter((r) => r.order < 2);
    if (!picked.length)
      for (const r of rank
        .filter((r) => inGroup(r) && !own.includes(r))
        .slice(0, SAMPLE_ATTEMPTS)) {
        if (picked.length >= PREVIEW_SAMPLES) break;
        if (await mayRead(r.subject)) picked.push(r);
      }
    for (const { subject, follows } of picked)
      out.push({
        kind: subject.kind,
        documentId: subject.documentId,
        title: subject.title ?? "",
        publicationId: subject.publicationId,
        revisionId: subject.revisionId,
        follows,
      });
  }
  return out;
}

/**
 * `{ designs, themes, omitted }` of `proposed` designs, and of theme package version
 * `packageVersion` (`{ documentId, manifest }`) when they are proposed in one. `contractOf` gives
 * a story design's compiler contract from its manifest, `defaultArtwork` the tenant default
 * theme's pictures, for the ones no theme of the chain sets (DG-569), `chosen` the ids of the
 * documents the design is tried out on (design-samples.mjs).
 */
export async function designPreview(
  tx,
  {
    proposed,
    packageVersion = null,
    readable,
    mayRead,
    tenantId,
    contractOf,
    defaultArtwork,
    chosen = [],
  },
) {
  const designs = await loadDesignEntries(tx, tenantId);
  const held = await proposalDesigns(designs, {
    proposed,
    packageVersion,
    readable,
  });
  const changedThemes = proposed
    .filter((p) => p.kind === "theme")
    .map((p) => ({
      kind: "theme",
      name: nameOf("theme", p.manifest),
      version: p.manifest.version,
    }));
  const candidates = changedThemes.length
    ? [...designs.current.values()].filter(
        (entry) =>
          KIND_ORDER.includes(entry.kind) &&
          entry.kind !== "theme" &&
          !held.some((d) => sameDesign(d, entry)),
      )
    : [];
  const { subjects } = await contentSubjects(
    tx,
    [...new Set([...held, ...candidates].flatMap((d) => STORED_KINDS[d.kind]))],
    { chosen },
  );
  const index = await proposedIndex(
    tx,
    withProposedDesigns(designs, proposed, packageVersion),
    {
      readable,
      subjects: [...held, ...candidates, ...subjects].map((s) => ({
        kind: s.kind,
        data: s.manifest ?? s.data,
      })),
    },
  );
  const resolveDesign = (d) =>
    resolveSubject(
      {
        kind: d.kind,
        data: d.manifest,
        records: d.records,
        publicationId: d.publicationId,
      },
      index,
      { view: "live" },
    );
  const all = [
    ...held,
    ...(await restyledDesigns(candidates, {
      themes: changedThemes,
      resolve: resolveDesign,
      readable,
    })),
  ];
  // What the proposal holds comes before what it only restyles, when not all of them fit.
  const shown = all
    .slice(0, MAX_PREVIEW_DESIGNS)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const resolved = new Map();
  for (const d of shown) resolved.set(d, await resolveDesign(d));
  // A proposal of the default theme itself brings its own pictures for the rest.
  const ownDefault = shown.find(
    (d) => d.kind === "theme" && d.documentId === designs.chosen.theme,
  );
  const artwork = ownDefault
    ? (resolved.get(ownDefault)?.effective?.artwork ?? null)
    : await defaultArtwork();
  // Each document is resolved once, however many designs may be drawn on it.
  const chains = new Map();
  const chainOf = async (subject) => {
    if (!chains.has(subject))
      chains.set(
        subject,
        (await resolveSubject(subject, index, { view: "live" }))?.chain,
      );
    return chains.get(subject);
  };
  // Each document is asked about once too: a chosen one is tried for every design of its kind.
  const answers = new Map();
  const mayReadOnce = async (subject) => {
    if (!answers.has(subject)) answers.set(subject, await mayRead(subject));
    return answers.get(subject);
  };
  const themes = themeList();
  const out = [];
  for (const d of shown) {
    out.push({
      kind: d.kind,
      name: d.name,
      documentId: d.documentId,
      change: d.change,
      version: d.manifest.version,
      previousVersion: d.previousVersion,
      manifest: d.manifest,
      // DG-549 part 2: the preview draws the font files the story would draw, no other.
      theme: themes.of(
        await withStoredTypefaces(tx, {
          tenantId,
          presented: presented(resolved.get(d), artwork),
        }),
      ),
      contract:
        d.kind === "story-template"
          ? ((await contractOf(d.manifest)) ?? null)
          : null,
      samples: await samplesOf(d, {
        subjects: subjects.filter((s) => GROUPS[d.kind].includes(s.group)),
        chainOf,
        mayRead: mayReadOnce,
        chosen,
      }),
    });
  }
  return {
    designs: out,
    themes: themes.list(),
    omitted: all.length - shown.length,
  };
}
