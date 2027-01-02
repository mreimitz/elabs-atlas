/**
 * The hosted catalog's services (DG-108): the same reads and edits as local mode's catalog
 * routes (its `server/workspace-plugin.mjs`, removed by DG-113, over `server/catalog-fs.mjs`),
 * over the tenant's catalog in the database (migration 012) instead of `catalog/*.yaml` files. The merge, validators and
 * editors are the pure core (`server/catalog-core.mjs`), which the repository catalog reader
 * (`server/catalog-fs.mjs`) uses too, so both accept and refuse exactly the same input.
 *
 * Authorization is decided here, in each operation's own transaction, never by a route:
 * - reads need a current session (any signed-in person);
 * - writes need current administrator evidence (the shared group seam or an active Atlas
 *   administrator grant, `createAdministratorAuthority`) or, DG-299, ownership of the Catalog
 *   folder holding the changed file: a co-owner of part of the Catalog area passes the gate
 *   (`curator`), and each planned file write is then checked against the folder of the
 *   document holding that file (`ownsFile`); a new file (it lands in the Catalog root) stays
 *   an administrator's. Anyone else is refused `forbidden`. The gate runs before the request
 *   is examined.
 *
 * A text write (entry, documentation, folder, MCP fill) is planned in a read transaction from the
 * current texts, then published through the catalog publisher (DG-129, `catalog-publisher.mjs`):
 * a new version of that catalog file's Catalog-area document, approved by the same
 * curator, whose approval rewrites the tables (revision check, version bump, history row
 * with the actor id). An image upload stays a direct write (`tx.hostedCatalog.addImage`). A
 * tenant without a catalog (not seeded yet) is readable from the engine's release catalog and
 * refuses writes as unavailable.
 *
 * Scope (DG-129, owner decision 2026-10-11): `"public"` (the default) is the Public catalog.
 * `"mine"` is the person's own view: the Public catalog, then the catalog files shared with them
 * for slots Public leaves free, then their own catalog files in Personal (any folder, DG-297), which replace any slot
 * (`personalCatalog` in source-selection.mjs; a file they may not read is left out). In that
 * scope anyone signed in may change entries of their own files (a new revision of that
 * document, `saveOwn`); every other file is refused with "Clone it to Personal first". Every
 * answer carries `files`: the catalog file behind each slot (`origin` public, shared or own,
 * its document and publication), so the page can offer Clone to Personal and Open file.
 */
import { createServiceContext } from "./service-context.mjs";
import { createAdministratorAuthority } from "./facts.mjs";
import { StoreError } from "./store-errors.mjs";
import { entryProducts } from "./product-catalog.mjs";
import { MAX_SOURCE_BYTES } from "./repositories/hosted-catalog.mjs";
import { boundedMetadata, createSourceSelection } from "./source-selection.mjs";
import { effectiveFolderAccess } from "./policy.mjs";
import { descriptorOf } from "./catalog-publisher.mjs";
import { publishedTitle } from "./projections.mjs";
import { designCatalogOf, designEntryDetail } from "./design-catalog.mjs";
import { subjectData } from "./design-resolution.mjs";
import {
  createDesignChangeOperations,
  currentDesignSlugs,
} from "./design-change-services.mjs";
import {
  baseKeyOf,
  createCatalogCache,
  deepFreeze,
  overlayKeyOf,
} from "./catalog-cache.mjs";
import {
  applyDocumentation,
  applyEdit,
  applyFillPatches,
  applyFolder,
  applyNewEntry,
  applyPlacement,
  applyRemove,
  assertNoLoop,
  assertVendorName,
  CatalogError,
  catalogEntryDetail,
  checkDocRef,
  checkPatchBatch,
  missingEntries,
  splitPatches,
  CUSTOM_VENDOR,
  DESIGN_VENDOR,
  docEntry,
  documentationOf,
  editIcon,
  parseImageUpload,
  planDocumentationWrite,
  planEdit,
  planFolder,
  planNewEntry,
  planRemove,
  titleCase,
} from "../catalog-core.mjs";

const EXTENSIONS = { "image/svg+xml": "svg", "image/png": "png" };
/** A stored name is one slug character plus up to 63 more (the table CHECK); longer is a clean 404. */
export const IMAGE_FILE = /^([a-z0-9][a-z0-9-]{0,63})\.(svg|png)$/;

/** A refusal raised inside a transaction survives the store's error mapping as a StoreError. */
const refused = (error) =>
  Object.assign(new StoreError("catalog-refused"), {
    catalogStatus: error.status,
    catalogMessage: error.message,
  });
/** Runs a core step inside a transaction; a `CatalogError` leaves as a `catalog-refused` StoreError. */
async function guard(step) {
  try {
    return await step();
  } catch (error) {
    if (error instanceof CatalogError) throw refused(error);
    throw error;
  }
}
/** Outside the transaction: `catalog-refused` becomes the `CatalogError` again. */
async function unwrap(task) {
  try {
    return await task();
  } catch (error) {
    if (error?.name === "StoreError" && error.code === "catalog-refused")
      throw new CatalogError(error.catalogStatus, error.catalogMessage);
    throw error;
  }
}

/** DG-168: `catalog_get` of a `design/<slug>`: the piece, or a 404 that says how to list them. */
export function designEntryOrMissing(entries, name) {
  const piece = designEntryDetail(entries, name);
  if (piece) return piece;
  throw new CatalogError(
    404,
    'No design piece by that name. find with verb catalog and query "design" lists them.',
  );
}

/** The two catalog scopes; anything else is a bad request. */
const SCOPES = new Set(["public", "mine"]);
function scopeOf(scope) {
  if (scope === undefined) return "public";
  if (!SCOPES.has(scope)) throw new StoreError("invalid-input");
  return scope;
}
/** Refusals that make a catalog file not editable for this person rather than fail the read. */
const UNREADABLE = new Set(["forbidden", "not-found"]);
/** One key per catalog file: a vendor's icons, a vendor's parts, or the folder tree. */
const slotKey = (role, vendor) =>
  `${role}:${role === "hierarchy" ? "" : vendor}`;
const NOT_OWN =
  "This catalog file is not in your Personal catalog. Clone it to Personal first, then change your copy.";

/** A source text larger than the database holds is refused (413) before any insert. */
export function assertSourceSize(text) {
  if (Buffer.byteLength(text ?? "") > MAX_SOURCE_BYTES)
    throw new CatalogError(
      413,
      "The catalog file would be too large. Shorten the content and try again.",
    );
  return text;
}

/** An image's index entry, `custom/<slug>` → `{ path, label, pack }`. */
const imageIcon = (image) => [
  `${CUSTOM_VENDOR}/${image.name}`,
  {
    path: `/icons/${CUSTOM_VENDOR}/${image.name}.${EXTENSIONS[image.mediaType]}`,
    label: titleCase(image.name),
    pack: CUSTOM_VENDOR,
  },
];

/**
 * `createHostedCatalogServices({ store, tenantId, clock?, administratorEvidence?, loadEngine,
 * publisher?, onChange?, merge?, logger? })`. `loadEngine` yields the private content engine
 * (`ICON_INDEX`, `ICON_NAMES`, `RELEASE_CATALOG`); `publisher()` yields the catalog publisher
 * (null refuses text writes as unavailable); `onChange()` runs after a write commits. `merge`
 * is `mergeCatalog` (a test seam: DG-245 merges once per exact input, `catalog-cache.mjs`).
 */
export function createHostedCatalogServices(config) {
  const {
    administratorEvidence,
    loadEngine,
    publisher = () => null,
    onChange,
    merge,
    logger,
    ...serviceConfig
  } = config;
  const c = createServiceContext({ ...serviceConfig, administratorEvidence }),
    sources = createSourceSelection({ context: c }),
    { store, settings } = c,
    tenantId = settings.tenantId,
    administrators = createAdministratorAuthority({
      tenantId,
      groupEvidence: administratorEvidence,
    });
  if (typeof loadEngine !== "function")
    throw new Error("The hosted catalog needs the content engine loader.");
  const cache = createCatalogCache(merge ? { merge } : {});
  let enginePromise;
  const engineOf = () =>
    (enginePromise ??= Promise.resolve()
      .then(loadEngine)
      .catch((error) => {
        enginePromise = undefined;
        throw error;
      }));

  /**
   * DG-245: the stored catalog (or the release before seeding) at its version. The version row
   * is read first; the source texts only when no base of that version is cached. The value is
   * shared by every request at that version and never mutated (`context` copies the maps).
   * DG-337: while this services instance has loaded no base yet (a fresh process), the version
   * row alone could never hit, so the first read is the stored catalog with its version in one
   * statement (`hostedCatalog.read`), keyed by the version it was read at.
   */
  let baseLoaded = false;
  async function baseOf(tx, engine) {
    if (!baseLoaded) {
      const stored = await tx.hostedCatalog.read({ tenantId });
      const key = baseKeyOf(stored?.version ?? null);
      const value = await cache.base(engine, key, async () => ({
        key,
        value: baseValue(engine, stored),
      }));
      baseLoaded = true;
      return value;
    }
    const version = await tx.hostedCatalog.version({ tenantId });
    return cache.base(engine, baseKeyOf(version), async () => {
      const stored =
        version === null ? null : await tx.hostedCatalog.read({ tenantId });
      // The key names the version the texts were read at (a write between the two reads is
      // newer, never older, than the version row read first).
      const value = baseValue(engine, stored);
      return { key: value.key, value };
    });
  }
  /** The frozen base of `stored` (`hostedCatalog.read`'s answer; null: the release's). */
  function baseValue(engine, stored) {
    const release = engine.RELEASE_CATALOG ?? {};
    const texts = stored
      ? {
          vendors: new Map(
            stored.sources
              .filter((s) => s.role === "vendor")
              .map((s) => [s.vendor, s.text]),
          ),
          parts: new Map(
            stored.sources
              .filter((s) => s.role === "parts")
              .map((s) => [s.vendor, s.text]),
          ),
          hierarchyText:
            stored.sources.find((s) => s.role === "hierarchy")?.text ?? null,
        }
      : {
          vendors: new Map(Object.entries(release.vendors ?? {})),
          parts: new Map(Object.entries(release.parts ?? {})),
          hierarchyText:
            typeof release.hierarchy === "string" ? release.hierarchy : null,
        };
    const images = deepFreeze(
      Object.fromEntries(
        (stored?.images ?? [])
          .map(imageIcon)
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      ),
    );
    const shipped = new Set(
      [...engine.ICON_NAMES].filter((name) => !name.startsWith("custom/")),
    );
    return Object.freeze({
      key: baseKeyOf(stored?.version ?? null),
      seeded: stored !== null,
      ...texts,
      images,
      index: Object.freeze({ ...engine.ICON_INDEX, ...images }),
      known: new Set([...shipped, ...Object.keys(images)]),
    });
  }

  /**
   * The catalog as the core wants it, from the database (or the release before seeding), with
   * the person's own view on top when `mine` is their `personalCatalog`. `merged()` is the
   * cached, frozen merge for exactly this base and overlay; `files()` reads the catalog file
   * behind each slot (per request: a title or publication can change without a new revision).
   */
  async function context(tx, engine, mine = null) {
    const base = await baseOf(tx, engine);
    const texts = {
      vendors: new Map(base.vendors),
      parts: new Map(base.parts),
      hierarchyText: base.hierarchyText,
    };
    const placed = new Map(),
      own = new Map();
    const has = (s) =>
      s.role === "hierarchy"
        ? texts.hierarchyText !== null
        : (s.role === "parts" ? texts.parts : texts.vendors).has(s.vendor);
    const place = (s, origin) => {
      if (s.role === "hierarchy") texts.hierarchyText = s.text;
      else
        (s.role === "parts" ? texts.parts : texts.vendors).set(
          s.vendor,
          s.text,
        );
      placed.set(slotKey(s.role, s.vendor), {
        role: s.role,
        vendor: s.vendor,
        documentId: s.documentId,
        revisionId: s.revisionId,
        publicationId: s.publicationId,
        title: s.title,
        origin,
      });
    };
    for (const s of mine?.shared ?? []) if (!has(s)) place(s, "shared");
    for (const s of mine?.own ?? []) {
      place(s, "own");
      own.set(slotKey(s.role, s.vendor), s);
    }
    const { images, index, known } = base;
    const overlayKey = overlayKeyOf(
      [...placed].map(([slot, s]) => ({
        slot,
        documentId: s.documentId,
        revisionId: s.revisionId,
      })),
    );
    return {
      seeded: base.seeded,
      base,
      ...texts,
      images,
      index,
      known,
      own,
      merged: () =>
        cache.merged(engine, base.key, overlayKey, {
          index,
          iconNames: known,
          vendors: texts.vendors,
          parts: texts.parts,
          hierarchyText: texts.hierarchyText,
          images,
        }),
      /** The catalog file behind each slot: Public's published files, then the overlay's. */
      files: async () => {
        const files = new Map();
        for (const { displayMetadata, ...file } of base.seeded
          ? await tx.catalogs.publishedFiles()
          : [])
          files.set(slotKey(file.role, file.vendor), {
            ...file,
            title: publishedTitle(displayMetadata),
            origin: "public",
          });
        for (const [slot, s] of placed)
          files.set(slot, {
            role: s.role,
            vendor: s.vendor,
            documentId: s.documentId,
            publicationId: s.publicationId,
            title: s.title,
            origin: s.origin,
          });
        return [...files.values()];
      },
      packs: () => [
        ...new Set(Object.values(index).map((entry) => entry.pack)),
      ],
    };
  }
  function assertVendor(ctx, vendor, createVendor = false) {
    assertVendorName(vendor);
    if (
      !ctx.packs().includes(vendor) &&
      !ctx.vendors.has(vendor) &&
      !createVendor
    )
      throw new CatalogError(
        400,
        `No catalog vendor "${vendor}". Set create_vendor: true to create it.`,
      );
  }
  /** A session in a read transaction. */
  async function reader(tx, actor) {
    await c.authenticate(tx, actor);
  }
  /** A session, and its own view when `scope` is "mine" (else null). */
  async function view(tx, actor, scope) {
    return (await viewAndState(tx, actor, scope)).mine;
  }
  /** `view` with the session state it authenticated (`{ mine, state }`). */
  async function viewAndState(tx, actor, scope) {
    const state = await c.authenticate(tx, actor);
    return {
      mine:
        scopeOf(scope) === "mine"
          ? await sources.personalCatalog(tx, actor, state)
          : null,
      state,
    };
  }
  /**
   * DG-258 (RS-22 §9): `entries` with `product`, the Public product the
   * caller may read that binds each vendor entry. An entry nothing binds
   * keeps no `product` key, so it answers as the removed local mode did (DG-112).
   * Frozen as the cached view it is made from (DG-245).
   */
  async function withProducts(tx, actor, state, entries, base) {
    const bound = await entryProducts(tx, c, actor, state, base);
    return Object.freeze(
      entries.map((entry) => {
        const product = entry.part
          ? undefined
          : bound.get(`${entry.vendor}/${entry.slug}`);
        return product ? Object.freeze({ ...entry, product }) : entry;
      }),
    );
  }
  /**
   * DG-299: a session that may change the Public-scope catalog at all, in the caller's own
   * transaction: current administrator evidence, or a co-owner grant of the person's own on
   * part of the Catalog area (`ownsInCatalog`). Returns whether it is an administrator; anyone
   * else is `forbidden`.
   */
  async function curator(tx, actor) {
    const state = await c.authenticate(tx, actor);
    if (await administrators.evidence(tx, { actor, now: state.now }))
      return true;
    const owns = await boundedMetadata(tx, c, state, (r) =>
      r.folders.ownsInCatalog({ tenantId, objectId: actor.objectId }),
    );
    if (!owns) throw new StoreError("forbidden");
    return false;
  }
  /**
   * DG-299: whether the person owns the folder holding catalog document `documentId` (the
   * curated-area rule: their own co-owner grant on it or on a folder above it). A document
   * they may not read is refused by the load itself.
   */
  async function ownsHolder(tx, actor, state, documentId) {
    const facts = await c.load(tx, actor, state, "document.read", {
        kind: "document",
        id: documentId,
      }),
      d = facts.documents?.[documentId],
      access =
        d &&
        effectiveFolderAccess({
          facts,
          actor,
          now: state.now,
          folderId: d.folderId,
        });
    return access?.allowed === true && access.role === "folder-owner";
  }
  /**
   * DG-299: a curator who is no administrator changes the (role, vendor) file only when a
   * document in the Catalog area holds it and they own the folder holding that document
   * (`ownsHolder`). A file without a document would land in the Catalog root, which only an
   * administrator owns.
   */
  async function ownsFile(tx, actor, role, vendor) {
    const state = await c.authenticate(tx, actor);
    const holder = await tx.catalogs.holder(descriptorOf(role, vendor));
    if (holder === null || !(await ownsHolder(tx, actor, state, holder)))
      throw new StoreError("forbidden");
  }
  /**
   * DG-299: `files` (`context().files()`), each with `editable`: whether this person may change
   * it in the view it is listed in, decided as the writes decide. In the Public view a file is
   * editable for an administrator and (`ownsHolder`) for the owner of the Catalog folder holding
   * it; in the Mine view only the person's own files are (the write refuses every other, 409).
   * Only a person who owns some Catalog folder (`ownsInCatalog`) pays a facts load per file.
   */
  async function editableFiles(tx, actor, state, files, scope) {
    if (scopeOf(scope) === "mine")
      return files.map((file) => ({
        ...file,
        editable: file.origin === "own",
      }));
    const admin = Boolean(
      await administrators.evidence(tx, { actor, now: state.now }),
    );
    const curates =
      admin ||
      (await boundedMetadata(tx, c, state, (r) =>
        r.folders.ownsInCatalog({ tenantId, objectId: actor.objectId }),
      ));
    const result = [];
    for (const file of files) {
      let editable = admin;
      if (!admin && curates && file.origin === "public")
        editable = await ownsHolder(tx, actor, state, file.documentId).catch(
          (error) => {
            if (UNREADABLE.has(error?.code)) return false;
            throw error;
          },
        );
      result.push({ ...file, editable });
    }
    return result;
  }
  const { currentDesignEntries, seedDesign, ...designChanges } =
    createDesignChangeOperations({
      store,
      tenantId,
      context: c,
      administrators,
      guard,
      unwrap,
      onChange: () => onChange?.(),
      logger,
    });
  /** One planned source change: `text` replaces `current` (null: a new file). */
  const write = (role, vendor, current, text) => ({
    role,
    vendor,
    current,
    text: assertSourceSize(text),
  });
  /**
   * The work plans its change from the current texts in a read transaction (`{ result, write }`,
   * `write` null when nothing changes). Public scope: a curator first (`curator`; one who is no
   * administrator must own the planned file, `ownsFile`), then the publisher publishes it, refusing a file that changed in between (409); `onChange` after publishing.
   * Mine scope: the change must be to one of the person's own files, saved as its next revision.
   */
  async function mutate(actor, work, scope) {
    const engine = await engineOf();
    const mine = scopeOf(scope) === "mine";
    const planned = await unwrap(() =>
      store.read(async (tx) => {
        let own = null,
          admin = true;
        if (mine) own = await view(tx, actor, "mine");
        else admin = await curator(tx, actor);
        const ctx = await context(tx, engine, own);
        if (!ctx.seeded) throw new StoreError("unavailable");
        const plan = await guard(() => work(ctx));
        if (!admin && plan.write)
          await ownsFile(tx, actor, plan.write.role, plan.write.vendor);
        if (mine && plan.write) {
          const file = ctx.own.get(slotKey(plan.write.role, plan.write.vendor));
          if (!file) throw refused(new CatalogError(409, NOT_OWN));
          plan.write.file = file;
        }
        return plan;
      }),
    );
    if (planned.write === null) return planned.result;
    const governed = publisher();
    if (!governed) throw new StoreError("unavailable");
    const { role, vendor, current, text, file } = planned.write;
    if (mine) {
      await governed.saveOwn({
        actor,
        documentId: file.documentId,
        revisionId: file.revisionId,
        base: current,
        text,
      });
      return planned.result;
    }
    if (await governed.publish({ actor, role, vendor, base: current, text }))
      onChange?.();
    return planned.result;
  }

  /**
   * Stores the uploaded picture `image()` returns (`parseImageUpload`); a taken name is a 409.
   * `administratorOnly` (the standalone upload, DG-299 lead decision 2026-11-01): uploaded
   * images serve the whole Catalog, so only an administrator adds one on its own; a Catalog
   * folder owner adds one only with a new item filed in their folder (`createEntry`).
   */
  function storeImage(actor, image, { administratorOnly = false } = {}) {
    return unwrap(() =>
      store.transaction(async (tx) => {
        if (!(await curator(tx, actor)) && administratorOnly)
          throw new StoreError("forbidden");
        if ((await tx.hostedCatalog.version({ tenantId })) === null)
          throw new StoreError("unavailable");
        return guard(async () => {
          const { name, slug, ext, mediaType, bytes } = image();
          try {
            await tx.hostedCatalog.addImage({
              tenantId,
              name: slug,
              mediaType,
              bytes,
              actorId: actor.id,
            });
          } catch (error) {
            if (error?.code === "conflict")
              throw new CatalogError(
                409,
                `An image named "${name}" already exists.`,
              );
            throw error;
          }
          return {
            name,
            path: `/icons/${CUSTOM_VENDOR}/${slug}.${ext}`,
            label: titleCase(slug),
          };
        });
      }),
    );
  }

  return Object.freeze({
    tenantId,
    ...designChanges,
    /**
     * DG-178: the slugs of the tenant's current design pieces (`currentDesignSlugs`), which
     * MCP's `document_validate` checks a text's `::decoration` lines against, for any session.
     * DG-569: `text` is the Markdown document it checks; the pieces of that document's own
     * design come first, read with the caller's permission, as a save checks them.
     */
    designSlugs: ({ actor, text }) =>
      unwrap(() =>
        store.read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          return currentDesignSlugs(tx, tenantId, {
            subject: { kind: "doc", data: subjectData("doc", text) ?? {} },
            readable: sources.readablePublication(tx, actor, state),
          });
        }),
      ),
    /**
     * DG-323: the tenant's published document design names (`publishedDesignNames`), or null
     * while none is published (the release's names stay the list), as a save checks a front
     * matter's `design` (source-selection.mjs): MCP's `document_validate` checks a text with
     * them, for any session. One statement after the session check; only names leave. DG-611:
     * with the folder design systems' designs the session may read (source-selection.mjs
     * `documentDesignNames`), as its save would accept.
     */
    documentDesignNames: ({ actor }) =>
      unwrap(() =>
        store.read(async (tx) =>
          sources.documentDesignNames(
            tx,
            actor,
            await c.authenticate(tx, actor),
          ),
        ),
      ),
    /**
     * Authorization only, routes call it first: a curator (administrator evidence, or DG-299 a
     * co-owner of part of the Catalog area, whose writes then need the file's folder), or in
     * the "mine" scope any session (the write itself then refuses every file not their own).
     */
    gate: ({ actor, scope }) =>
      store.read((tx) =>
        scopeOf(scope) === "mine"
          ? reader(tx, actor)
          : curator(tx, actor).then(() => undefined),
      ),
    /**
     * GET /api/catalog/all: `{ entries, problems, folders, roots, labels, revision, images,
     * files, design }`, in `scope` ("public" or "mine"). DG-168: `design` is the Design family
     * (`{ entries, problems }`, design-catalog.mjs), the same in every scope; DG-178: the
     * tenant's current pieces (retired ones left out, added ones in, `src` the current picture).
     */
    async readAll({ actor, scope }) {
      const engine = await engineOf();
      await unwrap(() => seedDesign({ actor }));
      return unwrap(() =>
        store.read(async (tx) => {
          const { mine, state } = await viewAndState(tx, actor, scope);
          return guard(async () => {
            const ctx = await context(tx, engine, mine);
            const release = designCatalogOf(engine);
            const merged = ctx.merged();
            return {
              ...merged,
              entries: await withProducts(
                tx,
                actor,
                state,
                merged.entries,
                ctx.base,
              ),
              files: await editableFiles(
                tx,
                actor,
                state,
                await ctx.files(),
                scope,
              ),
              design: {
                entries: await currentDesignEntries({
                  tx,
                  release: release.entries,
                }),
                problems: release.problems,
              },
            };
          });
        }),
      );
    },
    /**
     * DG-331: only `readAll`'s `entries` (the merged catalog with its products, in the
     * person's `scope` view), without the files, their ownership checks or the Design pieces:
     * what a document save checks its ::catalog lines against (content-services.mjs).
     */
    async readEntries({ actor, scope }) {
      const engine = await engineOf();
      return unwrap(() =>
        store.read(async (tx) => {
          const { mine, state } = await viewAndState(tx, actor, scope);
          return guard(async () => {
            const ctx = await context(tx, engine, mine);
            return withProducts(
              tx,
              actor,
              state,
              ctx.merged().entries,
              ctx.base,
            );
          });
        }),
      );
    },
    /**
     * DG-112 MCP `catalog_get`: one entry by full path or legacy alias with its reference
     * snippet, exactly as the removed local tool answered it (`catalogEntryDetail`); unknown is 404.
     * DG-168: a `design/<slug>` name is a Design piece with its `::decoration` as `yaml`.
     */
    async readEntry({ actor, name, scope }) {
      const engine = await engineOf();
      const design = String(name).startsWith(`${DESIGN_VENDOR}/`);
      if (design) await unwrap(() => seedDesign({ actor }));
      return unwrap(() =>
        store.read(async (tx) => {
          const { mine, state } = await viewAndState(tx, actor, scope);
          if (design)
            return guard(async () =>
              designEntryOrMissing(
                await currentDesignEntries({
                  tx,
                  release: designCatalogOf(engine).entries,
                }),
                name,
              ),
            );
          return guard(async () => {
            const ctx = await context(tx, engine, mine);
            const detail = catalogEntryDetail(
              ctx.merged().entries,
              name,
              engine.entrySnippet,
            );
            return (
              await withProducts(tx, actor, state, [detail], ctx.base)
            )[0];
          });
        }),
      );
    },
    /**
     * DG-112 MCP `catalog_missing`: the fill loop's worklist of one existing vendor
     * (`missingEntries`, the same filter as `catalog-fs.missing`).
     */
    async readMissing({ actor, vendor, limit, after, scope }) {
      const engine = await engineOf();
      return unwrap(() =>
        store.read(async (tx) => {
          const mine = await view(tx, actor, scope);
          return guard(async () => {
            const ctx = await context(tx, engine, mine);
            assertVendor(ctx, vendor);
            return missingEntries(ctx.merged().entries, vendor, {
              limit,
              after,
            });
          });
        }),
      );
    },
    /** GET /api/catalog/revision: `{ revision }`, the catalog version only (one row; "0" before seeding). */
    async readRevision({ actor }) {
      return store.read(async (tx) => {
        await reader(tx, actor);
        return {
          revision: (await tx.hostedCatalog.version({ tenantId })) ?? "0",
        };
      });
    },
    /** GET /api/catalog/documentation?ref=: `{ ref, documentation, revision }`. */
    async readDocumentation({ actor, ref, scope }) {
      const engine = await engineOf();
      return unwrap(() =>
        store.read(async (tx) => {
          const mine = await view(tx, actor, scope);
          return guard(async () => {
            checkDocRef(ref);
            const ctx = await context(tx, engine, mine);
            const entry = docEntry(ctx.merged().entries, ref);
            const text =
              (entry.part ? ctx.parts : ctx.vendors).get(entry.vendor) ?? null;
            const { documentation, revision } = documentationOf(text, entry);
            return { ref, documentation, revision };
          });
        }),
      );
    },
    /** One uploaded image's bytes for `/icons/custom/<file>`, or null. */
    async readImage({ actor, file }) {
      const match = IMAGE_FILE.exec(String(file));
      if (!match) return null;
      return store.read(async (tx) => {
        await reader(tx, actor);
        const image = await tx.hostedCatalog.image({
          tenantId,
          name: match[1],
        });
        return image && EXTENSIONS[image.mediaType] === match[2]
          ? {
              bytes: Buffer.from(image.bytes),
              type: image.mediaType,
              revision: image.revision,
            }
          : null;
      });
    },
    /** PUT /api/catalog/documentation: revision-checked, `{ ref, documentation, revision }`. */
    writeDocumentation: ({ actor, input, scope }) =>
      mutate(
        actor,
        async (ctx) => {
          const { ref, documentation, revision } =
            planDocumentationWrite(input);
          const entry = docEntry(ctx.merged().entries, ref);
          const text =
            (entry.part ? ctx.parts : ctx.vendors).get(entry.vendor) ?? null;
          const source = documentationOf(text, entry);
          if (source.revision !== revision)
            throw new CatalogError(
              409,
              "The catalog item changed. Reload before saving documentation.",
            );
          const done = applyDocumentation(source, entry, documentation);
          if (done.unchanged)
            return {
              result: { ref, documentation: done.content, revision },
              write: null,
            };
          return {
            result: {
              ref,
              documentation: done.content,
              revision: done.revision,
            },
            write: write(
              entry.part ? "parts" : "vendor",
              entry.vendor,
              text,
              done.text,
            ),
          };
        },
        scope,
      ),
    /** POST /api/catalog/folders: `{ path, label }`; a stale `revision` is a 409. */
    createFolder: ({ actor, input, scope }) =>
      mutate(
        actor,
        async (ctx) => {
          const plan = planFolder(input);
          const vendor = plan.parent.split("/")[0];
          const vendorExists =
            vendor !== "lucide" &&
            (ctx.packs().includes(vendor) ||
              ctx.vendors.has(vendor) ||
              ctx.parts.has(vendor));
          const entryNames =
            vendorExists && plan.parent === vendor
              ? new Set(ctx.merged().entries.map((entry) => entry.name))
              : null;
          const next = applyFolder(plan, {
            hierarchyText: ctx.hierarchyText,
            vendorExists,
            entryNames,
          });
          return {
            result: { path: next.path, label: next.label },
            write: write("hierarchy", null, ctx.hierarchyText, next.text),
          };
        },
        scope,
      ),
    /** PUT /api/catalog/entry: `{ vendor, slug, file }`. */
    editEntry: ({ actor, input, scope }) =>
      mutate(
        actor,
        async (ctx) => {
          assertVendor(ctx, input?.vendor);
          const plan = planEdit(input);
          const { vendor, slug, part } = plan;
          const own = `${vendor}/${slug}`;
          const shipped = !part && Boolean(ctx.index[own]);
          const icon = editIcon(plan, { shipped, known: ctx.known });
          if (shipped && typeof icon === "string")
            assertNoLoop(ctx.merged().entries, own, icon);
          const sources = part ? ctx.parts : ctx.vendors;
          const current = sources.get(vendor) ?? null;
          const { text, label } = applyEdit(current, plan, { icon, shipped });
          return {
            result: { vendor, slug, file: label },
            write: write(part ? "parts" : "vendor", vendor, current, text),
          };
        },
        scope,
      ),
    /** DELETE /api/catalog/entry: `{ vendor, slug, file }`. */
    removeEntry: ({ actor, input, scope }) =>
      mutate(
        actor,
        async (ctx) => {
          assertVendor(ctx, input?.vendor);
          const plan = planRemove(input);
          const { vendor, slug, part } = plan;
          const current = (part ? ctx.parts : ctx.vendors).get(vendor) ?? null;
          const { text, label } = applyRemove(current, plan);
          return {
            result: { vendor, slug, file: label },
            write: write(part ? "parts" : "vendor", vendor, current, text),
          };
        },
        scope,
      ),
    /**
     * DG-112 MCP `catalog_update`: the metadata fill (`catalog-fs.update`) on the
     * tenant's vendor source, curators only (the browser's catalog write rule, DG-299). The
     * same pure core: `checkPatchBatch`, `splitPatches`, `applyFillPatches`; a curated entry
     * is never touched. One difference, a security decision: the hosted server never fetches
     * a caller-chosen URL, so every non-empty `docs` is written as `docs_unverified: true`
     * and listed in `docsUnverified` (the removed local tool fetched it and marked only unreachable ones).
     * Returns `{ vendor, written, skippedCurated, docsUnverified, rejected }`.
     */
    fillEntries: ({ actor, vendor, entries, createVendor = false }) =>
      mutate(actor, async (ctx) => {
        assertVendor(ctx, vendor, createVendor === true);
        checkPatchBatch(entries);
        const { accepted, rejected } = splitPatches(entries, ctx.known);
        const reachable = accepted.map((p) =>
          typeof p.docs === "string" && p.docs !== "" ? false : null,
        );
        const current = ctx.vendors.get(vendor) ?? null;
        const { text, result } = applyFillPatches({
          vendor,
          text: current,
          partsText: ctx.parts.get(vendor) ?? null,
          accepted,
          rejected,
          reachable,
          // The icon index: shipped icons plus uploaded images.
          isShipped: (name) => Boolean(ctx.index[name]),
          known: ctx.known,
        });
        return {
          result,
          write: text === null ? null : write("vendor", vendor, current, text),
        };
      }),
    /**
     * POST /api/catalog/image: `{ name, path, label }`; an existing name is a 409.
     * Administrators only (`storeImage`); anyone else is 403 `forbidden`.
     */
    async addImage({ actor, input }) {
      const result = await storeImage(actor, () => parseImageUpload(input), {
        administratorOnly: true,
      });
      onChange?.();
      return result;
    },
    /**
     * POST /api/catalog/entry (owner 2026-10-28, the explorer's "Upload icon…"): a new item of
     * `vendor` drawn by an uploaded picture, filed in `folder` (`planNewEntry`). Curators
     * only, Public scope. Everything is checked against the current texts first; then the
     * picture is stored, the vendor file published with the item, and, for a folder below the
     * vendor, the folder tree with its placement. A step that fails keeps the earlier ones (the
     * picture stays among the uploaded images; the item stays at the vendor's top level).
     * Answers `{ name, folder, label, icon }`.
     */
    async createEntry({ actor, input }) {
      const engine = await engineOf();
      const planned = await unwrap(() =>
        store.read(async (tx) => {
          const admin = await curator(tx, actor);
          const ctx = await context(tx, engine, null);
          if (!ctx.seeded) throw new StoreError("unavailable");
          return guard(() => {
            const plan = planNewEntry(input);
            assertVendor(ctx, plan.vendor);
            const name = `${plan.vendor}/${plan.slug}`;
            // A filed entry is named by its folder; its vendor and slug stay.
            if (
              ctx
                .merged()
                .entries.some(
                  (entry) =>
                    entry.vendor === plan.vendor && entry.slug === plan.slug,
                )
            )
              throw new CatalogError(
                409,
                `An item called "${plan.label}" already exists.`,
              );
            if (ctx.known.has(plan.image.name))
              throw new CatalogError(
                409,
                `An image named "${plan.image.name}" already exists.`,
              );
            const current = ctx.vendors.get(plan.vendor) ?? null;
            const writes = [
              write(
                "vendor",
                plan.vendor,
                current,
                applyNewEntry(current, { ...plan, icon: plan.image.name }),
              ),
            ];
            if (plan.folder !== plan.vendor)
              writes.push(
                write(
                  "hierarchy",
                  null,
                  ctx.hierarchyText,
                  applyPlacement(ctx.hierarchyText, {
                    name,
                    folder: plan.folder,
                  }),
                ),
              );
            return { plan, name, writes, admin };
          });
        }),
      );
      const governed = publisher();
      if (!governed) throw new StoreError("unavailable");
      const { plan, name, writes } = planned;
      // DG-299: a curator who is no administrator owns every file the item touches.
      if (!planned.admin)
        await unwrap(() =>
          store.read(async (tx) => {
            for (const { role, vendor } of writes)
              await ownsFile(tx, actor, role, vendor);
          }),
        );
      await storeImage(actor, () => plan.image);
      try {
        for (const { role, vendor, current, text } of writes)
          await governed.publish({ actor, role, vendor, base: current, text });
      } finally {
        onChange?.();
      }
      return {
        // The name the catalog lists it by: filed below the vendor, the folder's path.
        name:
          plan.folder === plan.vendor ? name : `${plan.folder}/${plan.slug}`,
        folder: plan.folder,
        label: plan.label,
        icon: plan.image.name,
      };
    },
  });
}
