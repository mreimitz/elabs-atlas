/**
 * DG-260: the one line a profile folder's tile shows under its logo (the Explorer grid in
 * Public/Projects and wherever a project folder is listed): its type and its stage, as the
 * project's card names them ("Software · Building"). The folder's `profile` carries both, so the
 * tile needs no extra read.
 *
 * DG-256: a product has no type or stage, so its cover shows only its logo; its tile shows the
 * product's one-line summary under the name instead (owner decision 2026-10-31; RS-22 §5, the
 * folder's `product`), or nothing when it has none.
 */
import type { ManagedFolder, ProjectFolderProfile } from "../guards";
import {
  PROJECT_STAGE_LABELS,
  PROJECT_TYPE_LABELS,
} from "../project/project-descriptor";

export function profileFacts(
  profile: Pick<ProjectFolderProfile, "kind" | "type" | "stage">,
): string {
  return `${PROJECT_TYPE_LABELS[profile.type]} · ${PROJECT_STAGE_LABELS[profile.stage]}`;
}

/** The line under a profile folder's logo: a project's facts, else null. */
export function profileTileLine(
  folder: Pick<ManagedFolder, "profile">,
): string | null {
  const profile = folder.profile;
  if (!profile || profile.kind === "product") return null;
  return profileFacts(profile);
}

/** The line under a product folder tile's name: the product's summary, else null. */
export function productTileSummary(
  folder: Pick<ManagedFolder, "profile" | "product">,
): string | null {
  if (folder.profile?.kind !== "product") return null;
  return folder.product?.summary?.trim() || null;
}
