/**
 * DG-24 — the catalog on disk (plan §4.1, V9), server side. Two kinds of file under
 * `apps/diagram/catalog/`:
 *
 *   catalog/<vendor>.yaml        one per icon pack; slug → { name, description, docs, kind,
 *                                tags, aliases, curated, docs_unverified }. Filled by an LLM
 *                                session through the MCP tools (`curated: false`), checked by
 *                                the maintainer by hand in the file (`curated: true`, never
 *                                overwritten by MCP).
 *   catalog/parts/<vendor>.yaml  hand-written preset nodes; slug → { name, icon, kind,
 *                                subtitle, badges, description, docs, tags, usableIn, tile, curated }. Never
 *                                written by MCP; checked only with `curated: true` (N7).
 *   catalog/images/<slug>.svg|png  DG-97: uploaded images, the icon pack `custom` (`custom/<slug>`).
 *
 * DG-97: a shipped icon's vendor-file entry may name a replacement image in `icon:`
 * (`replacementOf`); the person's editor (`editEntry`) writes it, the fill loop keeps it.
 *
 * `readAll` merges both with the icon names into the `CatalogEntry` list the app
 * (`src/catalog/catalog-service.ts`) and the MCP tools read. Every call reads the files again
 * (they are small; the watcher tells tabs when one changes). The MCP fill loop (`update`)
 * writes short metadata; a separate revision-checked authoring route writes optional Markdown
 * documentation. Both preserve comments with the YAML Document API and use `atomicWrite`.
 * Shared folder creation also uses guarded atomic writes.
 */
import { existsSync, promises as fs } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import {
  applyDocumentation,
  applyEdit,
  applyFillPatches,
  applyFolder,
  applyRemove,
  assertNoLoop,
  assertVendorName,
  CatalogError,
  checkDocRef,
  checkPatchBatch,
  CUSTOM_VENDOR,
  DESIGN_VENDOR,
  docEntry,
  documentationOf,
  editIcon,
  IMAGE_TYPES,
  MAX_BATCH,
  mergeCatalog,
  parseHierarchyText,
  parseImageUpload,
  planDocumentationWrite,
  planEdit,
  planFolder,
  planRemove,
  revisionOf,
  missingEntries,
  splitPatches,
  titleCase,
} from "./catalog-core.mjs";
import { atomicWrite, WorkspaceError } from "./workspace-fs.mjs";
import { layeredCatalogTexts } from "./pack-catalog-files.mjs";

// The pure editors, validators and constants live in `catalog-core.mjs`; the names other modules
// import from here stay exported from here.
export {
  catalogBrief,
  catalogEntryDetail,
  CATALOG_KINDS,
  CUSTOM_VENDOR,
  DIAGRAM_KINDS,
  docsProblem,
  fieldProblems,
  IMAGE_TYPES,
  KINDS,
  LUCIDE_VENDOR,
  MAX_BATCH,
  MAX_DESCRIPTION,
  MAX_DOCUMENTATION_BYTES,
  MAX_IMAGE_BYTES,
  replacementLoops,
  replacementOf,
  search,
  svgProblem,
  usableInKind,
} from "./catalog-core.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CATALOG_ROOT = path.join(APP, "catalog");
export const PARTS_ROOT = path.join(CATALOG_ROOT, "parts");
const INDEX_FILE = path.join(APP, "public", "icons", "index.json");
/**
 * DG-97: uploaded images, user data next to the catalog files. Each `<slug>.svg` or `<slug>.png`
 * is the icon `custom/<slug>`, served at `/icons/custom/<file>` (hosted: `server/managed/app.mjs`).
 */
export const IMAGES_ROOT = path.join(CATALOG_ROOT, "images");
const IMAGE_FILE = /^([a-z0-9][a-z0-9-]*)\.(svg|png)$/;
const DOCS_TIMEOUT_MS = 5_000;
const DOCS_CONCURRENCY = 5;

const refuse = (message) => new WorkspaceError(400, message);

/** Runs a pure-core step; a `CatalogError` leaves as this layer's `WorkspaceError`. */
function core(step) {
  try {
    return step();
  } catch (error) {
    if (error instanceof CatalogError)
      throw new WorkspaceError(error.status, error.message);
    throw error;
  }
}

async function readText(abs) {
  try {
    return await fs.readFile(abs, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}
/**
 * DG-97: the uploaded images as index entries, `{ "custom/<slug>": { path, label, pack } }`, the
 * shape `scripts/build-icon-index.mjs` writes. An SVG wins over a PNG of the same slug.
 */
export async function customIcons() {
  const files = await fs
    .readdir(IMAGES_ROOT, { withFileTypes: true })
    .catch(() => []);
  const out = {};
  for (const file of files
    .filter((f) => f.isFile())
    .map((f) => f.name)
    .sort()) {
    const match = IMAGE_FILE.exec(file);
    if (!match) continue;
    out[`${CUSTOM_VENDOR}/${match[1]}`] = {
      path: `/icons/${CUSTOM_VENDOR}/${file}`,
      label: titleCase(match[1]),
      pack: CUSTOM_VENDOR,
    };
  }
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * `public/icons/index.json` (`{ "aws/lambda": { path, label, pack } }`) with the organization
 * pack's icon sets (DG-347) plus the uploaded images.
 */
async function readIndex() {
  return {
    ...(await shippedIconIndex()),
    ...(await customIcons()),
  };
}

/** DG-347: the base icon index with the active organization pack's sets layered in. */
async function shippedIconIndex() {
  if (!existsSync(path.join(APP, "pack")))
    return JSON.parse(await fs.readFile(INDEX_FILE, "utf8"));
  const [{ loadOrganizationPack }, { layeredIconIndex }] = await Promise.all([
    import("./organization-pack.mjs"),
    import("./organization-pack-plugin.mjs"),
  ]);
  return layeredIconIndex(loadOrganizationPack({ root: APP }));
}

/**
 * DG-97: the caller's icon names (the app's `ICON_NAMES`) with exactly the uploaded images on
 * disk now: an image deleted by hand is no longer known, even if the caller still lists it.
 */
async function knownIcons(iconNames) {
  const uploaded = `${CUSTOM_VENDOR}/`;
  return new Set([
    ...[...iconNames].filter((name) => !name.startsWith(uploaded)),
    ...Object.keys(await customIcons()),
  ]);
}

/** The icon packs (`aws`, `azure`, …): the vendors a catalog file may exist for. */
export async function packs() {
  return [
    ...new Set(Object.values(await readIndex()).map((e) => e.pack)),
  ].sort();
}

async function yamlFiles(dir) {
  const names = await fs.readdir(dir).catch(() => []);
  return (
    names
      // DG-168: design.yaml is the Design family of document artwork, not a vendor.
      .filter((n) => n.endsWith(".yaml") && !n.startsWith("."))
      .filter((n) => n !== `${DESIGN_VENDOR}.yaml`)
      .map((n) => n.slice(0, -".yaml".length))
      .sort()
  );
}

/**
 * `catalog/aws.yaml` → `aws`; `catalog/parts/<vendor>.yaml` → `<vendor>`; `catalog/images/<file>` →
 * `custom`; anything else → null.
 */
export function vendorOf(abs) {
  if (abs === path.join(CATALOG_ROOT, ".folders.yaml")) return "hierarchy";
  const rel = path.relative(CATALOG_ROOT, abs).split(path.sep);
  // DG-97: an uploaded image changes the `custom` pack.
  if (rel.length === 2 && rel[0] === "images" && IMAGE_FILE.test(rel[1]))
    return CUSTOM_VENDOR;
  const file =
    rel.length === 1
      ? rel[0]
      : rel.length === 2 && rel[0] === "parts"
        ? rel[1]
        : "";
  return file.endsWith(".yaml") && !file.startsWith(".")
    ? file.slice(0, -".yaml".length)
    : null;
}
const vendorFile = (vendor) => path.join(CATALOG_ROOT, `${vendor}.yaml`);
const partsFile = (vendor) => path.join(PARTS_ROOT, `${vendor}.yaml`);
const HIERARCHY_FILE = path.join(CATALOG_ROOT, ".folders.yaml");

/**
 * Every catalog entry: one per icon name (`iconNames`, the app's own `ICON_NAMES` — index
 * plus `lucide/*`), overlaid with `catalog/<vendor>.yaml`, plus every part. A file that does
 * not parse, an entry without a valid kind, or a bad part is skipped and reported in
 * `problems` — one broken file never hides the rest of the catalog. The merge itself is
 * `mergeCatalog` in the pure core.
 *
 * @param {ReadonlySet<string>} iconNames
 */
export async function readAll(iconNames) {
  const index = await readIndex();
  iconNames = await knownIcons(iconNames);
  // DG-347: the active organization pack's catalog layers over the files here (read-only; edits
  // still write the base files, as this retiring mode gains no feature).
  const layered = await layeredCatalogTexts({ root: APP });
  const vendors = new Map(Object.entries(layered.vendors));
  const parts = new Map(Object.entries(layered.parts));
  const hierarchyText = layered.hierarchy;
  const images = await customIcons();
  return core(() =>
    mergeCatalog({ index, iconNames, vendors, parts, hierarchyText, images }),
  );
}

/** Loopback, private, link-local, CGNAT or unspecified — never fetched from the dev server. */
function isPrivateAddress(ip) {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPrivateAddress(mapped[1]);
    return (
      v === "::" || v === "::1" || /^f[cd]/.test(v) || v.startsWith("fe80")
    );
  }
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/**
 * Does the page answer? HEAD, then GET when a server refuses HEAD (403/405). Redirects are
 * not followed (a 3xx means the address exists). A host that resolves to a private address is
 * never fetched (the model chooses the URL; `docsProblem` only sees the name). Any failure or
 * timeout → false.
 */
export async function docsReachable(docs) {
  const addresses = await lookup(new URL(docs).hostname, { all: true }).catch(
    () => [],
  );
  if (
    addresses.length === 0 ||
    addresses.some((a) => isPrivateAddress(a.address))
  )
    return false;
  for (const method of ["HEAD", "GET"]) {
    try {
      // Node's built-in fetch (no dependency); `globalThis.` because the lint config has no
      // web globals for server files.
      const res = await globalThis.fetch(docs, {
        method,
        redirect: "manual",
        signal: globalThis.AbortSignal.timeout(DOCS_TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (res.status < 400) return true;
      if (method === "HEAD" && (res.status === 403 || res.status === 405))
        continue;
      return false;
    } catch {
      return false;
    }
  }
  return false;
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

/**
 * Entries of `vendor` the fill loop still has to write: not curated, and no description or
 * docs. `total` counts all of them; `missing` is the next `limit` in slug order after
 * `after` (so a slug the model skips never blocks the loop).
 */
export async function missing(
  vendor,
  iconNames,
  { limit = MAX_BATCH, after } = {},
) {
  await assertVendor(vendor);
  const { entries } = await readAll(iconNames);
  return missingEntries(entries, vendor, { limit, after });
}

async function assertVendor(vendor, createVendor = false) {
  core(() => assertVendorName(vendor));
  if (
    !(await packs()).includes(vendor) &&
    (await readText(vendorFile(vendor))) === null &&
    !createVendor
  ) {
    throw refuse(
      `No catalog vendor "${vendor}". Set create_vendor: true to create it.`,
    );
  }
}

/** Writes to one vendor file run one after another (two fill sessions may meet). */
const queues = new Map();
function serialized(vendor, task) {
  const run = (queues.get(vendor) ?? Promise.resolve()).then(task, task);
  queues.set(
    vendor,
    run.catch(() => {}),
  );
  return run;
}

/**
 * Write short metadata for products of one vendor — the MCP fill loop (`catalog_update`). A curated entry is never touched (`skippedCurated`); everything written is
 * `curated: false`. A `null` or `""` value removes the key. Docs are checked before the write
 * (outside the file lock); an unreachable page is kept but marked `docs_unverified: true`.
 *
 * @returns {{ vendor, written: string[], skippedCurated: string[], docsUnverified: string[],
 *   rejected: { slug: string, reason: string }[] }}
 */
export async function update(
  vendor,
  patches,
  { createVendor = false, iconNames } = {},
) {
  await assertVendor(vendor, createVendor === true);
  core(() => checkPatchBatch(patches));
  const index = await readIndex();
  const known = await knownIcons(iconNames ?? Object.keys(index));
  const { accepted, rejected } = splitPatches(patches, known);
  const reachable = await mapLimit(accepted, DOCS_CONCURRENCY, (p) =>
    typeof p.docs === "string" && p.docs !== ""
      ? docsReachable(p.docs)
      : Promise.resolve(null),
  );
  return serialized(vendor, async () => {
    const current = await readText(vendorFile(vendor));
    const partsText = await readText(partsFile(vendor));
    const { text, result } = core(() =>
      applyFillPatches({
        vendor,
        text: current,
        partsText,
        accepted,
        rejected,
        reachable,
        isShipped: (name) => Boolean(index[name]),
        known,
      }),
    );
    if (text !== null) {
      await fs.mkdir(CATALOG_ROOT, { recursive: true });
      await atomicWrite(vendorFile(vendor), text);
    }
    return result;
  });
}

/**
 * Owner round 3 — one entry, edited by a person in the app (PUT /api/catalog/entry). Unlike the
 * agent fill (`update`), a checked entry may be edited and `curated` is set as given. The file
 * is rewritten through the Document API so comments and order survive.
 *
 * DG-97: `fields.icon` sets the entry's image. On a shipped icon's entry it names the
 * replacement (an image, not a glyph; empty or the entry's own name restores the original), on a
 * product without its own icon it names the image (empty: the kind glyph), and a part always
 * keeps one. A shipped icon with no entry in its vendor file yet gets one.
 *
 * @param {ReadonlySet<string>} [iconNames] the app's `ICON_NAMES`; uploads are added here.
 */
export async function editEntry(input, iconNames) {
  await assertVendor(input?.vendor);
  const plan = core(() => planEdit(input));
  const { vendor, slug, part } = plan;
  const index = await readIndex();
  const known = await knownIcons(iconNames ?? Object.keys(index));
  const shipped = !part && Boolean(index[`${vendor}/${slug}`]);
  const own = `${vendor}/${slug}`;
  const icon = core(() => editIcon(plan, { shipped, known }));
  if (shipped && typeof icon === "string") {
    const { entries } = await readAll(known);
    core(() => assertNoLoop(entries, own, icon));
  }
  const file = part ? partsFile(vendor) : vendorFile(vendor);
  return serialized(vendor, async () => {
    const current = await readText(file);
    const { text, label } = core(() =>
      applyEdit(current, plan, { icon, shipped }),
    );
    await fs.mkdir(path.dirname(file), { recursive: true });
    await atomicWrite(file, text);
    return { vendor, slug, file: label };
  });
}

/** DG-97: the image an upload stores as `catalog/images/<name>.<ext>`; never overwrites one. */
export async function addImage(input) {
  const image = core(() => parseImageUpload(input));
  return serialized(`\0${CUSTOM_VENDOR}`, async () => {
    if ((await customIcons())[image.name])
      throw new WorkspaceError(
        409,
        `An image named "${image.name}" already exists.`,
      );
    await fs.mkdir(IMAGES_ROOT, { recursive: true });
    const file = `${image.slug}.${image.ext}`;
    // `wx`: create only, so a file that appeared by hand is never replaced.
    await fs.writeFile(path.join(IMAGES_ROOT, file), image.bytes, {
      flag: "wx",
    });
    return {
      name: image.name,
      path: `/icons/${CUSTOM_VENDOR}/${file}`,
      label: titleCase(image.slug),
    };
  });
}

/** DG-97 — GET /icons/custom/<file>: an uploaded image's bytes and type, or a 404. */
export async function readImage(file) {
  const match = IMAGE_FILE.exec(String(file));
  const abs = match ? path.join(IMAGES_ROOT, match[0]) : null;
  const stat = abs ? await fs.lstat(abs).catch(() => null) : null;
  if (!stat?.isFile()) throw new WorkspaceError(404, "No such image.");
  return { bytes: await fs.readFile(abs), type: IMAGE_TYPES[match[2]] };
}

/** Owner round 3 — DELETE /api/catalog/entry: the entry leaves its vendor file. */
export async function removeEntry(input) {
  await assertVendor(input?.vendor);
  const plan = core(() => planRemove(input));
  const { vendor, slug, part } = plan;
  const file = part ? partsFile(vendor) : vendorFile(vendor);
  return serialized(vendor, async () => {
    const current = await readText(file);
    const { text, label } = core(() => applyRemove(current, plan));
    await atomicWrite(file, text);
    return { vendor, slug, file: label };
  });
}

async function readHierarchy() {
  const text = await readText(HIERARCHY_FILE);
  return { ...core(() => parseHierarchyText(text)), text };
}

/** Serialized, revision-checked writes to a fixed file; names never become filesystem paths. */
export async function createFolder(input) {
  const plan = core(() => planFolder(input));
  const { parent, revision } = plan;
  return serialized(".folders", async () => {
    const { text: hierarchyText } = await readHierarchy();
    const vendor = parent.split("/")[0];
    const vendorExists =
      vendor !== "lucide" &&
      ((await packs()).includes(vendor) ||
        (await yamlFiles(PARTS_ROOT)).includes(vendor) ||
        (await yamlFiles(CATALOG_ROOT)).includes(vendor));
    const entryNames =
      vendorExists && parent === vendor
        ? new Set(
            (
              await readAll(new Set(Object.keys(await readIndex())))
            ).entries.map((e) => e.name),
          )
        : null;
    const next = core(() =>
      applyFolder(plan, { hierarchyText, vendorExists, entryNames }),
    );
    // Catch edits from outside this process before replacing the file.
    if (revisionOf(await readText(HIERARCHY_FILE)) !== revision)
      throw new WorkspaceError(
        409,
        "The catalog changed. Refresh and try again.",
      );
    await atomicWrite(HIERARCHY_FILE, next.text);
    return { path: next.path, label: next.label };
  });
}

/** Reject symlink escapes before the documentation route reads or replaces a catalog file. */
async function documentationFile(abs) {
  const root = await fs.realpath(CATALOG_ROOT);
  const parent = await fs.realpath(path.dirname(abs));
  const relative = path.relative(root, parent);
  if (relative.startsWith("..") || path.isAbsolute(relative))
    throw refuse("Catalog documentation must stay inside the catalog.");
  const stat = await fs.lstat(abs).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (stat && (!stat.isFile() || stat.isSymbolicLink()))
    throw refuse("Catalog documentation requires an ordinary catalog file.");
  return abs;
}

async function documentationSource(ref, iconNames) {
  core(() => checkDocRef(ref));
  await documentationFile(HIERARCHY_FILE);
  const all = await readAll(iconNames);
  const entry = core(() => docEntry(all.entries, ref));
  const abs = await documentationFile(
    entry.part ? partsFile(entry.vendor) : vendorFile(entry.vendor),
  );
  const text = await readText(abs);
  return {
    ref,
    entry,
    abs,
    text,
    ...core(() => documentationOf(text, entry)),
    hierarchyRevision: all.revision,
  };
}

/** GET /api/catalog/documentation: revision is the whole owning vendor/parts file. */
export async function readDocumentation(ref, iconNames) {
  const source = await documentationSource(ref, iconNames);
  return {
    ref: source.ref,
    documentation: source.documentation,
    revision: source.revision,
  };
}

/** Narrow local authoring write; never changes summaries, URLs, curation or sibling metadata. */
export async function writeDocumentation(input, iconNames) {
  const { ref, documentation, revision, vendor } = core(() =>
    planDocumentationWrite(input),
  );
  return serialized(vendor, async () => {
    const source = await documentationSource(ref, iconNames);
    if (source.revision !== revision)
      throw new WorkspaceError(
        409,
        "The catalog item changed. Reload before saving documentation.",
      );
    const done = core(() =>
      applyDocumentation(source, source.entry, documentation),
    );
    if (done.unchanged) return { ref, documentation: done.content, revision };
    // Catch external file/hierarchy edits that happened during preparation.
    if (
      revisionOf(await readText(source.abs)) !== revision ||
      (await readHierarchy()).revision !== source.hierarchyRevision
    )
      throw new WorkspaceError(
        409,
        "The catalog changed. Reload before saving documentation.",
      );
    await documentationFile(source.abs);
    await atomicWrite(source.abs, done.text);
    return { ref, documentation: done.content, revision: done.revision };
  });
}
