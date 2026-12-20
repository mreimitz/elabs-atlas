/**
 * DG-547 (RS-41 build plan 2026-12-06 §1, §2 and §4): theme packages. A package is a document
 * of kind `design-package` whose YAML names a theme and its story designs and document designs
 * with the member version each package version froze; it has one version number of its own.
 * Each package publication's member publications are rows of design_package_members (written
 * in the publication's own transaction, review-services.mjs `templateRecords`), and each
 * member's package is a row of design_package_memberships (append-only, one package per
 * member).
 *
 * The YAML:
 *
 *   package: corporate          # the package's name, as a theme's (^[a-z][a-z0-9-]{0,63}$)
 *   label: Corporate            # optional
 *   description: ...            # optional
 *   version: 1.0.0              # the package version (a pre-release only for history)
 *   theme: corporate            # optional, with theme-version
 *   theme-version: 1.4.0
 *   story-designs:              # optional maps of member name to member version
 *     corporate: 2.1.0
 *   document-designs:
 *     whitepaper: 1.2.0
 *   checks:                     # optional (DG-609): "check this" marks of an import, at most 500
 *     - { part: colours, key: brand.accent, from: slide master theme }
 *
 * Historic package versions (`1.0.0-pinned.N`, below 1.0.0) are written only by the backfill
 * (design-package-backfill.mjs) for the older member versions content still pins or is held
 * back on; a person's package version is a release (design-versions.mjs
 * `checkPackagePublication`).
 *
 * A person changes a package through one package draft and its member drafts, proposed and
 * approved together (package-plan.mjs computes what a submit proposes). A person sets only the
 * package's version; a member keeps its own version line, and the server steps it at submit
 * (`withDesignVersion`). A member published without a package proposal (release content, a
 * fold) is appended to its package as the next version (`nextPackageText`).
 *
 * Pure except `packageOf` and `loadPackageEntries`, which read through the transaction's
 * repositories (server/managed/repositories/design-records.mjs).
 */
import { isScalar, parseDocument, stringify } from "yaml";
import { parseVersion } from "../../src/spec/semver.mjs";
import { parseDesignYaml } from "./theme.mjs";
import { packageMemberList, versionStep } from "./design-versions.mjs";
import { StoreError } from "./store-errors.mjs";
import { followNameRefusal } from "./design-names.mjs";
import { MAX_DESIGN_BATCH } from "./repositories/design-records.mjs";

/** The member kinds of a package. */
export const PACKAGE_MEMBER_KINDS = Object.freeze([
  "theme",
  "story-template",
  "document-design",
]);
/** A package's YAML text bound (the asset kind's `maxBytes` is the stored bound). */
export const MAX_PACKAGE_LENGTH = 64000;
/** The most members one package names. */
export const MAX_PACKAGE_MEMBERS = 200;

const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const KEYS = Object.freeze([
  "package",
  "label",
  "description",
  "version",
  "theme",
  "theme-version",
  "story-designs",
  "document-designs",
  "checks",
]);
/**
 * DG-609: the parts an imported value's "check this" mark names (`checks: [{ part, key, from }]`).
 * A mark stays in the package text until a person confirms it (the design-draft checks confirm
 * request); while one is open the system is neither proposed nor published in place.
 */
export const CHECK_PARTS = Object.freeze([
  "colours",
  "type",
  "scale",
  "logos",
  "artwork",
  "layouts",
  "brand",
]);
/** The most marks one package text carries. */
export const MAX_PACKAGE_CHECKS = 500;
/** The longest `key` and `from` of a mark, in code points. */
export const MAX_CHECK_TEXT = 200;
const CHECK_FIELDS = Object.freeze(["part", "key", "from"]);
const isCheckText = (value) =>
  typeof value === "string" &&
  value.trim() !== "" &&
  [...value].length <= MAX_CHECK_TEXT &&
  ![...value].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127);
/** The identity of a mark: its part and key. */
export const checkId = (check) => `${check.part}\u0000${check.key}`;

/**
 * DG-609: the problems of a package's `checks` value (`[{ path, message }]`), none when it is a
 * list of at most 500 distinct marks `{ part, key, from }`.
 */
export function checksProblems(value) {
  const out = [];
  if (!Array.isArray(value)) {
    out.push({
      path: "/checks",
      message: "The checks are a list of marks, each with part, key and from.",
    });
    return out;
  }
  if (value.length > MAX_PACKAGE_CHECKS)
    out.push({
      path: "/checks",
      message: `A theme package carries at most ${MAX_PACKAGE_CHECKS} checks.`,
    });
  const seen = new Set();
  value.slice(0, MAX_PACKAGE_CHECKS + 1).forEach((entry, index) => {
    const path = `/checks/${index}`;
    if (!isObject(entry)) {
      out.push({ path, message: "A check is a map of part, key and from." });
      return;
    }
    const extra = Object.keys(entry).filter((k) => !CHECK_FIELDS.includes(k));
    if (extra.length)
      out.push({
        path,
        message: `A check holds part, key and from only; ${extra[0]} is not one of them.`,
      });
    if (!CHECK_PARTS.includes(entry.part))
      out.push({
        path: `${path}/part`,
        message: `A check's part is one of ${CHECK_PARTS.join(", ")}.`,
      });
    for (const field of ["key", "from"])
      if (!isCheckText(entry[field]))
        out.push({
          path: `${path}/${field}`,
          message: `A check's ${field} is one line of 1 to ${MAX_CHECK_TEXT} characters.`,
        });
    if (CHECK_PARTS.includes(entry.part) && typeof entry.key === "string") {
      const id = checkId(entry);
      if (seen.has(id))
        out.push({
          path,
          message: `The ${entry.part} check ${entry.key} is listed twice.`,
        });
      seen.add(id);
    }
  });
  return out;
}

/**
 * DG-609: the open marks of package text `text` (`[{ part, key, from }]`): none when it has no
 * `checks`, or when it is no YAML map. Read leniently, so a text a save refuses still tells.
 */
export function packageChecks(text) {
  let value;
  try {
    const doc = parseDocument(text ?? "");
    if (doc.errors.length) return [];
    value = doc.toJS({ maxAliasCount: 0 })?.checks;
  } catch {
    return [];
  }
  return Array.isArray(value)
    ? value
        .filter(
          (c) =>
            isObject(c) &&
            typeof c.part === "string" &&
            typeof c.key === "string",
        )
        .map((c) => ({
          part: c.part,
          key: c.key,
          from: typeof c.from === "string" ? c.from : "",
        }))
    : [];
}

/**
 * DG-609: whether two mark lists hold the same marks (by part, key and `from`), in any order: a
 * save may not drop, add or reword a mark.
 */
export function sameChecks(a, b) {
  const whole = (c) => `${checkId(c)}\u0000${c.from ?? ""}`;
  const x = new Set(a.map(whole));
  const y = new Set(b.map(whole));
  return x.size === y.size && [...x].every((id) => y.has(id));
}

/**
 * DG-609: package text `text` without the marks `keys` names (`[{ part, key }]`, or `"all"`),
 * every other line and comment kept; the `checks` key goes once no mark is left. Answers
 * `{ text, confirmed }` (the marks removed, `[{ part, key, from }]`). A named mark the text does
 * not hold, and a text that is no YAML map, are `invalid-input`: a confirm never guesses.
 */
export function withoutChecks(text, keys) {
  const open = packageChecks(text);
  const wanted =
    keys === "all"
      ? new Set(open.map(checkId))
      : new Set((Array.isArray(keys) ? keys : []).map(checkId));
  const held = new Set(open.map(checkId));
  if (!wanted.size || [...wanted].some((id) => !held.has(id)))
    throw new StoreError("invalid-input");
  const doc = parseDocument(text);
  if (doc.errors.length || !doc.contents || !("items" in doc.contents))
    throw new StoreError("invalid-input");
  const seq = doc.get("checks", true);
  if (!seq || !Array.isArray(seq.items)) throw new StoreError("invalid-input");
  seq.items = seq.items.filter((item) => {
    const c = item?.toJSON?.();
    return !(isObject(c) && wanted.has(checkId(c)));
  });
  if (!seq.items.length) doc.delete("checks");
  return {
    text: doc.toString(),
    confirmed: open.filter((c) => wanted.has(checkId(c))),
  };
}
const MAP_KEYS = Object.freeze({
  "story-template": "story-designs",
  "document-design": "document-designs",
});
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isVersion = (value) =>
  typeof value === "string" && value.length <= 64 && parseVersion(value);

/**
 * The diagnostics of a parsed package `value` (`[{ code: "package-invalid", severity, path,
 * message }]`, plain sentences), none when it is valid.
 */
export function validatePackage(value) {
  const out = [];
  const bad = (path, message) =>
    out.push({ code: "package-invalid", severity: "error", path, message });
  if (!isObject(value)) {
    bad("", "A theme package is a map of keys.");
    return out;
  }
  for (const key of Object.keys(value))
    if (!KEYS.includes(key))
      bad(`/${key}`, `A theme package has no key ${key}.`);
  if (typeof value.package !== "string" || !NAME.test(value.package))
    bad(
      "/package",
      "The package name is lower-case letters, digits and hyphens, starting with a letter, at most 64 characters.",
    );
  // DG-611: `follow` is the front-matter word for the folder's design system.
  else if (followNameRefusal(value.package, "theme package"))
    bad("/package", followNameRefusal(value.package, "theme package"));
  if (!isVersion(value.version))
    bad("/version", "The package version is a version like 1.0.0.");
  for (const key of ["label", "description"])
    if (
      value[key] !== undefined &&
      (typeof value[key] !== "string" || value[key].length > 2000)
    )
      bad(`/${key}`, `The ${key} is text of at most 2000 characters.`);
  if (value.theme !== undefined || value["theme-version"] !== undefined) {
    if (typeof value.theme !== "string" || !NAME.test(value.theme))
      bad("/theme", "The theme is the name of a theme.");
    else if (followNameRefusal(value.theme, "theme"))
      bad("/theme", followNameRefusal(value.theme, "theme"));
    if (!isVersion(value["theme-version"]))
      bad("/theme-version", "The theme version is a version like 1.0.0.");
  }
  let count = value.theme === undefined ? 0 : 1;
  for (const key of Object.values(MAP_KEYS)) {
    if (value[key] === undefined) continue;
    if (!isObject(value[key])) {
      bad(`/${key}`, `The ${key} are a map of design name to version.`);
      continue;
    }
    for (const [name, version] of Object.entries(value[key])) {
      count += 1;
      if (!NAME.test(name))
        bad(`/${key}/${name}`, `${name} is not a design name.`);
      else if (followNameRefusal(name, "design"))
        bad(`/${key}/${name}`, followNameRefusal(name, "design"));
      if (!isVersion(version))
        bad(
          `/${key}/${name}`,
          `The version of ${name} is a version like 1.0.0.`,
        );
    }
  }
  // DG-609: the "check this" marks of an import.
  if (value.checks !== undefined)
    for (const problem of checksProblems(value.checks))
      bad(problem.path, problem.message);
  if (count === 0)
    bad("", "A theme package names at least one theme or design.");
  if (count > MAX_PACKAGE_MEMBERS)
    bad("", `A theme package names at most ${MAX_PACKAGE_MEMBERS} members.`);
  return out;
}

/** Parses and validates a package's YAML `text`: `{ manifest, diagnostics }`. */
export function parsePackage(text) {
  const parsed = parseDesignYaml(text, {
    code: "package-yaml",
    what: "theme package",
    limit: MAX_PACKAGE_LENGTH,
  });
  if (parsed.diagnostics.length)
    return { manifest: null, diagnostics: parsed.diagnostics };
  const diagnostics = validatePackage(parsed.value);
  return { manifest: diagnostics.length ? null : parsed.value, diagnostics };
}

/** `[{ kind, name, version }]` of a valid package manifest (theme first). */
export function packageMembers(manifest) {
  return packageMemberList(manifest);
}

/**
 * The package YAML of `manifest`, deterministic: keys in the documented order, member maps
 * sorted by name, so the same package always has the same text.
 */
export function packageText(manifest) {
  const out = {};
  for (const key of KEYS) {
    if (manifest[key] === undefined) continue;
    out[key] = isObject(manifest[key])
      ? Object.fromEntries(
          Object.entries(manifest[key])
            .map(([name, version]) => [name, String(version)])
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : manifest[key];
  }
  return stringify(out, { lineWidth: 0 });
}

/**
 * `manifest` with member `{ kind, name, version }` set (`was`, the member's name before a
 * rename, is removed first); a theme member replaces the package's theme.
 */
export function withMember(manifest, { kind, name, version, was = name }) {
  const out = structuredClone(manifest);
  if (kind === "theme") {
    out.theme = name;
    out["theme-version"] = version;
    return out;
  }
  const key = MAP_KEYS[kind];
  const map = { ...(isObject(out[key]) ? out[key] : {}) };
  delete map[was];
  map[name] = version;
  out[key] = map;
  return out;
}

/** The release after `version` at level `step` (`major`, `minor`, `patch`). */
export function stepVersion(version, step) {
  const parsed = parseVersion(version);
  if (!parsed) return null;
  const [major, minor, patch] = parsed.numbers;
  // A pre-release steps to its own release first (1.0.0-pinned.2 then 1.0.0).
  if (parsed.pre.length) return `${major}.${minor}.${patch}`;
  if (step === "major") return `${major + 1}.0.0`;
  if (step === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The `version` scalar of a YAML `text` with its source range, or null when it has none. */
function versionScalar(text) {
  let doc;
  try {
    doc = parseDocument(text);
  } catch {
    return null;
  }
  if (doc.errors.length) return null;
  const node = doc.get?.("version", true);
  if (!isScalar(node) || typeof node.value !== "string" || !node.range)
    return null;
  return { start: node.range[0], end: node.range[1], value: node.value };
}

/**
 * Design or package YAML `text` with only its top-level `version` value replaced: every comment,
 * quote and line stays as written. Null when the text has no plain top-level version, or when
 * the result would not read back as `version`.
 */
export function withDesignVersion(text, version) {
  const at = versionScalar(text);
  if (!at) return null;
  if (at.value === version) return text;
  const source = text.slice(at.start, at.end);
  const quote = /^(["'])[^"']*\1$/.exec(source)?.[1] ?? "";
  const next = `${text.slice(0, at.start)}${quote}${version}${quote}${text.slice(at.end)}`;
  return versionScalar(next)?.value === version ? next : null;
}

/** Whether design texts `a` and `b` are the same but for their version value. */
export function sameExceptVersion(a, b) {
  if (a === b) return true;
  const x = versionScalar(a);
  const y = versionScalar(b);
  return (
    x !== null &&
    y !== null &&
    a.slice(0, x.start) === b.slice(0, y.start) &&
    a.slice(x.end) === b.slice(y.end)
  );
}

/**
 * Package YAML `text` with its member versions set to `members` (`[{ kind, name, version }]`);
 * one the text does not name yet is added (DG-551). Every other key, comment and line stays. The text itself
 * when nothing differs; null when the result is not a valid package.
 */
export function withMemberVersions(text, members) {
  const manifest = parsePackage(text).manifest;
  if (!manifest) return null;
  const held = new Map(
    packageMemberList(manifest).map((m) => [
      `${m.kind}\u0000${m.name}`,
      m.version,
    ]),
  );
  const stale = members.filter(
    (m) => held.get(`${m.kind}\u0000${m.name}`) !== m.version,
  );
  if (!stale.length) return text;
  const doc = parseDocument(text);
  for (const m of stale)
    doc.setIn(
      m.kind === "theme" ? ["theme-version"] : [MAP_KEYS[m.kind], m.name],
      m.version,
    );
  const next = doc.toString({ lineWidth: 0 });
  return parsePackage(next).manifest ? next : null;
}

/**
 * The next package text after current package
 * `manifest` when its member of `kind` (named `was` in the package) was published as `name`
 * `version` without a package proposal (release content, a fold, older code), or null when the package already holds exactly that version. The package version
 * steps by the member's own step (a member renamed or of a lower version: major), as
 * `requiredPackageBump` without effective manifests rules.
 */
export function nextPackageText(manifest, { kind, name, version, was }) {
  const before = packageMemberList(manifest).find(
    (m) => m.kind === kind && m.name === was,
  );
  if (before && before.name === name && before.version === version) return null;
  const step = !before
    ? "minor"
    : before.name !== name
      ? "major"
      : versionStep(before.version, version);
  const next = withMember(manifest, { kind, name, version, was });
  next.version = stepVersion(manifest.version, step);
  return packageText(next);
}

/**
 * The package member `memberDocumentId` belongs to: `{ packageDocumentId, kind, name }`, or
 * null (not a member of any package).
 */
export async function packageOf(tx, memberDocumentId) {
  if (typeof tx.designRecords?.packageMemberships !== "function") return null;
  return (
    (await tx.designRecords.packageMemberships([memberDocumentId])).get(
      memberDocumentId,
    ) ?? null
  );
}

/**
 * DG-551: whether `document` (a stored document or its policy facts) is `actorId`'s own package
 * draft that still takes changes. Two shapes exist: a draft of a published package is a private
 * copy with its `lineage`; a package that was never published (DG-548) is an original in the
 * person's Personal root, so `shared` like every original there, without lineage or publication.
 * Its approval publishes another document and links it (`publishedAs`), and it is a draft no more.
 */
export function isOwnPackageDraft(document, actorId) {
  if (document?.kind !== "design-package" || document.ownerId !== actorId)
    return false;
  return document.lineage
    ? document.visibility === "private"
    : (document.publishedAs ?? null) === null &&
        (document.publicationId ?? null) === null;
}

/**
 * The design_package_members rows of package `manifest` published after `previous` (its
 * previous publication's rows, `[{ memberDocumentId, memberPublicationId, kind, name,
 * version }]`, or none): each member mapped to the live member document's publication of that
 * name and version among `entries` (design-resolution.mjs `loadDesignEntries`), `changed` when
 * the previous version froze another publication or none. Answers `{ rows, missing }`,
 * `missing` the members no publication matches.
 */
export function packageRows(manifest, entries, previous = []) {
  const before = new Map(
    previous.map((row) => [`${row.kind}\u0000${row.name}`, row]),
  );
  const rows = [];
  const missing = [];
  for (const member of packageMemberList(manifest)) {
    const found = entries.find(
      (entry) =>
        entry.kind === member.kind &&
        entry.name === member.name &&
        entry.version === member.version,
    );
    if (!found) {
      missing.push(member);
      continue;
    }
    const old = before.get(`${member.kind}\u0000${member.name}`);
    rows.push({
      memberDocumentId: found.documentId,
      memberPublicationId: found.publicationId,
      kind: member.kind,
      name: member.name,
      version: member.version,
      changed: old?.memberPublicationId !== found.publicationId,
    });
  }
  return { rows, missing };
}

/**
 * The resolver's package entries (theme-resolution.mjs `createDesignIndex` `packages`) of
 * `rows` (repositories `packagePublications`), each parsed by `parse` (a cached
 * `parsePackage`): `{ publicationId, documentId, createdAt, number, current, name, version,
 * firstMajor, members: [{ kind, name, publicationId, version, documentId }] }`. `firstMajor` is
 * the major of the package document's first release, or null before one (a resolution may load
 * only some versions, and content approved before packages counts as on that major). A
 * publication whose text is not a valid package is left out.
 */
export function packageEntries(rows, parse = parsePackage) {
  const out = [];
  for (const row of rows) {
    const manifest = parse(row.text, row.publicationId)?.manifest;
    if (!manifest) continue;
    out.push({
      publicationId: row.publicationId,
      documentId: row.documentId,
      createdAt: row.createdAt,
      number: row.number,
      current: row.current,
      name: manifest.package,
      version: manifest.version,
      manifest,
      members: row.members.map((m) => ({
        kind: m.kind,
        name: m.name,
        version: m.version,
        publicationId: m.memberPublicationId,
        documentId: m.memberDocumentId,
      })),
    });
  }
  const first = new Map();
  for (const entry of [...out].sort(
    (a, b) =>
      (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) ||
      (a.number ?? 0) - (b.number ?? 0),
  ))
    if (!entry.version.includes("-") && !first.has(entry.documentId))
      first.set(entry.documentId, Number(entry.version.split(".")[0]));
  for (const entry of out)
    entry.firstMajor = first.get(entry.documentId) ?? null;
  return out;
}

/**
 * Parsed package publications by publication id, least recently used first out. A publication's
 * revision is immutable once its approval commits; the one an approval is writing is dropped by
 * `forgetPackagePublication` when that approval ends.
 */
const PACKAGE_CACHE_ENTRIES = 4096;
const parsed = new Map();

/** Drops what is cached of package publication `publicationId` (every one when omitted). */
export function forgetPackagePublication(publicationId = null) {
  if (publicationId === null) parsed.clear();
  else parsed.delete(publicationId);
}

/**
 * Every theme package publication as `packageEntries` gives them, at most `limit` (more is
 * refused as `capacity-exceeded`); only the texts of uncached publications are read. Empty when
 * a test double has no package reads.
 */
export async function loadPackageEntries(tx, limit) {
  if (typeof tx.designRecords?.packagePublications !== "function") return [];
  const rows = await tx.designRecords.packagePublications({
    limit,
    texts: false,
  });
  if (rows.length > limit) throw new StoreError("capacity-exceeded");
  const missing = rows.filter(
    (row) => !parsed.has(row.publicationId) && typeof row.text !== "string",
  );
  const texts = new Map();
  for (let at = 0; at < missing.length; at += MAX_DESIGN_BATCH)
    for (const [id, text] of await tx.designRecords.revisionTexts(
      missing.slice(at, at + MAX_DESIGN_BATCH).map((row) => row.revisionId),
    ))
      texts.set(id, text);
  return packageEntries(
    rows.map((row) => ({
      ...row,
      text: row.text ?? texts.get(row.revisionId),
    })),
    (text, publicationId) => {
      const hit = parsed.get(publicationId);
      if (hit) {
        parsed.delete(publicationId);
        parsed.set(publicationId, hit);
        return hit;
      }
      const value =
        typeof text === "string" ? parsePackage(text) : { manifest: null };
      parsed.set(publicationId, value);
      if (parsed.size > PACKAGE_CACHE_ENTRIES)
        parsed.delete(parsed.keys().next().value);
      return value;
    },
  );
}
