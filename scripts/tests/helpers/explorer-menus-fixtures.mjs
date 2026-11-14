/**
 * DG-153 task 4 — the folders, documents and sessions the explorer menu tests share: a Personal
 * tree, a Public tree with a library entry, and the three sessions (the Personal owner, a Public
 * reader, a Public administrator).
 */
import {
  documentBody,
  folder,
  managedSession,
  OTHER,
  SUBJECT,
  TENANT,
  uuid,
} from "./managed-ui-fixtures.mjs";
import { publishedBody } from "./managed-ui-collab-fixtures.mjs";

export const personalRoot = folder({
  name: "Personal",
  ownerIds: [SUBJECT],
  accessMode: "restricted",
});
export const personalDiagrams = folder({
  name: "Diagrams",
  parentId: personalRoot.id,
  ownerIds: [SUBJECT],
});
export const personalPlain = folder({
  name: "Projects",
  parentId: personalRoot.id,
  ownerIds: [SUBJECT],
});
export const publicRoot = folder({ name: "Public", slot: "public-root" });
// DG-298: a fixed Public section (Assets; the former Diagrams section is ordinary below it).
export const publicDiagrams = folder({
  name: "Assets",
  parentId: publicRoot.id,
  slot: "public-assets",
});
export const publicPlain = folder({
  name: "Architecture",
  parentId: publicDiagrams.id,
});
export const known = [
  personalRoot,
  personalDiagrams,
  personalPlain,
  publicRoot,
  publicDiagrams,
  publicPlain,
];

/** A private draft that was never published, in a Personal folder. */
export const draft = documentBody({
  folderId: personalPlain.id,
  title: "Payments draft",
  visibility: "private",
});
/** A draft with a publication (copy and Used in apply; it was published before). */
export const publishedDraft = documentBody({
  folderId: personalPlain.id,
  title: "Payments platform",
  publicationId: uuid(),
});
/** A library entry in Public: a published document the person reads. */
export const library = {
  ...publishedBody({ title: "Landscape" }).document,
  folderId: publicPlain.id,
};

/** A colleague's folder shared with the person, its owner named by the server. */
export const sharedFolder = folder({
  name: "Team Platform",
  ownerIds: [OTHER],
  ownerDisplay: "Alex Owner",
  accessMode: "restricted",
});

const denied = { allowed: false, reason: "forbidden" };

/** Someone who may read but not author, organise or share (every authoring offer denied). */
export const viewer = managedSession({
  "document.create": denied,
  "document.write": denied,
  "document.delete": denied,
  "folder.create": denied,
  "folder.manage": denied,
  "resource.move": denied,
  "proposal.submit": denied,
  "copy.create": denied,
  "history.read": denied,
});

/** The Public reader: a colleague of the Personal owner. */
export const READER = uuid(9004);

export const sessions = {
  owner: managedSession({
    "copy.create": { allowed: true, reason: "allowed" },
  }),
  // Another employee: owns none of these folders and administers nothing, so Public is theirs
  // to read only (an employee's session grants the same capabilities as the owner's).
  reader: {
    ...managedSession({ "copy.create": { allowed: true, reason: "allowed" } }),
    subject: { id: READER, tenantId: TENANT, displayName: "Riley Reader" },
  },
  admin: {
    ...managedSession({ "copy.create": { allowed: true, reason: "allowed" } }),
    deploymentRole: "platform-administrator",
  },
};
