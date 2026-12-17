import { randomUUID } from "node:crypto";
import { compareVersions, parseVersion } from "../../src/spec/semver.mjs";
import {
  BASE_ALIASES,
  contentLinks,
} from "../../src/spec/theme-resolution.mjs";
import { createContentServices, inDesignArea } from "./content-services.mjs";
import {
  loadDesignEntries,
  MAX_RESOLUTION_BATCH,
  resolvePublications,
} from "./design-resolution.mjs";
import {
  nextPackageText,
  PACKAGE_MEMBER_KINDS,
  packageText,
  parsePackage,
} from "./design-packages.mjs";
import { createAdministratorAuthority } from "./facts.mjs";
import { createFolderServices } from "./folder-services.mjs";
import { logSafely } from "./http.mjs";
import { createReviewServices } from "./review-services.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * DG-547 (RS-41 build plan 2026-12-06 §2): the theme package backfill. Every published theme
 * starts a package of its name; each story design and document design joins the package of
 * the theme it names, or, naming none or `base`, the tenant default theme's. A package's
 * first versions are history (`1.0.0-pinned.N`): one for each distinct pair of design
 * publication and theme publication that content pins exactly or is held back on, so that
 * content resolves through the package exactly as it did before; then `1.0.0`, the members'
 * current publications. On every later pass, a member's current publication that no version of
 * its package holds (an orphan: published by older code during a rollback window, by the
 * release seed, republish or folds, or a design that is new) is appended as the package's next
 * version (`nextPackageText`). A member a package proposal removed stays out: an earlier
 * version holds its current publication.
 *
 * Placement: the starter design delivery (starter-content-services.mjs `seedDesigns`), after
 * the release designs and the folds, as an administrator, once per process while
 * `designPackagesWaiting` holds. Each package version is its own transaction
 * (review-services.mjs `publishPackageVersion`, an internal approval: validation, version
 * rules, member rows and audit), so a pass is bounded (`MAX_BACKFILL_VERSIONS` versions, the
 * `deadline`) and an interrupted one resumes where it stopped: the plan is recomputed from
 * what is published, and only the versions after a package's last one are written. Until a
 * package's `1.0.0` is published, content following it resolves exactly as without packages
 * (the resolver reads releases only, and a pin finds the historic version made for it).
 */

/** The audit action of a pass that published package versions. */
export const DESIGN_PACKAGE_BACKFILL_AUDIT_ACTION =
  "admin.design-packages.backfill";
/** The most package versions one pass publishes (the rest wait for the next pass). */
export const MAX_BACKFILL_VERSIONS = 200;
/** The most stories or documents one pass resolves for the historic versions. */
export const MAX_BACKFILL_CONTENT = 10000;
/** How long a pass may publish before it leaves the rest to the next one. */
export const BACKFILL_BATCH_MS = 6000;

const byVersion = (a, b) => compareVersions(a, b) ?? 0;
const isPre = (version) => (parseVersion(version)?.pre.length ?? 0) > 0;
const MAP_KEYS = Object.freeze({
  "story-template": "story-designs",
  "document-design": "document-designs",
});

/** The package manifest of `members` (`[{ kind, name, version }]`) at `version`. */
function manifestOf(name, version, members) {
  const out = { package: name, version };
  for (const m of members) {
    if (m.kind === "theme") {
      out.theme = m.name;
      out["theme-version"] = m.version;
      continue;
    }
    const key = MAP_KEYS[m.kind];
    out[key] = { ...(out[key] ?? {}), [m.name]: m.version };
  }
  return out;
}

/** `manifest` without its version: what makes two package versions the same. */
const withoutVersion = (manifest) =>
  packageText({ ...manifest, version: "0.0.0" });

/**
 * The backfill's plan, pure. `facts`:
 *
 * - `designs`: the live design publications `[{ kind, name, version, publicationId,
 *   documentId, createdAt, current, theme }]` (`theme` the theme name the manifest names, null
 *   for none or `base`), oldest first;
 * - `defaultTheme`: the tenant default theme's name, or null;
 * - `packages`: the package documents `[{ documentId, name, published: [{ version,
 *   manifest, members: [{ memberDocumentId, memberPublicationId }] }] }]`, `published` oldest
 *   first (none for a package document a pass created but did not publish);
 * - `memberships`: a Map from member document id to `{ packageDocumentId, kind, name }`;
 * - `pairs`: `[{ design, theme }]`, the design publication and the theme publication (or null)
 *   content pins exactly or is held back on.
 *
 * Returns `{ packages: [{ name, documentId, texts }], counts }`: for each package with
 * something to publish, the package texts in order (`documentId` null for a package to
 * create). `counts`: `{ packages, created, historic, releases, orphans, unplaced }`.
 */
export function planPackageBackfill(facts) {
  const designs = facts.designs ?? [];
  const memberships = facts.memberships ?? new Map();
  const counts = {
    packages: 0,
    created: 0,
    historic: 0,
    releases: 0,
    orphans: 0,
    unplaced: 0,
  };
  const current = designs.filter((d) => d.current);
  const byPublication = new Map(designs.map((d) => [d.publicationId, d]));
  const themes = new Set(
    current.filter((d) => d.kind === "theme").map((d) => d.name),
  );
  const packages = new Map(
    (facts.packages ?? []).map((p) => [p.documentId, p]),
  );
  // Two package documents of one name (two passes that raced before the create took the
  // package lock): the one with publications, else the one memberships point to, else the
  // first listed (the newest).
  const pointed = new Set(
    [...memberships.values()].map((m) => m.packageDocumentId),
  );
  const rank = (p) =>
    (p.published?.length ? 2 : 0) + (pointed.has(p.documentId) ? 1 : 0);
  const packageByName = new Map();
  for (const p of facts.packages ?? []) {
    const had = packageByName.get(p.name);
    if (!had || rank(p) > rank(had)) packageByName.set(p.name, p);
  }
  // Each current member's package name: its membership's, else its home.
  const groups = new Map();
  for (const d of current) {
    const held = memberships.get(d.documentId);
    let name = held
      ? (packages.get(held.packageDocumentId)?.name ?? null)
      : null;
    if (!held) {
      if (d.kind === "theme") name = d.name;
      else if (d.theme && themes.has(d.theme)) name = d.theme;
      // No theme or base: the tenant default theme's package.
      else if (!d.theme && themes.has(facts.defaultTheme))
        name = facts.defaultTheme;
    }
    if (!name) {
      counts.unplaced += 1;
      continue;
    }
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ design: d, was: held?.name ?? d.name });
  }
  const out = [];
  for (const [name, members] of groups) {
    const existing = packageByName.get(name) ?? null;
    const published = existing?.published ?? [];
    const last = published.at(-1) ?? null;
    const texts = [];
    if (!last || isPre(last.version)) {
      // The history, then 1.0.0, from the members' current publications.
      const themeMember = members.find((m) => m.design.kind === "theme");
      const base = members
        .map((m) => ({
          kind: m.design.kind,
          name: m.design.name,
          version: m.design.version,
        }))
        .sort((a, b) => (a.kind === "theme" ? -1 : b.kind === "theme" ? 1 : 0));
      const baseKey = withoutVersion(manifestOf(name, "0.0.0", base));
      const inGroup = new Map(members.map((m) => [m.design.documentId, m]));
      const variants = [];
      const seen = new Set([baseKey]);
      const sorted = [...(facts.pairs ?? [])]
        .map((pair) => ({
          design: byPublication.get(pair.design) ?? null,
          theme: pair.theme ? (byPublication.get(pair.theme) ?? null) : null,
        }))
        .filter(
          (pair) =>
            pair.design &&
            pair.design.kind !== "theme" &&
            inGroup.has(pair.design.documentId),
        )
        .sort(
          (a, b) =>
            a.design.createdAt.localeCompare(b.design.createdAt) ||
            (a.theme?.createdAt ?? "").localeCompare(b.theme?.createdAt ?? ""),
        );
      for (const pair of sorted) {
        const was = inGroup.get(pair.design.documentId).design.name;
        const list = base
          .filter((m) => !(m.kind === pair.design.kind && m.name === was))
          .concat({
            kind: pair.design.kind,
            name: pair.design.name,
            version: pair.design.version,
          })
          .map((m) =>
            m.kind === "theme" &&
            pair.theme?.kind === "theme" &&
            themeMember &&
            pair.theme.name === m.name
              ? { ...m, version: pair.theme.version }
              : m,
          );
        const key = withoutVersion(manifestOf(name, "0.0.0", list));
        if (seen.has(key)) continue;
        seen.add(key);
        variants.push(list);
      }
      const all = [
        ...variants.map((list, i) =>
          manifestOf(name, `1.0.0-pinned.${i + 1}`, list),
        ),
        manifestOf(name, "1.0.0", base),
      ];
      for (const manifest of all) {
        if (last && byVersion(manifest.version, last.version) <= 0) continue;
        texts.push(packageText(manifest));
        if (isPre(manifest.version)) counts.historic += 1;
        else counts.releases += 1;
      }
    } else {
      // Orphans: each member whose current publication no version of the package holds.
      let manifest = last.manifest;
      const held = new Set(
        published.flatMap((p) => p.members.map((m) => m.memberPublicationId)),
      );
      for (const { design, was } of members) {
        if (held.has(design.publicationId)) continue;
        const next = nextPackageText(manifest, {
          kind: design.kind,
          name: design.name,
          version: design.version,
          was,
        });
        if (next === null) continue;
        texts.push(next);
        manifest = parsePackage(next).manifest;
        counts.orphans += 1;
      }
    }
    if (!texts.length) continue;
    counts.packages += 1;
    if (!existing) counts.created += 1;
    out.push({ name, documentId: existing?.documentId ?? null, texts });
  }
  return { packages: out, counts };
}

/**
 * DG-547: whether the theme package backfill still has work for an administrator: a live
 * published theme or design is in no package, or its current publication is not the one its
 * package's current version holds. One statement (repositories `packagesWaiting`).
 */
export async function designPackagesWaiting(tx) {
  if (typeof tx.designRecords?.packagesWaiting !== "function") return false;
  return tx.designRecords.packagesWaiting();
}

const everything = async () => true;

/** The backfill's facts (`planPackageBackfill`), read in one transaction. */
export async function backfillFacts(tx, tenantId) {
  const { entries, current, chosen } = await loadDesignEntries(tx, tenantId);
  const designs = entries
    .filter((e) => PACKAGE_MEMBER_KINDS.includes(e.kind))
    .map((e) => {
      const link =
        e.kind === "theme" ? null : contentLinks(e.kind, e.manifest).theme;
      return {
        kind: e.kind,
        name: e.name,
        version: e.version,
        publicationId: e.publicationId,
        documentId: e.documentId,
        createdAt: e.createdAt,
        current: e.current,
        theme:
          link?.name && !BASE_ALIASES.includes(link.name) ? link.name : null,
        base: Boolean(link?.name && BASE_ALIASES.includes(link.name)),
      };
    })
    .filter((d) => typeof d.name === "string" && typeof d.version === "string");
  const fallback = current.get(chosen.theme);
  const defaultTheme =
    fallback?.kind === "theme" && typeof fallback.name === "string"
      ? fallback.name
      : null;
  const rows = await tx.designRecords.packagePublications({
    limit: MAX_BACKFILL_CONTENT,
  });
  if (rows.length > MAX_BACKFILL_CONTENT)
    throw new StoreError("capacity-exceeded");
  // DG-548: a package draft in somebody's Personal area is theirs, whatever it is named; the
  // backfill neither publishes it nor counts its name as taken.
  const found = await tx.designRecords.followerCandidates({
    kind: "design-package",
    limit: MAX_BACKFILL_CONTENT,
  });
  if (found.length > MAX_BACKFILL_CONTENT)
    throw new StoreError("capacity-exceeded");
  const docs = found.filter(inDesignArea);
  const heads = await tx.designRecords.revisionTexts(
    docs.map((d) => d.headRevisionId),
  );
  const packages = [];
  for (const doc of docs) {
    const published = rows
      .filter((r) => r.documentId === doc.documentId)
      .map((r) => ({
        version: parsePackage(r.text).manifest?.version ?? null,
        manifest: parsePackage(r.text).manifest,
        members: r.members,
      }))
      .filter((p) => p.manifest);
    const name =
      published.at(-1)?.manifest.package ??
      parsePackage(heads.get(doc.headRevisionId) ?? "").manifest?.package ??
      null;
    if (name) packages.push({ documentId: doc.documentId, name, published });
  }
  const memberships = await tx.designRecords.packageMemberships(null);
  // The pairs are read only while some package still has its history to write.
  const released = new Set(
    packages
      .filter((p) => p.published.some((v) => !isPre(v.version)))
      .map((p) => p.name),
  );
  const needsHistory = designs.some(
    (d) => d.current && d.kind === "theme" && !released.has(d.name),
  );
  const pairs = needsHistory ? await contentPairs(tx, tenantId) : [];
  return {
    designs: designs.map(({ base, ...d }) =>
      base ? { ...d, theme: null } : d,
    ),
    defaultTheme,
    packages,
    memberships,
    pairs,
  };
}

/**
 * The distinct `{ design, theme }` publication pairs the current publications of stories and
 * documents resolve in the live view while they pin a design version exactly or are held back
 * on an older major.
 */
async function contentPairs(tx, tenantId) {
  const out = new Map();
  for (const kind of ["story", "doc"]) {
    const docs = await tx.designRecords.followerCandidates({
      kind,
      limit: MAX_BACKFILL_CONTENT,
    });
    if (docs.length > MAX_BACKFILL_CONTENT)
      throw new StoreError("capacity-exceeded");
    const ids = docs.map((d) => d.publicationId).filter(Boolean);
    for (let i = 0; i < ids.length; i += MAX_RESOLUTION_BATCH) {
      const resolved = await resolvePublications(tx, {
        publicationIds: ids.slice(i, i + MAX_RESOLUTION_BATCH),
        view: "live",
        readable: everything,
        tenantId,
      });
      for (const resolution of resolved.values()) {
        const design = resolution?.chain.find((l) => l.layer === "design");
        if (!design?.publicationId) continue;
        if (design.rule !== "pin" && !design.heldBack) continue;
        const theme =
          resolution.chain.find((l) => l.layer === "theme")?.publicationId ??
          null;
        out.set(`${design.publicationId}:${theme}`, {
          design: design.publicationId,
          theme,
        });
      }
    }
  }
  return [...out.values()];
}

/**
 * DG-547: runs one backfill pass as administrator `actor` (see the module comment). Creates
 * each missing package document in Design › Themes and publishes the planned versions, at
 * most `maxVersions` and until `deadline` (a `clock()` time). Logs `design-package-backfill`
 * with the counts and audits `admin.design-packages.backfill` when it published. Returns
 * `{ published, complete, counts }`; refusals of one package are logged and skip it.
 */
export async function backfillDesignPackages({
  store,
  tenantId,
  directory,
  administratorEvidence,
  actor,
  logger = () => {},
  clock = Date.now,
  shippedIcon = null,
  maxVersions = MAX_BACKFILL_VERSIONS,
  deadline = clock() + BACKFILL_BATCH_MS,
}) {
  const settings = { store, clock, tenantId };
  const c = createServiceContext({ ...settings, administratorEvidence });
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: administratorEvidence,
  });
  const plan = await store.read(async (tx) => {
    const state = await c.authenticate(tx, actor);
    if (!(await administrators.evidence(tx, { actor, now: state.now })))
      throw new StoreError("forbidden");
    return planPackageBackfill(await backfillFacts(tx, tenantId));
  });
  const log = (result, extra = {}) =>
    logSafely(logger, {
      event: "design-package-backfill",
      result,
      ...plan.counts,
      ...extra,
    });
  if (!plan.packages.length) {
    log("nothing");
    return { published: 0, complete: true, counts: plan.counts };
  }
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    shippedIcon,
  });
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const requestId = () => `design-packages-${randomUUID()}`;
  let published = 0;
  let failed = 0;
  let complete = true;
  let folderId = null;
  for (const item of plan.packages) {
    let documentId = item.documentId;
    try {
      for (const text of item.texts) {
        if (published >= maxVersions || clock() >= deadline) {
          complete = false;
          break;
        }
        if (!documentId) {
          folderId ??= (
            await folders.ensureDesignArea({ actor, requestId: requestId() })
          ).children["design-themes"]?.id;
          if (!folderId) throw new StoreError("unavailable");
          // The create takes the package lock and refuses when a live package document of
          // this name exists (another pass made it since the plan): that one is used.
          try {
            documentId = (
              await content.createDesign({
                actor,
                folderId,
                kind: "design-package",
                title: `${item.name} package`,
                manifest: text,
                requestId: requestId(),
              })
            ).value.id;
          } catch (error) {
            if (typeof error?.packageDocumentId !== "string") throw error;
            documentId = error.packageDocumentId;
          }
        }
        const result = await review.publishPackageVersion({
          actor,
          documentId,
          text,
          details: { reason: "design-package-backfill" },
          requestId: requestId(),
        });
        if (!result) throw new StoreError("not-found");
        published += 1;
      }
    } catch (error) {
      failed += 1;
      complete = false;
      logSafely(logger, {
        event: "design-package-not-added",
        name: item.name,
        code: typeof error?.code === "string" ? error.code : "internal",
      });
    }
    if (published >= maxVersions || clock() >= deadline) {
      complete = false;
      break;
    }
  }
  if (published > 0) {
    const id = requestId();
    await store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      if (!(await administrators.evidence(tx, { actor, now: state.now })))
        throw new StoreError("forbidden");
      await tx.audit.append({
        ...commandAudit(actor, DESIGN_PACKAGE_BACKFILL_AUDIT_ACTION, id),
        resourceId: tenantId,
        details: { ...plan.counts, published, failed, complete },
      });
    });
  }
  log(complete ? "complete" : "partial", { published, failed });
  return { published, complete, counts: plan.counts };
}
