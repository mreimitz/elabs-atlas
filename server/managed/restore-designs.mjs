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
