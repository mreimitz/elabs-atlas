import { assetKind, PERSONAL_ROOT_MARK } from "./asset-kinds.mjs";
import { frontMatterOf } from "./document-inspection.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import { isProductIconCatalog } from "./product-text.mjs";

/**
 * The server's checks of a profile file (DG-260, RS-23 contract §2 and §3;
 * RS-22 §3 and §5 applied to `project`) that the pure inspector
 * (profile-descriptor.mjs) cannot make: the kinds, folders and readability of
 * the documents its `ws/` references name, and where a profile file may sit.
 * Pure: the callers read the database (source-selection.mjs for references,
 * profile-placement.mjs for placement) and pass the facts in. A stored diagnostic carries no path, so each message names it;
 * like DG-137's reference messages, none carries anything of the target (a
 * reader of the profile file may not read it).
 */

/** Labels of the stored kinds a reference rule may name. */
const KIND_LABEL = Object.freeze({
  image: "an Image asset",
  doc: "a Markdown document",
  product: "a product",
  diagram: "a diagram",
  story: "a story",
});

/**
 * The reference messages of a profile file of `kind` (its noun: "project",
 * "product").
 */
export function profileMessages(kind) {
  const noun = kind === "product" ? "product" : "project";
  return Object.freeze({
    missing: (path) => `\`${path}\` names a document you cannot read, or none.`,
    self: (path) => `\`${path}\`: a ${noun} file cannot reference itself.`,
    notBelow: (path) =>
      `\`${path}\` names a document that is not in this ${noun}'s folder or below it.`,
    wrongKind: (path, targets) =>
      `\`${path}\` names a document that is not ${targets
        .map((target) => KIND_LABEL[target] ?? target)
        .join(" or ")}.`,
    excluded: (path) =>
      `\`${path}\` names a catalog entry or a story template, which a ${noun} cannot relate to.`,
    frontMatter: (path, frontKind) =>
      `\`${path}\` names a document whose front matter is not \`kind: ${frontKind}\`.`,
    publishFirst: (path) =>
      `\`${path}\`: this ${noun} file is shared and the item it names is a private draft only you can read: publish the item (or move it to a shared folder) first.`,
    owner: () => "`owner.subject` names no active person of this organization.",
    // DG-256 (RS-22 contract §3): the product rules. Like the others, none
    // names anything of the target.
    inSubProduct: (path) =>
      `\`${path}\` names a document below a sub-product; a parent cannot use a child's asset.`,
    notDirectChild: (path) =>
      `\`${path}\` names a product that is not a direct sub-product.`,
    notSvg: (path) =>
      `\`${path}\` names an Image asset that is not an SVG image.`,
    notIllustration: (path) =>
      `\`${path}\` names a diagram that is not an illustration.`,
    notPublished: (path) =>
      `\`${path}\` names an item that is not published yet.`,
    person: (path) =>
      `\`${path}\` names no active person of this organization.`,
  });
}

/** The project messages (DG-260). */
export const PROFILE_MESSAGES = profileMessages("project");

/**
 * The folder rules of each profile kind (DG-260 projects, DG-256 products;
 * RS-23 §3 and RS-22 §5): `repo` the transaction's reads of its folders
 * (repositories/projects.mjs), `slot` its Public home, `nests` whether its
 * folders may hold folders of the same kind, `groups` whether a plain
 * folder may sit in its Public home, `code` the prefix of its StoreError
 * codes (`<code>-placement`, `-file-taken`, `-nested`, `-rename`,
 * `-file-move`, `-slug-taken`).
 */
export const PROFILE_RULES = Object.freeze({
  project: Object.freeze({
    repo: "projects",
    slot: "public-projects",
    nests: false,
    groups: false,
    code: "project",
  }),
  product: Object.freeze({
    repo: "products",
    slot: "public-products",
    nests: true,
    groups: true,
    code: "product",
  }),
});

/** The folder rules of profile kind `kind`, or null for any other kind. */
export const profileRule = (kind) =>
  Object.hasOwn(PROFILE_RULES, kind) ? PROFILE_RULES[kind] : null;

/**
 * The top-level `kind` of a YAML text (a diagram's kind, DG-256: a product's
 * `defaults.illustration` names a diagram of kind `illustration`), or null.
 * Read with the server's bounded YAML reader; anything it cannot read has
 * no kind. DG-443: a text past a YAML write bound (safe-yaml.mjs
 * `yamlWriteProblem`; one stored before DG-64) has none and is never parsed.
 */
export function yamlKindOf(text) {
  if (typeof text !== "string" || yamlWriteProblem(text) !== null) return null;
  let read;
  try {
    read = safeYaml(text);
  } catch {
    return null;
  }
  const value = read.ok ? read.value : null;
  return value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof value.kind === "string"
    ? value.kind
    : null;
}

/**
 * The front matter `kind` of a Markdown document's text, or null. The front
 * matter is read with the server's bounded YAML reader; anything it cannot
 * read has no kind. DG-443: a front matter past a YAML write bound
 * (safe-yaml.mjs `yamlWriteProblem`, as story front matter is held, DG-441)
 * has none and is never parsed.
 */
export function frontMatterKind(text) {
  if (typeof text !== "string") return null;
  const front = frontMatterOf(text);
  if (!front?.closed || typeof front.yaml !== "string") return null;
  if (yamlWriteProblem(front.yaml) !== null) return null;
  let read;
  try {
    read = safeYaml(front.yaml);
  } catch {
    return null;
  }
  const value = read.ok ? read.value : null;
  return value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof value.kind === "string"
    ? value.kind
    : null;
}

/**
 * The problem of one readable target of a reference under `rule` (from
 * profileReferenceRules), or null. `target` is `{ kind, below, text }`: its
 * stored kind, whether it sits in the profile's folder or below it, and its
 * pinned text (for the front matter rule).
 */
export function profileTargetProblem(
  rule,
  path,
  target,
  messages = PROFILE_MESSAGES,
) {
  if (rule.exclude.includes(target.kind)) return messages.excluded(path);
  if (rule.targets && !rule.targets.includes(target.kind))
    return messages.wrongKind(path, rule.targets);
  // DG-256 (RS-22 §3): `below` is true, "sub" (inside a sub-product's
  // folder) or false; a product's child sits in a direct child folder; an
  // icon is an SVG image and a diagram illustration is an illustration.
  if (rule.below && target.below === "sub") return messages.inSubProduct(path);
  if (rule.below && !target.below) return messages.notBelow(path);
  if (rule.children && target.directChild !== true)
    return messages.notDirectChild(path);
  if (target.svg === false) return messages.notSvg(path);
  if (target.illustration === false) return messages.notIllustration(path);
  if (
    rule.frontMatterKind &&
    frontMatterKind(target.text) !== rule.frontMatterKind
  )
    return messages.frontMatter(path, rule.frontMatterKind);
  return null;
}

/** The asset kinds whose documents are profile files (project, product). */
export const PROFILE_DOCUMENT_KINDS = Object.freeze(Object.keys(PROFILE_RULES));

/** Whether a stored document kind is a profile kind. */
export const isProfileKind = (kind) =>
  assetKind(kind)?.format === "profile-descriptor";

/**
 * Whether a profile file of `kind` may sit in a folder whose area slots are
 * `slots` (nearest first, null for a folder without a slot: `areaSlots`).
 * Only a plain folder may hold one (never a fixed folder or a Personal root
 * itself), and the nearest marked folder above it must be one of the kind's
 * homes: its proposal slots (Public/Projects, Public/Products) or a Personal
 * root (`PERSONAL_ROOT_MARK`: anywhere in a Personal area, DG-297; before it
 * only below Personal › Documents).
 */
export function profilePlacementAllowed(kind, slots) {
  const k = assetKind(kind);
  if (!k || !Array.isArray(slots) || !slots.length || slots[0] !== null)
    return false;
  const home = slots.find((slot) => slot !== null) ?? null;
  return [...k.proposalSlots, PERSONAL_ROOT_MARK].includes(home);
}

/**
 * Whether a plain folder (one that is not a profile folder) may sit in a
 * folder whose area slots are `slots`: never directly in a slot that only
 * holds profile folders (Public/Projects, contract §3: groups do not exist;
 * Public/Products holds groups, RS-22 §5).
 */
export function plainFolderAllowed(slots) {
  if (!Array.isArray(slots)) return true;
  return !Object.values(PROFILE_RULES).some(
    (rule) => !rule.groups && slots[0] === rule.slot,
  );
}

const WS_ID =
  /^ws\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** The document id of a well-formed `ws/<uuid>` reference, or null. */
export const wsDocumentId = (value) =>
  typeof value === "string" ? (WS_ID.exec(value)?.[1] ?? null) : null;

/**
 * The catalog entry reference a product's `defaults.icon` holds
 * (`catalog/<vendor>/<entry>`, DG-311), or null: a `ws/` icon, no icon or a
 * malformed value. A catalog icon is no document, so `wsDocumentId` of it is
 * null and every `ws/` reader (pins, placement, icon projection) skips it.
 */
export const catalogIconReference = (value) =>
  isProductIconCatalog(value) ? value : null;

/**
 * `Folder.profile` of a profile folder (RS-23 contract §3): `{ kind,
 * documentId, name, slug, iconDocumentId, iconCatalog, stage, type }` from
 * its profile file's text. A key the text does not carry well-formed is null
 * (an invalid draft still marks its folder); `iconDocumentId` is the `image`
 * reference's document, `iconCatalog` a product's catalog entry icon
 * (DG-311; always null for a project).
 */
export function folderProfile(kind, documentId, text) {
  const { profile } =
    typeof text === "string"
      ? inspectProfileDescriptor(kind, text)
      : { profile: null };
  const field = (key) =>
    typeof profile?.[key] === "string" ? profile[key] : null;
  return {
    kind,
    documentId,
    name: field("name"),
    slug: field("slug"),
    // DG-256: a product's icon is `defaults.icon`; it has no stage or type.
    iconDocumentId: wsDocumentId(
      kind === "product" ? profile?.defaults?.icon : profile?.image,
    ),
    iconCatalog:
      kind === "product" ? catalogIconReference(profile?.defaults?.icon) : null,
    stage: field("stage"),
    type: field("type"),
  };
}

/**
 * `Folder.product` of a product folder (RS-22 contract §5, DG-256):
 * `{ documentId, name, slug, iconDocumentId, iconCatalog, summary, catalog }`
 * from its product file's text; a key the text does not carry well-formed is
 * null. `iconDocumentId` is a `ws/` `defaults.icon`, `iconCatalog` a
 * `catalog/<vendor>/<entry>` one (DG-311: the icon follows that entry); at
 * most one is set. `catalog` (DG-259) is the entry the product names: the
 * icon views fall back to its icon when the product has no icon of its own.
 */
export function folderProduct(documentId, text) {
  const { profile } =
    typeof text === "string"
      ? inspectProfileDescriptor("product", text)
      : { profile: null };
  const field = (key) =>
    typeof profile?.[key] === "string" ? profile[key] : null;
  return {
    documentId,
    name: field("name"),
    slug: field("slug"),
    iconDocumentId: wsDocumentId(profile?.defaults?.icon),
    iconCatalog: catalogIconReference(profile?.defaults?.icon),
    summary: field("summary"),
    catalog: field("catalog"),
  };
}
