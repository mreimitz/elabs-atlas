/**
 * Where a profile file (a project, DG-260) may be placed, and the slug rule
 * of the Public ones (RS-23 contract §2 and §3, RS-22 §3 and §5 applied to
 * `project`). These helpers run inside the caller's transaction after its
 * own authorization and throw the StoreError codes `writeError` maps
 * (routes/domain.mjs).
 */
import { StoreError } from "./store-errors.mjs";
import { areaSlotsOf } from "./catalog-documents.mjs";
import {
  isProfileKind,
  plainFolderAllowed,
  PROFILE_RULES,
  profilePlacementAllowed,
  profileRule,
  wsDocumentId,
} from "./profile-checks.mjs";
import { inspectProfileDescriptor } from "./profile-descriptor.mjs";
import { readable } from "./product-catalog.mjs";

const RULES = Object.entries(PROFILE_RULES);

/**
 * The profile file of any kind directly in `folderId`: `{ kind, id, title }`,
 * or null (a folder holds at most one profile file of any kind).
 */
export async function profileFileIn(tx, folderId) {
  for (const [kind, rule] of RULES) {
    const file = await tx[rule.repo]?.inFolder(folderId);
    if (file) return { kind, ...file };
  }
  return null;
}

/**
 * Refuses placing documents of `kinds` into `folderId` when one is a profile
 * file (a project, DG-260; a product, DG-256; RS-22 §3 and §5) and the place
 * breaks a profile rule: `<code>-placement` (400) outside a plain folder
 * below the kind's Public home or anywhere below a Personal root (DG-297),
 * `<code>-file-taken`
 * (409) when the folder already holds a live profile file of any kind (the
 * code of the file it holds), or two are placed at once, and, for a kind
 * whose folders do not nest (a project), `<code>-nested` (409) when a folder
 * of that kind sits above the folder or below it. Nothing is read for other
 * kinds. For create, copy, restore and approval; a move of a whole folder is
 * `folderProfilesMovable`.
 */
export async function profilesPlaceable(tx, c, state, folderId, kinds) {
  const profiles = kinds.filter((kind) => isProfileKind(kind));
  if (!profiles.length) return;
  const slots = await areaSlotsOf(tx, c, state, folderId);
  for (const kind of profiles)
    if (!profilePlacementAllowed(kind, slots))
      throw new StoreError(`${profileRule(kind).code}-placement`);
  if (profiles.length > 1)
    throw new StoreError(`${profileRule(profiles[0]).code}-file-taken`);
  const held = await profileFileIn(tx, folderId);
  if (held) throw new StoreError(`${profileRule(held.kind).code}-file-taken`);
  const rule = profileRule(profiles[0]);
  if (!rule.nests && (await tx[rule.repo].nested(folderId)))
    throw new StoreError(`${rule.code}-nested`);
}

/**
 * Refuses moving folder `folderId` into `destinationFolderId` when the move
 * breaks a profile rule (DG-260 projects, DG-256 products; RS-22 §5): a
 * folder that holds no profile file never sits directly in a Public home
 * without groups (Public/Projects: `project-placement`, 400), the profile
 * folders of each kind in the moved tree must land below one of the kind's
 * homes (`<code>-placement`), and a kind whose folders do not nest never
 * lands inside another folder of that kind (`<code>-nested`, 409). The moved
 * folder carries no area slot of its own (fixed folders do not move).
 */
export async function folderProfilesMovable(
  tx,
  c,
  state,
  folderId,
  destinationFolderId,
) {
  const slots = await areaSlotsOf(tx, c, state, destinationFolderId);
  const held = await profileFileIn(tx, folderId);
  if (!held && !plainFolderAllowed(slots)) {
    const home = RULES.find(([, rule]) => rule.slot === slots[0]);
    throw new StoreError(`${home?.[1].code ?? "project"}-placement`);
  }
  for (const [kind, rule] of RULES) {
    if (!tx[rule.repo]) continue;
    const any =
      held?.kind === kind ? true : await tx[rule.repo].anyBelow(folderId);
    if (!any) continue;
    if (!profilePlacementAllowed(kind, [null, ...slots]))
      throw new StoreError(`${rule.code}-placement`);
    if (!rule.nests && (await tx[rule.repo].atOrAbove(destinationFolderId)))
      throw new StoreError(`${rule.code}-nested`);
  }
}

/**
 * Refuses a Public profile file whose `slug` another live file of its kind
 * below the kind's Public home already has (`<code>-slug-taken`, 409; RS-22
 * §3 "Slug"): at approval into Public, at creation directly in Public and at
 * a folder publication's copy into Public. `text` is the file's text;
 * `except` the document whose own slug does not count (null for a new one).
 * A file without a well-formed slug has nothing to collide.
 */
export async function freeProjectSlug(tx, { kind, text, except = null }) {
  if (!isProfileKind(kind)) return;
  const rule = profileRule(kind);
  const slug = inspectProfileDescriptor(kind, text).profile?.slug;
  if (typeof slug !== "string") return;
  for (const other of await tx[rule.repo].publicProfiles()) {
    if (other.documentId === except || other.text === null) continue;
    if (inspectProfileDescriptor(kind, other.text).profile?.slug === slug)
      throw new StoreError(`${rule.code}-slug-taken`);
  }
}

/** The slug rule of every profile kind (`freeProjectSlug`). */
export const freeProfileSlug = freeProjectSlug;

/**
 * DG-256 (RS-22 contract §3 "Draft default on publication"): refuses the
 * approval of a product file below Public/Products (`folderId`, the
 * folder it is approved into or sits in) whose `defaults` or `gallery` name
 * an item without a current publication (`product-draft-default`, 409,
 * `reason` the key path, `reference` the `ws/<id>` the text names). `text` is
 * the approved revision's text. The targets' existence and publication are
 * read without the approver's authority; the refusal adds the item's
 * `title` (DG-256) only when `actor` may read that item. Nothing for other
 * kinds. GitHub #25: an item in `pending` (a document the same publication
 * run is publishing now) is accepted; the ids so accepted are returned.
 */
export async function productDefaultsPublished(
  tx,
  c,
  actor,
  state,
  { kind, text, folderId, pending = null },
) {
  const accepted = [];
  if (kind !== "product") return accepted;
  const slots = await areaSlotsOf(tx, c, state, folderId);
  if ((slots.find((slot) => slot !== null) ?? null) !== "public-products")
    return accepted;
  const { references } = inspectProfileDescriptor(kind, text);
  for (const { id, role, path } of references) {
    if (role === "child") continue;
    const documentId = wsDocumentId(id);
    if (documentId && pending?.has(documentId)) {
      accepted.push(documentId);
      continue;
    }
    let row = null;
    try {
      row = documentId ? await tx.documents.get(documentId) : null;
    } catch (e) {
      if (!(e instanceof StoreError) || e.code !== "not-found") throw e;
    }
    if (!row?.publicationId || row.deletedAt) {
      const named =
        row !== null &&
        !row.deletedAt &&
        typeof row.title === "string" &&
        (await readable(tx, c, actor, state, documentId, row.publicationId));
      throw Object.assign(new StoreError("product-draft-default"), {
        reason: path,
        ...(documentId ? { reference: `ws/${documentId}` } : {}),
        ...(named ? { title: row.title } : {}),
      });
    }
  }
  return accepted;
}
