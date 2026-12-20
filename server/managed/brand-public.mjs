import { StoreError } from "./store-errors.mjs";
import { areaSlotsOf, catalogPlace } from "./catalog-documents.mjs";
import { RESOLVER_KIND, subjectData } from "./design-resolution.mjs";
import { followsFolder } from "../../src/spec/theme-resolution.mjs";
import {
  BRAND_KINDS,
  FOLDER_SYSTEM_PUBLIC_RULE,
  OFF_BRAND_PUBLIC_RULE,
  RULE_SETTING,
  brandOf,
  colourValuesIn,
} from "./brand-mode.mjs";
import { brandSettingsIn } from "./brand-settings-services.mjs";

/**
 * DG-610 (slice A): the Public check of a submission and of its approval
 * (docs/managed-platform-contract.md, "Brand mode and Public"). Approval decides again and is
 * authoritative: a setting switched off between the two refuses the approval.
 *
 * `publicBrandRefusal(tx, c, state, { documentId, kind, text, folderId })` answers null when the
 * text may go to `folderId`, else the refusal (`StoreError("invalid-input")` with `rule`, as
 * every placement refusal, 400) carrying `brandRefusal`:
 * `{ documentId, designSystem: { id, name } | null, setting, redraw }`.
 *
 * - Only a target in the Public tree is checked (catalog-documents.mjs `catalogPlace`); sharing
 *   with people is never checked. Only the kinds with a brand mode (brand-mode.mjs
 *   `BRAND_KINDS`) are checked.
 * - `off-brand-public`: the text says `brand: off` and `offBrandPublic` is off.
 * - `folder-design-system-public`: `folderSystemsPublic` is off and the text follows the nearest
 *   folder's design system (no design choice of its own) while the nearest setting of the target
 *   folder names a package whose document lies outside the Design area. Known gap: a text that
 *   names a member of a folder system by its own choice is not detected yet.
 * - `redraw`: whether "Redraw with Corporate" could make the asset acceptable, i.e. its text
 *   holds no literal colour value (brand-mode.mjs `colourValuesIn`, conservative until slice B).
 *
 * Reads only; writes nothing. The caller has authorized the submission or approval already.
 */
async function folderSystemOf(tx, c, state, folderId) {
  if (typeof tx?.folderDesignSystems?.nearest !== "function") return null;
  const setting = (await tx.folderDesignSystems.nearest([folderId])).get(
    folderId,
  );
  if (!setting?.packageId) return null;
  const row = (
    await tx.query(
      "SELECT folder_id,title FROM documents WHERE id=$1 AND deleted_at IS NULL",
      [setting.packageId],
    )
  ).rows[0];
  if (!row) return null;
  if (
    row.folder_id !== null &&
    (await areaSlotsOf(tx, c, state, row.folder_id)).includes("design-root")
  )
    return null;
  return { id: setting.packageId, name: String(row.title ?? "") };
}

function refusal(rule, brandRefusal) {
  const error = new StoreError("invalid-input");
  return Object.assign(error, {
    rule,
    brandRefusal: Object.freeze(brandRefusal),
  });
}

export async function publicBrandRefusal(
  tx,
  c,
  state,
  { documentId, kind, text, folderId },
) {
  if (!BRAND_KINDS.includes(kind) || typeof text !== "string") return null;
  if (folderId == null) return null;
  // What could refuse comes first: the text's own brand, then the folder system it follows. A
  // text neither off-brand nor drawn with a folder system is never refused, so it reads no
  // folder area: an older schema without area slots (before migration 019) submits as before.
  const off = brandOf(kind, text) === "off";
  const follows = followsFolder(
    RESOLVER_KIND[kind],
    subjectData(RESOLVER_KIND[kind], text),
  );
  const system = follows ? await folderSystemOf(tx, c, state, folderId) : null;
  if (!off && system === null) return null;
  if ((await catalogPlace(tx, c, state, folderId)) !== "public") return null;
  const settings = await brandSettingsIn(tx, c.settings.tenantId);
  if (settings.offBrandPublic && settings.folderSystemsPublic) return null;
  const redraw = colourValuesIn(kind, text) === null;
  if (!settings.offBrandPublic && off)
    return refusal(OFF_BRAND_PUBLIC_RULE, {
      documentId,
      designSystem: system,
      setting: RULE_SETTING[OFF_BRAND_PUBLIC_RULE],
      redraw,
    });
  if (!settings.folderSystemsPublic && system !== null)
    return refusal(FOLDER_SYSTEM_PUBLIC_RULE, {
      documentId,
      designSystem: system,
      setting: RULE_SETTING[FOLDER_SYSTEM_PUBLIC_RULE],
      redraw,
    });
  return null;
}
