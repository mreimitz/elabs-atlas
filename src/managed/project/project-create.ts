/**
 * DG-260: where "New project…" is offered and what its form checks, kept pure for the tests.
 *
 * The server decides (RS-23 contract §4, `createProject`): a project is made in any folder of
 * the caller's own Personal tree, the root included (anyone) or in Public/Projects itself
 * (administrators). The menu follows that so nobody is offered a request the server refuses,
 * and offers nothing inside an existing project folder (a project holds no projects).
 */
import type { FolderProfile, ManagedFolder, ProjectType } from "../guards";
import { nearestSlot } from "../folder-slots";
import { nameProblem, slugFromName, slugProblem } from "./project-descriptor";

type KnownWithProfile = readonly (Pick<
  ManagedFolder,
  "id" | "parentId" | "slot"
> & { profile?: FolderProfile | null })[];

const MAX_DEPTH = 64;

/** Whether `folderId` is a profile (project) folder or sits below one, among `known`. */
export function inProfileFolder(
  folderId: string,
  known: KnownWithProfile,
): boolean {
  const byId = new Map(known.map((folder) => [folder.id, folder]));
  let current = byId.get(folderId);
  for (let depth = 0; current && depth < MAX_DEPTH; depth += 1) {
    if (current.profile) return true;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

/**
 * Whether "New project…" is offered on `folder`. `personal`: the folder is in the caller's own
 * Personal tree (the caller's set of actions says so). `administrator`: the caller is one.
 */
export function projectCreateHere(
  folder: Pick<ManagedFolder, "id" | "slot">,
  known: KnownWithProfile,
  where: { personal: boolean; administrator: boolean },
): boolean {
  if (inProfileFolder(folder.id, known)) return false;
  // DG-297: any folder of the own Personal tree, the root included (it has no fixed folders;
  // the server accepts the root as parent).
  if (where.personal) return nearestSlot(folder.id, known) === undefined;
  return where.administrator && folder.slot === "public-projects";
}

/** The form's state: the slug follows the name until the person edits it. */
export interface ProjectForm {
  name: string;
  slug: string;
  /** The person typed in the slug field: the name no longer changes it. */
  slugEdited: boolean;
  type: ProjectType;
}

export const EMPTY_PROJECT_FORM: ProjectForm = Object.freeze({
  name: "",
  slug: "",
  slugEdited: false,
  type: "software",
});

/** The form after the name changed. */
export function withName(form: ProjectForm, name: string): ProjectForm {
  return {
    ...form,
    name,
    slug: form.slugEdited ? form.slug : slugFromName(name),
  };
}

/** The form after the person typed in the slug field (an emptied field follows the name again). */
export function withSlug(form: ProjectForm, slug: string): ProjectForm {
  return slug === ""
    ? { ...form, slug: slugFromName(form.name), slugEdited: false }
    : { ...form, slug, slugEdited: true };
}

/** What is wrong with the form, per field; empty when it may be sent. */
export function projectFormProblems(form: ProjectForm): {
  name?: string;
  slug?: string;
} {
  const name = nameProblem(form.name);
  const slug = slugProblem(form.slug);
  return {
    ...(name ? { name } : {}),
    ...(slug ? { slug } : {}),
  };
}

export const PROJECT_CREATE_LABELS = {
  menu: "New project…",
  title: "New project",
  inPersonal: (folder: string) =>
    `The project is created inside “${folder}” and stays private until you publish its folder.`,
  inPublic:
    "The project is created in Public › Projects, where everyone can see it.",
  name: "Name",
  slug: "Slug",
  slugHint:
    "Lowercase letters, digits and hyphens. Follows the name until you change it.",
  type: "Type",
  create: "Create",
  working: "Creating…",
  cancel: "Cancel",
} as const;
