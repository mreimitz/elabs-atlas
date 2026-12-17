/**
 * DG-547: generated design histories for design-decisions.test.mjs, as design-resolution.mjs
 * `loadDesignEntries` answers them (so no text is parsed). `generatedWorld(seed)` is
 * `{ designs, subjects, unreadable, random }`: themes with parents, story and document designs,
 * theme packages whose members move and are left out, defaults, content with pins and
 * as-approved records (some of another name, some of a version that does not exist), and the
 * publications the reader may not read. The same seed gives the same world.
 */
import { RESOLVER_KIND } from "../../../server/managed/design-resolution.mjs";
import {
  contentLinks,
  createDesignIndex,
  MAX_THEME_DEPTH,
} from "../../../src/spec/theme-resolution.mjs";

export const NAME_KEY = Object.freeze({
  theme: "theme",
  "story-template": "template",
  "document-design": "design",
});
const NAMES = Object.freeze({
  theme: ["t-a", "t-b", "t-c"],
  "story-template": ["s-a", "s-b"],
  "document-design": ["d-a", "d-b"],
});
const PACKAGES = ["p-a", "p-b"];

/** A seeded generator (mulberry32) with `chance(p)`, `int(n)` and `pick(list)`. */
export function seeded(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return {
    chance: (p) => next() < p,
    int,
    pick: (list) => list[int(list.length)],
  };
}

/** The version after `version` (null: a first one): mostly a minor, sometimes a major or a pre-release. */
export function nextVersion(r, version) {
  if (!version) return r.chance(0.2) ? "0.1.0-h.1" : "1.0.0";
  const [major, minor, patch] = version.split("-")[0].split(".").map(Number);
  if (r.chance(0.2)) return `${major}.${minor + 1}.0-h.${1 + r.int(3)}`;
  if (r.chance(0.3)) return `${major + 1}.0.0`;
  if (r.chance(0.3)) return `${major}.${minor}.${patch + 1}`;
  return `${major}.${minor + 1}.0`;
}

/** Sets each package entry's `firstMajor`, as design-packages.mjs `packageEntries` does. */
export function withFirstMajors(packages) {
  for (const entry of packages)
    entry.firstMajor = Number(
      packages
        .find(
          (p) => p.documentId === entry.documentId && !p.version.includes("-"),
        )
        ?.version.split(".")[0] ?? NaN,
    );
  for (const entry of packages)
    if (Number.isNaN(entry.firstMajor)) entry.firstMajor = null;
  return packages;
}

export function generatedWorld(seed) {
  const r = seeded(seed);
  const entries = [];
  const packages = [];
  const current = new Map();
  let clock = 0;
  const id = (what) => `${what}-${entries.length + packages.length}-${seed}`;
  // Two publications of one instant now and then, as two approvals may share one.
  const createdAt = () =>
    new Date(
      Date.UTC(2026, 0, 1, 0, 0, r.chance(0.1) ? clock : ++clock),
    ).toISOString();
  const published = (kind, name) =>
    entries.filter((e) => e.kind === kind && e.name === name);
  /** A version of one of `list`, or one that does not exist. */
  const versionOf = (list) =>
    list.length && !r.chance(0.08) ? r.pick(list).version : "9.9.9";
  const recordOf = (kind, name) => {
    const named = r.chance(0.1) ? r.pick(NAMES[kind]) : name;
    return { name: named, version: versionOf(published(kind, named)) };
  };

  const publishDesign = () => {
    const kind = r.pick(Object.keys(NAMES));
    const name = r.pick(NAMES[kind]);
    const before = published(kind, name).at(-1) ?? null;
    // A second document of one name, which approval refuses but a store may hold.
    const documentId =
      before && !r.chance(0.05) ? before.documentId : id("document");
    const link =
      kind === "theme"
        ? r.chance(0.5)
          ? { extends: r.pick([...NAMES.theme, "base"]) }
          : {}
        : r.chance(0.85)
          ? {
              theme: r.pick(NAMES.theme),
            }
          : {};
    if (link.theme && r.chance(0.12))
      link["theme-version"] = versionOf(published("theme", link.theme));
    const version = nextVersion(r, before?.version);
    const manifest = {
      [NAME_KEY[kind]]: name,
      version,
      ...link,
      ...(kind === "theme"
        ? { brand: { accent: `#${(0x100000 + entries.length).toString(16)}` } }
        : {}),
    };
    const linked = link.extends ?? link.theme;
    const approved =
      linked && linked !== "base" && r.chance(0.6)
        ? recordOf("theme", linked)
        : null;
    const entry = {
      publicationId: id("publication"),
      documentId,
      kind,
      revisionId: id("revision"),
      createdAt: createdAt(),
      current: true,
      name,
      version,
      manifest,
      records: approved ? { theme: approved } : null,
      // As `designApproved`: a record of another name says nothing.
      approved: approved
        ? {
            [kind === "theme" ? "extends" : "theme"]:
              approved.name === linked ? approved.version : null,
          }
        : {},
    };
    if (current.has(documentId)) current.get(documentId).current = false;
    current.set(documentId, entry);
    entries.push(entry);
  };

  const publishPackage = () => {
    const name = r.pick(PACKAGES);
    const before = packages.filter((p) => p.name === name).at(-1) ?? null;
    const members = [];
    for (const [kind, names] of Object.entries(NAMES))
      for (const member of names) {
        const kept = before?.members.some(
          (m) => m.kind === kind && m.name === member,
        );
        const versions = published(kind, member);
        // Members mostly stay; they may be left out, join, or move from the other package.
        if (!versions.length || !r.chance(kept ? 0.85 : 0.35)) continue;
        const found = r.chance(0.75) ? versions.at(-1) : r.pick(versions);
        members.push({
          kind,
          name: member,
          version: found.version,
          publicationId: found.publicationId,
          documentId: found.documentId,
        });
      }
    if (!members.length) return;
    const documentId =
      before && !r.chance(0.05) ? before.documentId : id("package");
    const own = packages.filter((p) => p.documentId === documentId);
    for (const p of own) p.current = false;
    const version = nextVersion(r, before?.version);
    packages.push({
      publicationId: id("release"),
      documentId,
      createdAt: createdAt(),
      number: own.length + 1,
      current: true,
      name,
      version,
      manifest: { package: name, version },
      members,
    });
  };

  const events = 6 + r.int(30);
  for (let i = 0; i < events; i++)
    if (i > 3 && r.chance(0.35)) publishPackage();
    else publishDesign();
  withFirstMajors(packages);

  const defaultOf = (kind) => {
    const list = entries.filter((e) => e.kind === kind);
    return list.length && r.chance(0.6) ? r.pick(list).documentId : null;
  };
  const chosen = {
    theme: defaultOf("theme"),
    "story-template": defaultOf("story-template"),
    "document-design": defaultOf("document-design"),
  };

  const packageRecord = () => {
    const found = packages.length ? r.pick(packages) : null;
    if (!found) return null;
    return {
      name: found.name,
      version: r.chance(0.08) ? "9.9.9" : found.version,
    };
  };
  const contentSubject = (kind, designKind, recordKey) => {
    const name = r.pick(NAMES[designKind]);
    const data = r.chance(0.85) ? { [NAME_KEY[designKind]]: name } : {};
    if (r.chance(0.2))
      data[`${NAME_KEY[designKind]}-version`] = versionOf(
        published(designKind, name),
      );
    if (r.chance(0.2)) data["package-version"] = versionOf(packages);
    const records = r.chance(0.7)
      ? {
          [recordKey]: r.chance(0.9) ? recordOf(designKind, name) : null,
          theme: r.chance(0.7) ? recordOf("theme", r.pick(NAMES.theme)) : null,
          package: r.chance(0.6) ? packageRecord() : null,
        }
      : null;
    return { kind, data, records, publicationId: null };
  };
  const subjects = [];
  for (let i = 0; i < 3; i++)
    subjects.push(
      contentSubject("story", "story-template", "template"),
      contentSubject("doc", "document-design", "design"),
      {
        kind: "diagram",
        data: r.chance(0.6) ? { theme: r.pick(NAMES.theme) } : {},
        records: r.chance(0.6)
          ? { theme: recordOf("theme", r.pick(NAMES.theme)) }
          : null,
        publicationId: null,
      },
    );
  // Designs and themes as they are published, and as a draft would publish.
  for (let i = 0; i < 3; i++) {
    const entry = r.pick(entries);
    subjects.push({
      kind: entry.kind,
      data: entry.manifest,
      records: entry.records,
      publicationId: r.chance(0.7) ? entry.publicationId : null,
    });
  }

  const share = r.pick([0, 0.1, 0.25, 0.5, 0.8]);
  const unreadable = new Set(
    [...entries, ...packages]
      .filter(() => r.chance(share))
      .map((e) => e.publicationId),
  );
  return {
    designs: { entries, current, chosen, packages },
    subjects,
    unreadable,
    random: r,
  };
}

const key = (kind, name) => `${kind}\u0000${name}`;

/**
 * The rule before DG-547's late decisions: every version of every name `subjects` can reach, and
 * every package version that holds a design they reach, is decided first; the index then holds
 * the readable ones only. The loaded form `resolveSubject` takes, with `decided`, the decisions.
 */
export function decidedFirst(designs, subjects, unreadable) {
  const decided = new Set();
  const may = (entry) => {
    decided.add(entry.publicationId);
    return !unreadable.has(entry.publicationId);
  };
  const nameOf = (kind) => {
    const entry = designs.current.get(designs.chosen[kind]);
    return entry && may(entry) ? entry.name : null;
  };
  const defaults = {
    theme: nameOf("theme"),
    storyDesign: nameOf("story-template"),
    documentDesign: nameOf("document-design"),
  };
  const visited = new Map();
  const visit = (kind, name) => {
    if (!visited.has(key(kind, name)))
      visited.set(
        key(kind, name),
        designs.entries.filter(
          (e) => e.kind === kind && e.name === name && may(e),
        ),
      );
    return visited.get(key(kind, name));
  };
  const themes = new Set(defaults.theme ? [defaults.theme] : []);
  const own = new Set();
  for (const subject of subjects) {
    const kind = RESOLVER_KIND[subject.kind];
    const links = contentLinks(kind, subject.data);
    if (links.theme) themes.add(links.theme.name);
    if (kind === "story-template" || kind === "document-design")
      own.add(key(kind, subject.data[NAME_KEY[kind]]));
    let design = links.design;
    if (!design && kind === "story" && defaults.storyDesign)
      design = { kind: "story-template", name: defaults.storyDesign };
    if (!design && kind === "document" && defaults.documentDesign)
      design = { kind: "document-design", name: defaults.documentDesign };
    for (const entry of design ? visit(design.kind, design.name) : []) {
      const { theme } = contentLinks(entry.kind, entry.manifest);
      if (theme) themes.add(theme.name);
    }
  }
  let level = [...themes];
  for (let depth = 0; depth < MAX_THEME_DEPTH; depth++)
    level = level
      .filter((name) => !visited.has(key("theme", name)))
      .flatMap((name) =>
        visit("theme", name).map(
          (entry) => contentLinks("theme", entry.manifest).theme?.name,
        ),
      )
      .filter(Boolean);
  const packages = designs.packages.filter(
    (p) =>
      p.members.some(
        (m) =>
          m.kind !== "theme" &&
          (visited.has(key(m.kind, m.name)) || own.has(key(m.kind, m.name))),
      ) && may(p),
  );
  const of = (kind) =>
    [...visited.values()].flat().filter((e) => e.kind === kind);
  return {
    index: createDesignIndex({
      themes: of("theme"),
      storyDesigns: of("story-template"),
      documentDesigns: of("document-design"),
      packages,
    }),
    defaults,
    packages,
    decided,
    decisions: { settle: async (resolve) => resolve(new Set()) },
  };
}
