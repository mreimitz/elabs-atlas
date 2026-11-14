import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { closedInput } from "./facts.mjs";
import { validateRequest } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import { newProductText, productFromCatalogText } from "./product-text.mjs";

/**
 * DG-259: a product created from a catalog entry, shared by the create
 * action and the starter seed. Everything that can be checked before a write
 * is checked first: the finished product file (name, slug, summary, the
 * entry's `catalog` reference, an icon reference and the entry's help link)
 * must pass the product grammar (profile-descriptor.mjs), else
 * `invalid-content` and nothing is written. Then three writes, each its own
 * transaction:
 *
 * 1. `projects.createProduct`: the product folder and file (name, slug,
 *    summary), the ordinary create with its placement and slug rules.
 * 2. The icon: an Image asset in the product folder from the entry's icon
 *    bytes (`images.createFromBytes`, the upload's own check). An icon the
 *    check refuses is no failure: the product gets no icon of its own and
 *    shows the entry's built-in icon instead (owner decision 2026-10-31,
 *    `icon: "catalog"`).
 * 3. `projects.completeProductFromCatalog`: one revision naming the entry,
 *    the icon and the help link.
 *
 * Step 1 refused means nothing exists. A step 2 or 3 failure is thrown with
 * `error.created` `{ documentId, folderId }`: the product exists, valid and
 * editable, without the catalog keys; the file never names an icon before
 * step 3, so no failure leaves a half-written reference. A retry for the
 * same entry creates no second product silently: in Public the slug is
 * taken (`product-slug-taken`), and before step 1
 * `projects.checkCatalogBinding` refuses an entry another Public product
 * binds (`product-catalog-bound`, the rule step 3's save applies, DG-258).
 *
 * `entry`: `{ catalog, help, icon }`, `icon` `{ bytes, declaredType }` or
 * null. `onCreated({ documentId, folderId })` (optional) is told the product
 * after step 1, before anything else is written into it; `onIcon(id)`
 * (optional) is told the new icon after step 2, before step 3 names it (the
 * starter seed publishes it there: a Public product may name only published
 * parts). Answers `{ documentId, folderId, iconDocumentId, icon }`, `icon`
 * `"own"` (an Image asset was made) or `"catalog"` (the entry's icon shows).
 */
export async function createProductFromCatalog({
  actor,
  input,
  entry,
  services: { projects, images },
  onCreated = null,
  onIcon = null,
  requestId,
}) {
  const { catalog, help = null } = entry;
  const finished = productFromCatalogText(
    newProductText({
      name: input.name,
      slug: input.slug,
      summary: input.summary,
    }),
    // Any id stands in for the icon: the grammar checks its shape only.
    { catalog, icon: "00000000-0000-4000-8000-000000000000", help },
  );
  const inspected =
    finished === null ? null : inspectProfileDescriptor("product", finished);
  if (!inspected?.valid) {
    const error = new StoreError("invalid-content");
    error.diagnostics = inspected?.diagnostics ?? [];
    throw error;
  }
  await projects.checkCatalogBinding({ actor, yaml: finished });
  const created = await projects.createProduct({ actor, input, requestId });
  const product = {
    documentId: created.value.document.id,
    folderId: created.value.folder.id,
  };
  await onCreated?.(product);
  return finishProductFromCatalog({
    actor,
    product,
    name: input.name,
    entry,
    services: { projects, images },
    onIcon,
    requestId,
  });
}

/**
 * Steps 2 and 3 for the product `product` (`{ documentId, folderId }`) made
 * in step 1, named `name`: also how the starter seed finishes a product an
 * interrupted run created. See `createProductFromCatalog`.
 */
export async function finishProductFromCatalog({
  actor,
  product: { documentId, folderId },
  name,
  entry: { catalog, help = null, icon = null },
  services: { projects, images },
  onIcon = null,
  requestId,
}) {
  try {
    const iconDocumentId = icon
      ? await catalogIcon(images, {
          actor,
          folderId,
          title: `${name} icon`,
          icon,
          requestId,
        })
      : null;
    if (iconDocumentId) await onIcon?.(iconDocumentId);
    await projects.completeProductFromCatalog({
      actor,
      documentId,
      input: { catalog, iconDocumentId, help },
      requestId,
    });
    return {
      documentId,
      folderId,
      iconDocumentId,
      icon: iconDocumentId ? "own" : "catalog",
    };
  } catch (error) {
    const failed = Object.isExtensible(error)
      ? error
      : new StoreError(error?.code ?? "store-unavailable", { cause: error });
    failed.created = { documentId, folderId };
    throw failed;
  }
}

/** `catalog/<vendor>/<key>`, a vendor entry's reference. */
const CATALOG_REFERENCE =
  /^catalog\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/;
/** A shipped icon's path in the icon index: `/icons/<pack>/<name>.svg`. */
const RELEASE_ICON =
  /^\/icons\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9._-]*\.svg)$/;
const CUSTOM_ICON = /^custom\/([a-z0-9][a-z0-9-]*)$/;
/** The largest icon file read from the release; the upload check sets the real limit. */
const RELEASE_ICON_BYTES = 1024 * 1024;

/**
 * Reads a shipped icon's bytes below `root` (the built frontend's `icons/`), or null when
 * there is no root, the path is not a shipped icon's, or the file is missing, a link or too
 * big. DG-347: `root` may also be a list of folders, read in order (the development server
 * passes the base `public/icons/` and the organization pack's `icons/`, which the build merges
 * into one folder).
 */
export function releaseIconReader(root) {
  const roots = (Array.isArray(root) ? root : [root]).filter(Boolean);
  return async (path) => {
    const match = roots.length ? RELEASE_ICON.exec(String(path)) : null;
    if (!match) return null;
    for (const folder of roots) {
      const file = join(folder, match[1], match[2]);
      try {
        const stat = await lstat(file);
        if (!stat.isFile() || stat.size > RELEASE_ICON_BYTES) return null;
        return new Uint8Array(await readFile(file));
      } catch (error) {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") continue;
        throw error;
      }
    }
    return null;
  };
}

/**
 * The bytes of shipped icon `icon` (an icon name such as `aws/lambda`), or null when the
 * release has no such icon: its path from the content engine's icon index, read through
 * `releaseIcon` (`releaseIconReader`). The create action reads an entry's icon with it; the
 * catalog projection of a product's icon (product-catalog.mjs) compares with it.
 */
export function shippedIconReader({ loadEngine, releaseIcon }) {
  return async (icon) => {
    const path = (await loadEngine()).ICON_INDEX?.[icon]?.path;
    return path ? releaseIcon(path) : null;
  };
}

/**
 * DG-259: the create action's service, `POST /api/v1/products/from-catalog`
 * (`CreateProductFromCatalog`): the caller names the parent folder and a vendor entry of
 * the Public catalog they can read; the product's name, slug, summary and help link come
 * from the entry (its `name`, key, `description` and `docs`), its icon bytes from the
 * entry's icon (a shipped icon through `releaseIcon`, an uploaded one from the tenant's
 * catalog images; none for a kind glyph). Then `createProductFromCatalog`. Answers
 * `ProductFromCatalogCreated`; a step 2 or 3 failure is thrown with `error.created`, as
 * there.
 */
export function createProductFromCatalogService({
  store,
  tenantId,
  loadEngine,
  catalog,
  projects,
  images,
  releaseIcon = async () => null,
}) {
  const shippedIcon = shippedIconReader({ loadEngine, releaseIcon });
  async function entryOf(actor, vendor, key) {
    try {
      return await catalog.readEntry({
        actor,
        name: `${vendor}/${key}`,
        scope: "public",
      });
    } catch (error) {
      if (error?.name === "CatalogError" && error.status === 404)
        throw new StoreError("not-found");
      throw error;
    }
  }

  async function iconOf(icon) {
    const custom = CUSTOM_ICON.exec(String(icon ?? ""));
    if (custom) {
      const image = await store.read((tx) =>
        tx.hostedCatalog.image({ tenantId, name: custom[1] }),
      );
      return image
        ? { bytes: new Uint8Array(image.bytes), declaredType: image.mediaType }
        : null;
    }
    const bytes = await shippedIcon(icon);
    return bytes ? { bytes, declaredType: "image/svg+xml" } : null;
  }

  async function createFromCatalog({ actor, input: request, requestId }) {
    const input = validateRequest("CreateProductFromCatalog", request);
    const [, vendor, key] = CATALOG_REFERENCE.exec(input.catalog) ?? [];
    if (!vendor) throw new StoreError("invalid-input");
    const entry = await entryOf(actor, vendor, key);
    if (entry.part || entry.vendor !== vendor || entry.slug !== key)
      throw new StoreError("not-found");
    return createProductFromCatalog({
      actor,
      input: {
        parentFolderId: input.parentFolderId,
        name: entry.label,
        slug: key,
        ...(entry.description ? { summary: entry.description } : {}),
      },
      entry: {
        catalog: input.catalog,
        help: entry.docs ?? null,
        icon: await iconOf(entry.icon),
      },
      services: { projects, images },
      requestId,
    });
  }

  return Object.freeze({
    createProductFromCatalog(args) {
      closedInput(args, ["actor", "input", "requestId"]);
      return createFromCatalog(args);
    },
  });
}

/**
 * Step 2: the Image asset id of the entry's icon, or null when the upload
 * check refuses the bytes (the entry's built-in icon shows instead). Every
 * other failure is thrown.
 */
async function catalogIcon(
  images,
  { actor, folderId, title, icon, requestId },
) {
  try {
    const made = await images.createFromBytes({
      actor,
      folderId,
      title,
      alt: title,
      declaredType: icon.declaredType,
      bytes: icon.bytes,
      requestId,
    });
    return made.value.id;
  } catch (error) {
    if (error?.code === "invalid-upload") return null;
    throw error;
  }
}
