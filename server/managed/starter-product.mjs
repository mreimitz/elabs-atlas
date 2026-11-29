import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import {
  createProductFromCatalog,
  finishProductFromCatalog,
} from "./product-from-catalog.mjs";

/**
 * DG-259: the organization pack's starter products, the starter content group `products`.
 * `scripts/build-managed.mjs` stages them as `starter-content/products/`: a
 * folder holding `group.yaml` (`name`) is a group, one holding
 * `product.yaml` (`name`, `slug`, `summary`, `catalog`, `help`, the catalog
 * entry's fields), `icon.svg` (the entry's icon) and, for an entry a tenant's
 * catalog may lack, `entry.yaml` (its release text) a product; a product's
 * sub-products are folders inside it.
 *
 * `seedStarterProduct` creates one in Public › Products through the real
 * services, acting as the seeding administrator: the groups above it are
 * found by name or created, its parent product is found by its Public slug
 * (else, DG-459, by the Public product that binds the parent's catalog
 * entry: people renamed it), then the product is created from its catalog
 * entry (product-from-catalog.mjs, the create action's own path), its icon
 * Image asset and the product file are published through the person's own
 * approval. Idempotent by Public slug: a published product with the slug is
 * never changed; an unpublished one (an earlier run died in between) is
 * finished. DG-459: a starter whose entry another Public product already
 * binds (people renamed the starter's product, so its slug changed) is that
 * product: recorded `existing`, nothing written.
 */

/** The item key (`starter_deliveries.item_key`, migration 052) of a starter product. */
export const productItemKey = (path) => `products/${path}/product.yaml`;

const SEGMENT = /^[a-z0-9][a-z0-9-]*$/;
const textOrNull = (path) => readFile(path, "utf8").catch(() => null);
const mapOrEmpty = (yaml) => {
  try {
    const raw = parse(yaml);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    // Invalid YAML: the create refuses it and the item is logged invalid.
    return {};
  }
};

/**
 * The starter products under `root/products/`, parents first, each a starter
 * item of the group `products`: `{ path, group, kind: "product", yaml,
 * title, schemaVersion, wsRefs: [], product }`, where `product` is `{ raw,
 * trail, icon, entry }`: `trail` the folders above it below Public › Products
 * (`{ group: true, name }` or `{ slug }` of a parent product), `icon` the
 * staged icon `{ path, declaredType }` or null, `entry` the staged release
 * text of its catalog entry `{ vendor, key, text }` or null. A parent
 * product's step is `{ slug, catalog }`, `catalog` its `catalog` reference
 * (or null), by which a renamed parent is found (DG-459).
 */
export async function readStarterProducts(root) {
  const out = [];
  const walk = async (dir, rel, trail) => {
    const entries = (
      await readdir(dir, { withFileTypes: true }).catch(() => [])
    )
      .filter((e) => e.isDirectory() && SEGMENT.test(e.name))
      .map((e) => e.name)
      .sort();
    for (const name of entries) {
      const folder = join(dir, name),
        path = rel ? `${rel}/${name}` : name;
      const yaml = await textOrNull(join(folder, "product.yaml"));
      if (yaml !== null) {
        const raw = mapOrEmpty(yaml);
        const icon = (await textOrNull(join(folder, "icon.svg"))) !== null;
        const entryText = await textOrNull(join(folder, "entry.yaml"));
        const ref =
          /^catalog\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/.exec(
            typeof raw.catalog === "string" ? raw.catalog : "",
          );
        out.push({
          path: productItemKey(path),
          group: "products",
          kind: "product",
          yaml,
          title: (typeof raw.name === "string" && raw.name.trim()) || name,
          schemaVersion: "1",
          wsRefs: [],
          product: {
            raw,
            trail,
            icon: icon
              ? {
                  path: join(folder, "icon.svg"),
                  declaredType: "image/svg+xml",
                }
              : null,
            entry:
              entryText !== null && ref
                ? { vendor: ref[1], key: ref[2], text: entryText }
                : null,
          },
        });
        await walk(folder, path, [
          ...trail,
          {
            slug: typeof raw.slug === "string" ? raw.slug : name,
            catalog: typeof raw.catalog === "string" ? raw.catalog : null,
          },
        ]);
        continue;
      }
      const group = await textOrNull(join(folder, "group.yaml"));
      if (group === null) continue;
      const groupName = mapOrEmpty(group).name;
      if (typeof groupName !== "string" || !groupName.trim()) continue;
      await walk(folder, path, [...trail, { group: true, name: groupName }]);
    }
  };
  await walk(join(root, "products"), "", []);
  return out;
}

/** Every node of a product tree, depth first. */
function* nodes(tree) {
  for (const node of tree) {
    yield node;
    yield* nodes(node.children ?? []);
  }
}

/**
 * Seeds `file` (a `readStarterProducts` item) below the Public products
 * folder `productsFolderId` as `actor`. `services`: `{ tenantId, projects,
 * folders, reads, images }` (project, folder, read and image asset
 * services), `approve(doc)` publishes a document's head through the
 * person's approval, `found(documentId)` (optional) names an unfinished
 * product an earlier attempt created, `onCreated(documentId)` (optional) is
 * told the new product before anything else is written into it, `pause()`
 * (optional) is asked before the first write, `addEntry(entry)` (optional;
 * the review services' `addCatalogEntry`) adds a staged catalog entry the
 * tenant's published catalog lacks before the product binds it. Returns
 * `{ result, documentId }`: `existing` (a published product with the slug,
 * or, DG-459, another Public product that already binds the file's catalog
 * entry, `product-catalog-bound`: `documentId` that product when the tree
 * shows it under the same reference, else null; nothing changed),
 * `published`, `skipped-dependency` (its parent product
 * is not there yet, or a concurrent catalog change stopped its entry: the
 * next delivery retries), `invalid` (the file or one of its parts was
 * refused), or `paused`.
 */
export async function seedStarterProduct({
  actor,
  file,
  productsFolderId,
  services,
  approve,
  found = null,
  onCreated = null,
  pause = null,
  addEntry = null,
}) {
  const { tenantId, projects, folders, reads, images } = services;
  const requestId = () => `starter-product-${randomUUID()}`;
  const { raw, trail } = file.product;
  if (typeof raw.slug !== "string" || typeof raw.name !== "string")
    return { result: "invalid" };
  const tree = async () =>
    (
      await projects.listProducts({
        actor,
        rootFolderId: productsFolderId,
      })
    ).tree;
  const head = (documentId) => reads.authoringDocument({ actor, documentId });
  const bySlug = async (slug) => {
    for (const node of nodes(await tree()))
      if (!node.group && node.slug === slug) return node;
    return null;
  };
  // DG-459: the Public product whose file names `reference` as its entry. One
  // Public product binds an entry (RS-22 §3), so it is the one that stands for
  // a starter people renamed.
  const byCatalog = async (reference) => {
    if (typeof reference !== "string") return null;
    for (const node of nodes(await tree()))
      if (!node.group && node.catalog === reference) return node;
    return null;
  };
  let node = await bySlug(raw.slug);
  if (node && (await head(node.documentId)).publicationId)
    return { result: "existing", documentId: node.documentId };
  if (!node && found) {
    const resumed = await projects
      .getProduct({ actor, documentId: found })
      .catch((error) => {
        if (error?.code === "not-found") return null;
        throw error;
      });
    if (resumed && !resumed.value.document.deletedAt)
      node = {
        documentId: found,
        folderId: resumed.value.document.folderId,
        catalog: resumed.value.product.catalog?.reference ?? null,
        iconDocumentId: resumed.value.product.defaults.icon?.documentId ?? null,
      };
  }
  if (pause && (await pause())) return { result: "paused" };
  if (file.product.entry && addEntry)
    try {
      await addEntry(file.product.entry);
    } catch (error) {
      if (["conflict", "precondition-failed"].includes(error?.code))
        return { result: "skipped-dependency" };
      throw error;
    }
  const entry = {
    catalog: raw.catalog,
    help: typeof raw.help === "string" ? raw.help : null,
    icon: file.product.icon
      ? {
          declaredType: file.product.icon.declaredType,
          bytes: new Uint8Array(await readFile(file.product.icon.path)),
        }
      : null,
  };
  // The icon is published before the product file names it (contract §3: a
  // Public product naming a draft is refused at approval).
  const publishIcon = async (iconDocumentId) => {
    const icon = await head(iconDocumentId);
    if (!icon.publicationId) await approve(icon);
  };
  const refused = (error) =>
    ["invalid-content", "invalid-input", "product-slug-taken"].includes(
      error?.code,
    );
  try {
    let made;
    if (!node) {
      // The folder it goes into: each group found by name or created, each
      // parent product found by its slug.
      let parentFolderId = productsFolderId;
      for (const step of trail) {
        const level = await projects.listProducts({
          actor,
          rootFolderId: parentFolderId,
          depth: 1,
        });
        if (step.group) {
          const group = level.tree.find((n) => n.group && n.name === step.name);
          // Each owner also holds the folder-owner grant (folder-services.mjs).
          const owner = { type: "user", tenantId, objectId: actor.objectId };
          parentFolderId =
            group?.folderId ??
            (
              await folders.create({
                actor,
                input: {
                  parentId: parentFolderId,
                  name: step.name,
                  accessMode: "inherited",
                  owners: [owner],
                  grants: [{ principal: { ...owner }, role: "folder-owner" }],
                },
                requestId: requestId(),
              })
            ).value.id;
        } else {
          // DG-459: a parent people renamed is found by the entry it binds.
          const parent =
            (await bySlug(step.slug)) ?? (await byCatalog(step.catalog));
          if (!parent) return { result: "skipped-dependency" };
          parentFolderId = parent.folderId;
        }
      }
      made = await createProductFromCatalog({
        actor,
        input: {
          parentFolderId,
          name: raw.name,
          slug: raw.slug,
          ...(typeof raw.summary === "string" ? { summary: raw.summary } : {}),
        },
        entry,
        services: { projects, images },
        onCreated: async ({ documentId }) => onCreated?.(documentId),
        onIcon: publishIcon,
        requestId: requestId(),
      });
    } else if (!node.catalog)
      made = await finishProductFromCatalog({
        actor,
        product: { documentId: node.documentId, folderId: node.folderId },
        name: raw.name,
        entry,
        services: { projects, images },
        onIcon: publishIcon,
        requestId: requestId(),
      });
    else made = node;
    await approve(await head(made.documentId));
    return { result: "published", documentId: made.documentId };
  } catch (error) {
    // DG-459: another Public product already binds the entry (people renamed
    // the starter's product, so the slug above found nothing). That product
    // is this starter: recorded delivered, never retried, nothing changed.
    if (error?.code === "product-catalog-bound") {
      const holder = await byCatalog(raw.catalog);
      return { result: "existing", documentId: holder?.documentId ?? null };
    }
    if (refused(error))
      return {
        result: "invalid",
        documentId: error.created?.documentId ?? node?.documentId,
      };
    throw error;
  }
}
