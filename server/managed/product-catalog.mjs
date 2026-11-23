import { createHash } from "node:crypto";
import {
  applyEdit,
  parseCatalog,
  parseHierarchyText,
  parseImageUpload,
} from "../catalog-core.mjs";
import { EMPTY_HIERARCHY } from "../catalog-hierarchy.mjs";
import { areaSlotsOf } from "./catalog-documents.mjs";
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import { catalogIconReference, wsDocumentId } from "./profile-checks.mjs";
import { StoreError } from "./store-errors.mjs";
import { YAML_CATALOG_WRITE_LIMITS, yamlWriteProblem } from "./safe-yaml.mjs";
import { READ_BUDGET_COUNTERS } from "./repositories/read-models.mjs";
import { ROLE_MAP_FOLDERS } from "./role-map-cache.mjs";

/**
 * A product's catalog binding (DG-258, RS-22 contract §3 and §9): the one
 * Public catalog entry a product file's `catalog` names, the rule that one
 * entry is bound by at most one Public product, and the projection that
 * makes the bound entry draw the product's icon.
 *
 * Owner decisions logged 2026-10-31 (open decisions, DG-258): no system
 * subject exists, so the catalog file's revision, proposal and publication
 * are written by the approver whose approval caused them, with
 * `audit.details.onBehalfOf` naming them and `from: "product"`; the image
 * key is content-addressed (`product-<slug>-<12 hex>`), since the contract's
 * `product/<slug>` breaks the image name rule and images are never replaced.
 */

/** DG-331: the refusal also quotes the reference and names the finder call. */
const CATALOG_MESSAGE = (path, reference) =>
  `\`${path}\` names no entry of the Public catalog. Reference: ${JSON.stringify(String(reference))}. To find one you may use, use find with verb catalog.`;

/**
 * DG-443: whether stored catalog text `text` (a vendor file, the hierarchy) holds a catalog
 * source's YAML write bounds (safe-yaml.mjs `yamlWriteProblem` with `YAML_CATALOG_WRITE_LIMITS`:
 * no alias at all), checked before `parseCatalog` or `parseHierarchyText` (the bare `yaml`
 * parser, no read budget) sees it. A file stored before DG-64 may be past one: it reads as an
 * unreadable file does. The last answer is kept, as one vendor text is read for every product.
 */
let lastBound = { text: null, within: true };
function withinCatalogBounds(text) {
  if (lastBound.text !== text)
    lastBound = {
      text,
      within: yamlWriteProblem(text, YAML_CATALOG_WRITE_LIMITS) === null,
    };
  return lastBound.within;
}

/**
 * The `catalog` reference a product file's text names, or null when it
 * binds none.
 */
export function catalogReference(text) {
  if (typeof text !== "string") return null;
  const reference = inspectProfileDescriptor("product", text).profile?.catalog;
  return typeof reference === "string" ? reference : null;
}

/**
 * The tenant's hosted catalog as the binding reads it: `vendor(id)`, the
 * Public vendor file's text or null, and `hierarchy`, the catalog folders
 * (the empty hierarchy before seeding or when the file needs repair).
 */
async function catalogView(tx, tenantId) {
  const sources = (await tx.hostedCatalog.read({ tenantId }))?.sources ?? [];
  return viewOfTexts(
    sources.find((s) => s.role === "hierarchy")?.text ?? null,
    (id) =>
      sources.find((s) => s.role === "vendor" && s.vendor === id)?.text ?? null,
  );
}

function viewOfTexts(hierarchyText, vendor) {
  let hierarchy = EMPTY_HIERARCHY;
  // DG-443: a hierarchy past a bound resolves as one that needs repair.
  if (typeof hierarchyText === "string" && !withinCatalogBounds(hierarchyText))
    return { hierarchy, vendor };
  try {
    hierarchy = parseHierarchyText(hierarchyText).hierarchy;
  } catch {
    // A hierarchy that needs repair resolves only `vendor/slug` names.
  }
  return { hierarchy, vendor };
}

const viewsOfBases = new WeakMap();

/**
 * DG-337: the same view from a cached catalog base (`{ seeded, hierarchyText, vendors }`, frozen
 * and shared per catalog version), so a request that already holds the base reads no sources
 * again and parses the hierarchy once per version, not once per request. Before seeding the
 * stored catalog is empty (`catalogView`'s answer), whatever release texts the base carries.
 */
export function catalogViewOfBase(base) {
  let view = viewsOfBases.get(base);
  if (!view) {
    view = base.seeded
      ? viewOfTexts(base.hierarchyText, (id) => base.vendors.get(id) ?? null)
      : viewOfTexts(null, () => null);
    viewsOfBases.set(base, view);
  }
  return view;
}

/**
 * The entry `{ vendor, slug }` a `catalog` reference names, as references
 * resolve it (`catalogEntryNames`): `catalog/<vendor>/<slug>` (the entry's
 * legacy name) or `catalog/<folders>/<slug>`, its folder path in the
 * catalog hierarchy; null when it names neither. Slash-bearing aliases are
 * not followed.
 */
function entryOf(view, reference) {
  const path = String(reference).replace(/^catalog\//, "");
  const parts = path.split("/");
  if (parts.length === 2) return { vendor: parts[0], slug: parts[1] };
  const entry = folderPaths(view).get(path);
  return entry ? { ...entry } : null;
}

const pathsOfViews = new WeakMap();

/**
 * DG-337 M: each `<folder>/<slug>` path of `view`'s hierarchy to the first entry filed there (the
 * entry `entryOf`'s scan of the hierarchy found first), built once per view instead of scanning
 * every entry for every product. A view is never changed (`catalogViewOfBase` caches it).
 */
function folderPaths(view) {
  let paths = pathsOfViews.get(view);
  if (!paths) {
    paths = new Map();
    for (const [name, folder] of Object.entries(view.hierarchy.entries ?? {})) {
      const [vendor, slug] = name.split("/");
      const path = `${folder}/${slug}`;
      if (!paths.has(path)) paths.set(path, Object.freeze({ vendor, slug }));
    }
    pathsOfViews.set(view, paths);
  }
  return paths;
}

/** The binding's identity: the entry's `vendor/slug`, else the reference. */
const bindingKey = (view, reference) => {
  const entry = entryOf(view, reference);
  return entry ? `${entry.vendor}/${entry.slug}` : reference;
};

/**
 * The fields of entry `slug` in the vendor file `text`, or null (also for a file past a YAML
 * bound, DG-443).
 */
function entryFields(text, vendor, slug) {
  if (typeof text !== "string" || !withinCatalogBounds(text)) return null;
  const parsed = parseCatalog(text, `catalog/${vendor}.yaml`);
  const fields = parsed.problem ? null : parsed.data?.[slug];
  return fields && typeof fields === "object" && !Array.isArray(fields)
    ? fields
    : null;
}

/**
 * Whether `entry` (`entryOf`) exists in the Public catalog: an entry of its
 * vendor file there, or a shipped icon the release draws for it
 * (`shippedIcon(name)`, the content engine's icon index; absent, only the
 * files count).
 */
async function entryExists(view, entry, shippedIcon) {
  if (entry === null) return false;
  if (entryFields(view.vendor(entry.vendor), entry.vendor, entry.slug))
    return true;
  return typeof shippedIcon === "function"
    ? (await shippedIcon(`${entry.vendor}/${entry.slug}`)) === true
    : false;
}

/**
 * DG-314: whether the `catalog` reference `reference` names an entry of the
 * tenant's Public catalog, as the save's `catalogBindingDiagnostic` decides
 * (`product_catalog_set` refuses before it writes, also for a private
 * product, whose save would only warn). Reads only.
 */
export async function catalogEntryExists(
  tx,
  { tenantId, reference, shippedIcon },
) {
  const view = await catalogView(tx, tenantId);
  return entryExists(view, entryOf(view, reference), shippedIcon);
}

/**
 * Whether the release draws icon `name` (a catalog entry without a file
 * key), read once from the content engine's icon index; undefined without
 * `loadEngine` (unit wiring: only the catalog files count). The same rule
 * as content-services.mjs's own lookup.
 */
export function shippedIconLookup(loadEngine) {
  if (typeof loadEngine !== "function") return undefined;
  let icons;
  return async (name) =>
    (icons ??= Promise.resolve()
      .then(loadEngine)
      .then((engine) => new Set(engine.ICON_NAMES))
      .catch((error) => {
        icons = undefined;
        throw error;
      })).then((set) => set.has(name) && !name.startsWith("custom/"));
}

/**
 * The save's diagnostic for a `catalog` that names no Public entry
 * (`ref-missing` at `catalog`, an error: a shared product refuses the
 * revision, 400), or null.
 */
export async function catalogBindingDiagnostic(
  tx,
  { tenantId, text, shippedIcon, diagnostic },
) {
  const reference = catalogReference(text);
  if (reference === null) return null;
  const view = await catalogView(tx, tenantId);
  return (await entryExists(view, entryOf(view, reference), shippedIcon))
    ? null
    : diagnostic("ref-missing", "error", CATALOG_MESSAGE("catalog", reference));
}

/**
 * DG-311: the save's diagnostic for a `defaults.icon` that names a catalog
 * entry (`catalog/<vendor>/<entry>`) the Public catalog does not have
 * (`ref-missing` at `defaults.icon`, an error, as `catalogBindingDiagnostic`
 * checks `catalog`), or null: a `ws/` icon, no icon, or an entry that exists.
 * Such an icon is a reference that follows the entry, not a document: it is
 * not pinned, placed or checked for publication, and the icon projection
 * (`projectProductIcon`, `productsDrawnBy`, `catalogBindingOf`) reads only a
 * `ws/` icon.
 */
export async function catalogIconDiagnostic(
  tx,
  { tenantId, text, shippedIcon, diagnostic },
) {
  if (typeof text !== "string") return null;
  const icon = catalogIconReference(
    inspectProfileDescriptor("product", text).profile?.defaults?.icon,
  );
  if (icon === null) return null;
  const view = await catalogView(tx, tenantId);
  return (await entryExists(view, entryOf(view, icon), shippedIcon))
    ? null
    : diagnostic(
        "ref-missing",
        "error",
        CATALOG_MESSAGE("defaults.icon", icon),
      );
}

/**
 * Whether `actor` may read product `documentId`: its head (`document.read`,
 * a contributor), else its publication `publicationId` (`publication.read`,
 * a folder reader, who reads the published version only). A denial or a
 * missing document is false, never an error.
 */
export async function readable(tx, c, actor, state, documentId, publicationId) {
  try {
    const resource = { kind: "document", id: documentId };
    const facts = await c.load(tx, actor, state, "document.read", resource);
    const revisionId = facts.documents[documentId]?.headRevisionId;
    c.decide(facts, actor, state.now, "document.read", {
      ...resource,
      revisionId,
    });
    return true;
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
  }
  if (typeof publicationId !== "string") return false;
  try {
    const resource = { kind: "publication", id: publicationId };
    const facts = await c.load(tx, actor, state, "publication.read", resource);
    c.decide(facts, actor, state.now, "publication.read", resource);
    return facts.publications[publicationId]?.documentId === documentId;
  } catch (error) {
    if (error instanceof StoreError) return false;
    throw error;
  }
}

/**
 * The Public product other than `except` (documents) that binds the entry
 * `reference` names: `{ documentId, name, reference }`, or null. Two
 * spellings of one entry are one binding (`bindingKey`). Read as the slug
 * rule reads (`freeProjectSlug`): every live product file below
 * Public/Products, its publication's text else its head's; a trashed
 * product is not live, so it releases its entry.
 */
async function bindingHolder(tx, view, { reference, except = [] }) {
  const key = bindingKey(view, reference);
  for (const other of await tx.products.publicProfiles()) {
    if (except.includes(other.documentId) || other.text === null) continue;
    const theirs = catalogReference(other.text);
    if (theirs !== null && bindingKey(view, theirs) === key)
      return {
        documentId: other.documentId,
        publicationId: other.publicationId,
        name:
          inspectProfileDescriptor("product", other.text).profile?.name ??
          other.title,
        reference,
      };
  }
  return null;
}

/**
 * Refuses `text` (a product file's revision) when another Public product
 * binds the same entry (RS-22 §3): `product-catalog-bound` (409) with
 * `reference`, and `productName` only when `actor` may read that product.
 * `except` are the documents that are this product (itself, the Public
 * document its draft publishes as). Nothing for other kinds.
 */
export async function freeCatalogBinding(
  tx,
  c,
  actor,
  state,
  { kind, text, except = [] },
) {
  if (kind !== "product") return;
  const reference = catalogReference(text);
  if (reference === null) return;
  const holder = await bindingHolder(
    tx,
    await catalogView(tx, c.settings.tenantId),
    { reference, except: except.filter(Boolean) },
  );
  if (holder === null) return;
  const named = await readable(
    tx,
    c,
    actor,
    state,
    holder.documentId,
    holder.publicationId,
  );
  throw Object.assign(new StoreError("product-catalog-bound"), {
    reference: holder.reference,
    ...(named && typeof holder.name === "string"
      ? { productName: holder.name }
      : {}),
  });
}

/** The image key of a product's icon (owner decision, logged 2026-10-31). */
export function productImageName(slug, contentHash) {
  const hex = String(contentHash)
    .replace(/^sha256:/, "")
    .slice(0, 12);
  return `product-${String(slug).slice(0, 43)}-${hex}`;
}

/**
 * The catalog file text that makes `entry` draw `icon`, filling `name` and
 * `description` from the product only where the entry has none, or null
 * when the text already says so (or cannot be edited).
 */
export function projectedText(text, entry, { icon, name, description }) {
  const parsed = parseCatalog(text ?? "", `catalog/${entry.vendor}.yaml`);
  if (parsed.problem) return null;
  const fields = parsed.data?.[entry.slug];
  const exists = fields && typeof fields === "object" && !Array.isArray(fields);
  const blank = (key) =>
    !exists || typeof fields[key] !== "string" || !fields[key].trim();
  const edit = {
    name: blank("name") && typeof name === "string" ? name : undefined,
    description:
      blank("description") && typeof description === "string" && description
        ? description
        : undefined,
  };
  let next;
  try {
    next = applyEdit(
      text,
      { vendor: entry.vendor, slug: entry.slug, part: false, fields: edit },
      // A shipped icon without a file entry gains one (`applyEdit`).
      { icon, shipped: !exists },
    ).text;
  } catch {
    return null;
  }
  return next === text ? null : next;
}

/**
 * DG-259: the bytes of the icon entry `{ vendor, slug }` of the vendor file
 * `text` draws now (its `icon`, else the release's `<vendor>/<slug>`): an
 * uploaded image's (`custom/<name>`) from the tenant's catalog images, a
 * shipped one's through `shippedIcon`; null when unknown.
 */
async function drawnIconBytes(tx, tenantId, text, entry, { shippedIcon }) {
  const fields = entryFields(text, entry.vendor, entry.slug);
  const icon =
    typeof fields?.icon === "string"
      ? fields.icon
      : `${entry.vendor}/${entry.slug}`;
  const custom = /^custom\/([a-z0-9][a-z0-9-]*)$/.exec(icon);
  if (custom)
    return (
      (await tx.hostedCatalog.image({ tenantId, name: custom[1] }))?.bytes ??
      null
    );
  return shippedIcon ? shippedIcon(icon) : null;
}

/**
 * The bound entry projection of Public product `productDocumentId`
 * (RS-22 §9), in the approval's transaction, after its publication (or its
 * icon's): when the product sits below Public/Products, its publication
 * binds an existing entry and names an SVG icon with a publication, the
 * icon is stored among the tenant's catalog images (once per content) and
 * the owning Public/Catalog document is published with the entry's `icon`
 * set to it. `publish(tx, { documentId, text, summary, details, redraft })`
 * is the review services' server publication (`publishServerRevision`). Returns
 * whether a catalog file was published. A product that binds nothing, or
 * whose entry already draws the icon, changes nothing; unbinding or trashing
 * a product never reaches here, so its entry stays as it is. DG-259
 * (ruling 2026-10-31): nor does an icon whose bytes are the ones the entry
 * draws now, its stored image's or, through `shippedIcon(name)` (the
 * release icon's bytes or null; without it a shipped icon never matches),
 * its shipped icon's, as a product made from its entry has.
 */
export async function projectProductIcon(
  tx,
  c,
  actor,
  state,
  { productDocumentId, publish, shippedIcon = null },
) {
  const tenantId = c.settings.tenantId;
  const product = (await tx.products.publicProfiles()).find(
    (p) => p.documentId === productDocumentId,
  );
  if (!product || product.text === null) return false;
  const slots = await areaSlotsOf(tx, c, state, product.folderId);
  if ((slots.find((slot) => slot !== null) ?? null) !== "public-products")
    return false;
  const reference = catalogReference(product.text);
  const profile = inspectProfileDescriptor("product", product.text).profile;
  const iconId = wsDocumentId(profile?.defaults?.icon);
  if (reference === null || !iconId || typeof profile?.slug !== "string")
    return false;
  const entry = entryOf(await catalogView(tx, tenantId), reference);
  if (entry === null) return false;
  const svg = await tx.products.publishedSvg(iconId);
  if (svg === null) return false;
  const name = productImageName(profile.slug, svg.contentHash);
  let image;
  try {
    image = parseImageUpload({
      name,
      data: `data:image/svg+xml;base64,${Buffer.from(svg.bytes).toString("base64")}`,
    });
  } catch {
    // Too large or not a safe SVG for the catalog: the entry keeps its icon
    // (ProductResolved shows `iconInSync: false`).
    return false;
  }
  const holder = await tx.catalogs.holder({
    format: "atlas-catalog-v1",
    role: "vendor",
    vendor: entry.vendor,
  });
  if (holder === null) return false;
  const projection = await tx.catalogs.projection(holder);
  if (!projection?.registered || projection.text === null) return false;
  // DG-443: a file past a bound is not edited, as one `projectedText` cannot edit, before
  // anything parses it here (`drawnIconBytes`, `projectedText`) or an image is stored.
  if (!withinCatalogBounds(projection.text)) return false;
  const drawn = await drawnIconBytes(tx, tenantId, projection.text, entry, {
    shippedIcon,
  });
  if (drawn !== null && Buffer.from(drawn).equals(Buffer.from(svg.bytes)))
    return false;
  // The save already refused an entry the Public catalog lacks; a shipped
  // icon without a file entry gains one here (`projectedText`).
  const edit = (from) =>
    projectedText(from, entry, {
      icon: image.name,
      name: profile.name,
      description: profile.summary,
    });
  const text = edit(projection.text);
  if (text === null) return false;
  const stored = await tx.hostedCatalog.image({ tenantId, name });
  if (stored === null)
    await tx.hostedCatalog.addImage({
      tenantId,
      name,
      mediaType: image.mediaType,
      bytes: image.bytes,
      actorId: actor.id,
    });
  await publish(tx, {
    documentId: holder,
    text,
    summary: `Icon from product ${profile.name}`,
    details: {
      from: "product",
      productDocumentId,
      onBehalfOf: actor.id,
    },
    redraft: edit,
  });
  return true;
}

/**
 * The Public products whose published `defaults.icon` is Image asset
 * `imageDocumentId` and that bind an entry: their document ids (a new
 * publication of the icon projects each, RS-22 §9).
 */
export async function productsDrawnBy(tx, imageDocumentId) {
  const ids = [];
  for (const p of await tx.products.publicProfiles()) {
    if (p.text === null) continue;
    const profile = inspectProfileDescriptor("product", p.text).profile;
    if (
      wsDocumentId(profile?.defaults?.icon) === imageDocumentId &&
      catalogReference(p.text) !== null
    )
      ids.push(p.documentId);
  }
  return ids;
}

/**
 * `ProductResolved.product.catalog` (RS-22 §6): `{ reference, bound,
 * iconInSync }` for a product file's text, or null when it binds nothing.
 * `bound` is whether this document is the Public product holding the entry;
 * `iconInSync` whether the entry's current icon is the stored image of the
 * product's published icon (the key is content-addressed: the same key is
 * the same bytes).
 */
export async function catalogBindingOf(tx, { tenantId, documentId, text }) {
  const reference = catalogReference(text);
  if (reference === null) return null;
  const view = await catalogView(tx, tenantId);
  const holder = await bindingHolder(tx, view, { reference });
  const bound = holder?.documentId === documentId;
  const entry = entryOf(view, reference);
  let iconInSync = false;
  if (bound && entry !== null) {
    const profile = inspectProfileDescriptor("product", text).profile;
    const iconId = wsDocumentId(profile?.defaults?.icon);
    const svg = iconId ? await tx.products.publishedSvg(iconId) : null;
    if (svg && typeof profile?.slug === "string")
      iconInSync =
        entryFields(view.vendor(entry.vendor), entry.vendor, entry.slug)
          ?.icon ===
        `custom/${productImageName(profile.slug, svg.contentHash)}`;
  }
  return { reference, bound, iconInSync };
}

/**
 * The catalog references diagrams may pin the entry each of `documentIds`
 * holds by (RS-22 §6 `listProductUses` via `catalog`), as a Map from
 * document id to its spellings: the entry's legacy `catalog/<vendor>/<slug>`
 * and, when the hierarchy files it, `catalog/<folders>/<slug>`. A product
 * holds an entry as `bindingHolder` decides (the first Public product by
 * document id); one that holds none is absent.
 */
export async function boundEntryReferences(tx, { tenantId, documentIds }) {
  const out = new Map();
  if (documentIds.length === 0) return out;
  const view = await catalogView(tx, tenantId);
  const held = new Set();
  for (const p of await tx.products.publicProfiles()) {
    const reference = p.text === null ? null : catalogReference(p.text);
    if (reference === null) continue;
    const key = bindingKey(view, reference);
    if (held.has(key)) continue;
    held.add(key);
    if (!documentIds.includes(p.documentId)) continue;
    const entry = entryOf(view, reference);
    if (entry === null) {
      out.set(p.documentId, [reference]);
      continue;
    }
    const folder = view.hierarchy.entries?.[key];
    out.set(p.documentId, [
      `catalog/${key}`,
      ...(typeof folder === "string"
        ? [`catalog/${folder}/${entry.slug}`]
        : []),
    ]);
  }
  return out;
}

/**
 * DG-337: the facts rows of every product `readable` decides, read in a few
 * set statements (`documents.prefetchRecords`) into the transaction's shared
 * reads before the products are decided one by one; each load still reads,
 * charges and refuses as its own reads would. Nothing without the session's
 * read budget or shared read models.
 *
 * DG-337 M: every product sits in a folder of its own, and each load read
 * that folder's row and members in two statements of their own (two per
 * product on `GET /api/catalog/all`), and walked its ancestry. The tenant's
 * folder tree with its owners, grants and owners' people is entered first
 * (`folders.prefetchTree`, a few set statements, as the project services
 * do), so every load answers its folder reads from
 * memory, charged as before, and the policy decides each product from the
 * same facts. Nothing is entered past ROLE_MAP_FOLDERS folders (each folder
 * is then read on its own).
 */
async function prefetchFacts(tx, c, state, products) {
  const budget = state?.readBudget,
    ids = [...new Set(products.map((p) => p.documentId))].slice(0, 1000);
  if (!budget || !ids.length) return;
  const reads = tx.readModels?.withMetadataBudget?.({
    maxBytes: String(budget.metadataBytes),
    repeatable: true,
    shared: true,
  });
  if (typeof reads?.documents?.prefetchRecords !== "function") return;
  if (typeof reads.folders?.prefetchTree === "function")
    await reads.folders.prefetchTree({
      tenantId: c.settings.tenantId,
      maxFolders: ROLE_MAP_FOLDERS,
    });
  await reads.documents.prefetchRecords({
    tenantId: c.settings.tenantId,
    ids,
    budget: Object.fromEntries(
      READ_BUDGET_COUNTERS.map((k) => [k, String(budget[k])]),
    ),
  });
}

/**
 * The Public products `actor` may read that bind an entry, by the entry's
 * `vendor/slug`: `{ documentId, name }` (`GET /api/catalog/all` entries'
 * `product`, `catalog_get`'s "Product:" line, RS-22 §9). The first such
 * product by document id holds an entry two drafts name.
 */
export async function entryProducts(tx, c, actor, state, base = null) {
  const view = base
    ? catalogViewOfBase(base)
    : await catalogView(tx, c.settings.tenantId);
  const out = new Map(),
    bound = [];
  for (const p of await tx.products.publicProfiles()) {
    const said = productBinding(c.store, p.text);
    const entry =
      said.reference === null ? null : entryOf(view, said.reference);
    if (entry !== null) bound.push({ p, entry, name: said.name });
  }
  await prefetchFacts(
    tx,
    c,
    state,
    bound.map(({ p }) => p),
  );
  for (const { p, entry, name } of bound) {
    const key = `${entry.vendor}/${entry.slug}`;
    if (
      out.has(key) ||
      !(await readable(tx, c, actor, state, p.documentId, p.publicationId))
    )
      continue;
    out.set(key, { documentId: p.documentId, name: name ?? p.title });
  }
  return out;
}

/** At most this many product texts are remembered per store (`productBinding`). */
export const PRODUCT_BINDING_MEMO = 2000;
const bindingMemos = new WeakMap();

/**
 * DG-337 M: what a product file's text says for its binding, `{ reference, name }`: its
 * `catalog` reference (`catalogReference`) and its profile's `name` (undefined when it has
 * none), from one parse. Both are a function of the text alone, so the answer is remembered by
 * the text's SHA-256, per store (`store`, the services' own: never shared between stores),
 * the most recently used PRODUCT_BINDING_MEMO texts: a product's new revision or publication is
 * a new text and parses once, and no access decision is ever remembered. A name that is not a
 * plain value is not remembered (the caller gets its own parse).
 */
export function productBinding(store, text) {
  if (typeof text !== "string") return { reference: null, name: undefined };
  const memo =
    store && (typeof store === "object" || typeof store === "function")
      ? (bindingMemos.get(store) ??
        bindingMemos.set(store, new Map()).get(store))
      : null;
  const key = memo && createHash("sha256").update(text).digest("base64");
  const known = memo?.get(key);
  if (known) {
    memo.delete(key);
    memo.set(key, known);
    return known;
  }
  const profile = inspectProfileDescriptor("product", text).profile;
  const said = {
    reference: typeof profile?.catalog === "string" ? profile.catalog : null,
    name: profile?.name ?? undefined,
  };
  if (memo && (said.name === undefined || typeof said.name !== "object")) {
    memo.set(key, Object.freeze(said));
    if (memo.size > PRODUCT_BINDING_MEMO) memo.delete(memo.keys().next().value);
  }
  return said;
}
