/**
 * DG-572: a text whose design comes back in the same operator restore. Until the design's
 * releases are written, the check of a save can only say that the design does not exist. Pure;
 * read by restore-services.mjs only.
 */
import { subjectData } from "./design-resolution.mjs";
import { presentationFront } from "./story-templates.mjs";

/** The story or document design a text of `kind` names, as `{kind, name}`, or null. */
export function namedDesign(kind, text) {
  if (kind === "story") {
    const { name } = presentationFront(text);
    return name === null ? null : { kind: "story-template", name };
  }
  if (kind !== "doc") return null;
  const name = subjectData(kind, text)?.design;
  return typeof name === "string" && name.trim()
    ? { kind: "document-design", name: name.trim() }
    : null;
}

/** Whether `issue` says only that `design`, or the version of it a story asks for, is not there. */
function saysItIsMissing(issue, { kind, name }) {
  if (issue?.severity !== "error") return false;
  if (kind === "document-design")
    return issue.code === "not-in-enum" && issue.path === "design";
  const message = String(issue.message ?? "");
  return (
    issue.code === "L-001" &&
    (message === `Template ${name} does not exist or has no publication.` ||
      message.startsWith(`Template ${name} has no version `) ||
      message.startsWith(`Template ${name} has no theme package version `) ||
      (message.startsWith("The theme package ") &&
        message.includes(` of template ${name} has no version `)))
  );
}

/**
 * The outcome of an inspection, `{valid, diagnostics}`, without the errors that say the text's
 * design is missing: it is valid when nothing else was wrong. `issues` are the inspection's own
 * findings, in the order of the first entries of `diagnostics`, which carry no text of theirs.
 * Past 1,000 findings `diagnostics` is shortened (`storedFindings`): these errors stand first in
 * both, so they still match.
 */
export function withReturningDesign(design, { valid, diagnostics, issues }) {
  const kept = diagnostics.filter(
    (_, i) => i >= issues.length || !saysItIsMissing(issues[i], design),
  );
  return kept.length === diagnostics.length
    ? { valid, diagnostics }
    : {
        valid: !kept.some((d) => d.severity === "error"),
        diagnostics: kept,
      };
}

/** Why a design default choice of a backup is left out, as the report says it (DG-572 C6a). */
export const DESIGN_DEFAULT_REASONS = Object.freeze(["design-missing"]);

const later = (a, b) =>
  Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * DG-572 C6a: which of a backup's design default choices (`choices`, each `{id, kind,
 * documentId, actorId, createdAt}`) come back, and what becomes the current default of each kind.
 * `here` is what the server holds (`defaultsHere`): `ids`, `documents` (id to `{kind, live}`,
 * `live` only where a default counts: in the Design area, or as this server's own release story
 * design awaiting its move there, DG-682),
 * `designFolders`, `current` and `chosen` (by kind). `written` maps each document this restore
 * creates to `{kind, folderId}`: it counts as a default only when that folder is a design folder,
 * since the starter delivered no document a restore creates;
 * `people` is the set of this tenant's people; `operatorId` is who runs the restore.
 *
 * A choice comes back under its own id and time when the document it names is here, or comes back
 * in this restore, as a design of the same kind. Its chooser stays when that person is here,
 * otherwise the operator stands in, and the report counts it. Keeping its time keeps the order of
 * choices: a default somebody chose here after the backup's stays current (`keptCurrent`). Only
 * when every later row here is the release's first default (a fresh server) does the backup's
 * current choice become current again, by one more row now (`madeCurrent`).
 */
export function planDesignDefaults({
  choices,
  here,
  written = new Map(),
  people,
  operatorId,
}) {
  const restore = [],
    leftOut = new Map(),
    madeCurrent = [],
    keptCurrent = [];
  let alreadyHere = 0,
    actorsReplaced = 0;
  const kindOf = (documentId) =>
    written.get(documentId)?.kind ??
    here.documents.get(documentId)?.kind ??
    null;
  const live = (documentId) =>
    written.has(documentId)
      ? here.designFolders.has(written.get(documentId).folderId)
      : here.documents.get(documentId)?.live === true;
  const chooser = (c) =>
    c.actorId && people.has(c.actorId) ? c.actorId : null;
  const usable = (c) =>
    c.documentId !== null && kindOf(c.documentId) === c.kind;
  const newest = new Map();
  for (const c of [...choices].sort(later)) {
    if (here.ids.has(c.id)) alreadyHere++;
    else if (!usable(c))
      leftOut.set("design-missing", (leftOut.get("design-missing") ?? 0) + 1);
    else {
      const actorId = chooser(c);
      if (actorId === null) actorsReplaced++;
      restore.push({ ...c, actorId: actorId ?? operatorId });
    }
    newest.set(c.kind, c);
  }
  for (const [kind, c] of newest) {
    const current = here.current.get(kind) ?? null;
    if (!usable(c) || !live(c.documentId)) continue;
    // Already current, or the backup's row is the newest once written.
    if (current?.documentId === c.documentId) continue;
    if (current === null || later(current, c) < 0) continue;
    const chosen = here.chosen.get(kind) ?? null;
    if (chosen !== null && later(chosen, c) > 0) {
      keptCurrent.push(kind);
      continue;
    }
    const actorId = chooser(c);
    if (actorId === null) actorsReplaced++;
    madeCurrent.push({
      kind,
      documentId: c.documentId,
      actorId: actorId ?? operatorId,
    });
  }
  return {
    restore,
    alreadyHere,
    leftOut: Object.fromEntries(leftOut),
    actorsReplaced,
    madeCurrent,
    keptCurrent,
  };
}
