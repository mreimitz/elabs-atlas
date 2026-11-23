/**
 * The text of a project file written by the server (DG-260, RS-23 contract
 * §4): the first revision of a new project (`createProject`) and the
 * key-by-key edit of `setProject` / `project_set` and the stage move of
 * `setProjectStage` / `project_stage_set` (DG-261), which keep every other
 * byte of the author's text it can (comments, key order, the keys it does
 * not touch). Pure: no I/O.
 *
 * DG-441: every function that reads a project's text holds it to the YAML write bounds first
 * (safe-yaml.mjs `yamlWriteProblem`, `YAML_WRITE_LIMITS`, the bounds a project's save holds), so
 * a text stored before DG-64 that is past one is never parsed: it is refused as
 * `invalid-content` (HTTP 422) with the bound's diagnostics (`yamlLimitError`), the refusal its
 * save would give.
 */
import { parseDocument, isMap } from "yaml";
import {
  yamlLimitError,
  yamlProblemDiagnostics,
  yamlWriteProblem,
} from "./safe-yaml.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * DG-441: project text `text` as a YAML mapping. Throws `yamlLimitError` (before any parse)
 * when it is past a YAML write bound, and `invalid-input` when it is not a string or not a
 * readable mapping.
 */
function mapping(text) {
  if (typeof text !== "string") throw new StoreError("invalid-input");
  const found = yamlWriteProblem(text);
  if (found !== null) throw yamlLimitError(yamlProblemDiagnostics(found));
  const doc = parseDocument(text, { uniqueKeys: true });
  if (doc.errors.length || !isMap(doc.contents))
    throw new StoreError("invalid-input");
  return doc;
}

/** The keys `setProject` may write (contract §1 less `contributors`, `stage`). */
export const PROJECT_SET_KEYS = Object.freeze([
  "name",
  "slug",
  "type",
  "summary",
  "archivedReason",
  "image",
  "about",
  "releases",
  "gallery",
  "owner",
  "links",
  "tags",
  "products",
  "related",
  "attributes",
]);

/** The keys only their own flows write (contract §2): refused by name. */
export const PROJECT_FLOW_KEYS = Object.freeze(["contributors", "stage"]);

/**
 * The first revision of a new project file: `name`, `slug`, `type`, `stage:
 * planning`, `summary` when given, and `owner.subject` the creator.
 */
export function newProjectText({ name, slug, type, summary, ownerId }) {
  const doc = parseDocument("{}");
  doc.contents = doc.createNode({
    name,
    slug,
    type,
    stage: "planning",
    ...(typeof summary === "string" && summary.length ? { summary } : {}),
    owner: { subject: ownerId },
  });
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/**
 * `text` with `patch` applied at the top level: a key whose value is null is
 * removed, any other present key is set to its value, an absent key is kept
 * as written. The text must be a YAML mapping (else `invalid-input`) within
 * the YAML write bounds (else `invalid-content`, DG-441); a key
 * outside PROJECT_SET_KEYS is `invalid-input`, `contributors` is
 * `profile-key-readonly` and `stage` `invalid-input` (its own route,
 * DG-261). The caller validates the values (the save inspects the result).
 */
export function patchProjectText(text, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch))
    throw new StoreError("invalid-input");
  if (Object.hasOwn(patch, "contributors"))
    throw new StoreError("profile-key-readonly");
  for (const key of Object.keys(patch))
    if (!PROJECT_SET_KEYS.includes(key)) throw new StoreError("invalid-input");
  const doc = mapping(text);
  for (const key of PROJECT_SET_KEYS) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key];
    if (value === null) doc.delete(key);
    else doc.set(key, doc.createNode(value));
  }
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/** The stages of a project (contract §1), in board order. */
export const PROJECT_STAGES = Object.freeze([
  "planning",
  "building",
  "testing",
  "released",
  "archived",
]);

/**
 * `text` with its stage moved (DG-261, contract §4 `PUT …/stage`): `stage`
 * set; `reason` (archived only) written as `archivedReason`, an absent one
 * keeping the reason already written; any other stage removes
 * `archivedReason`, which the key table allows only while archived. Every
 * other byte it can stays as written. The caller validates `reason`. A text
 * past a YAML write bound is `invalid-content` (DG-441), never parsed.
 */
export function stageProjectText(text, { stage, reason }) {
  if (!PROJECT_STAGES.includes(stage)) throw new StoreError("invalid-input");
  const doc = mapping(text);
  doc.set("stage", stage);
  if (stage !== "archived") doc.delete("archivedReason");
  else if (reason !== undefined) doc.set("archivedReason", reason);
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

const written = (doc) =>
  doc.toString({ lineWidth: 0, flowCollectionPadding: false });

/**
 * `text` with its `contributors` replaced by `list` (DG-262: *Add person*
 * and an approved application), each `{ subject, since }`; an empty list
 * removes the key. Every other byte it can stays as written.
 */
export function contributorsProjectText(text, list) {
  const doc = mapping(text);
  if (!list.length) doc.delete("contributors");
  else
    doc.set(
      "contributors",
      doc.createNode(list.map(({ subject, since }) => ({ subject, since }))),
    );
  return written(doc);
}

/**
 * `text` handed to `subject` (DG-262, `PUT …/owner`): `owner.subject` set
 * and `subject` dropped from `contributors` (the owner is never a
 * contributor, contract §1; the key goes when it empties). Every other byte
 * it can stays as written.
 */
export function ownerProjectText(text, subject) {
  const doc = mapping(text);
  doc.set("owner", doc.createNode({ subject }));
  const list = doc.toJS().contributors;
  if (Array.isArray(list) && list.some((p) => p?.subject === subject)) {
    const rest = list.filter((p) => p?.subject !== subject);
    if (rest.length) doc.set("contributors", doc.createNode(rest));
    else doc.delete("contributors");
  }
  return written(doc);
}

const RELEASE_HEADING =
  /^##[ \t]+(v?[0-9][0-9A-Za-z.-]{0,62})[ \t]+[—–-][ \t]+(\d{4}-\d{2}-\d{2})[ \t]*$/;
/** A heading id the editor and the MCP write tools add (`{#s-abc}`, DG-137). */
const HEADING_ID = /[ \t]*\{#[^{}\r\n]*\}[ \t]*$/;
const VERSION = /^v?[0-9][0-9A-Za-z.-]*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `markdown` split at the end of its front matter: `[front, body]`. */
function splitFront(markdown) {
  if (markdown.startsWith("---\n") || markdown.startsWith("---\r\n")) {
    const end = markdown.slice(3).search(/\r?\n---[ \t]*(\r?\n|$)/);
    if (end >= 0) {
      const close = markdown.slice(3 + end).match(/^\r?\n---[ \t]*(\r?\n|$)/);
      const at = 3 + end + close[0].length;
      return [markdown.slice(0, at), markdown.slice(at)];
    }
  }
  return ["", markdown];
}

/**
 * The newest release of a releases document's Markdown (RS-23 contract §6):
 * `{ version, date }` of its first `## ` heading of the form
 * `## <version> — <date>` (a trailing heading id `{#…}` aside; a version of at
 * most 64 characters), else null. A heading before it that is not a release,
 * such as a drafted "Next release", is skipped (owner decision 2026-10-28).
 */
export function firstRelease(markdown) {
  if (typeof markdown !== "string") return null;
  const [, body] = splitFront(markdown);
  for (const line of body.split(/\r?\n/)) {
    if (!/^##[ \t]/.test(line)) continue;
    const m = RELEASE_HEADING.exec(line.replace(HEADING_ID, "").trimEnd());
    if (m) return { version: m[1], date: m[2] };
  }
  return null;
}

/**
 * The version after `previous` (contract §6 *Add release*): its last number
 * incremented (`v1.2.3` to `v1.2.4`, `2.0-beta.1` to `2.0-beta.2`), else
 * `v0.1.0`.
 */
export function nextReleaseVersion(previous) {
  if (typeof previous !== "string" || !VERSION.test(previous)) return "v0.1.0";
  const m = /^(.*?)(\d+)(\D*)$/.exec(previous);
  if (!m) return "v0.1.0";
  const next = String(BigInt(m[2]) + 1n).padStart(m[2].length, "0");
  return `${m[1]}${next}${m[3]}`;
}

/** The change types of a release bullet (contract §6). */
export const RELEASE_CHANGE_TYPES = Object.freeze(["new", "improved", "fixed"]);
const CHANGE_LABEL = { new: "New", improved: "Improved", fixed: "Fixed" };

/**
 * `markdown` (a releases document) with a new release at the top of its body
 * (contract §6 *Add release*, DG-262 `project_release_add`): `## <version> —
 * <date>`, then one bullet per change (`- **New** text`; a change without a
 * type is a plain bullet), or one empty bullet. It goes before the body's
 * first `## ` heading, else at the end. `version` defaults to
 * nextReleaseVersion of the first release, `date` (YYYY-MM-DD) is required.
 * Returns `{ text, version, date }`. Every other byte stays as written.
 */
export function addReleaseText(markdown, { version, date, changes = [] }) {
  if (
    typeof markdown !== "string" ||
    typeof date !== "string" ||
    !DATE.test(date)
  )
    throw new StoreError("invalid-input");
  const chosen = version ?? nextReleaseVersion(firstRelease(markdown)?.version);
  if (typeof chosen !== "string" || chosen.length > 64 || !VERSION.test(chosen))
    throw new StoreError("invalid-input");
  if (!Array.isArray(changes) || changes.length > 100)
    throw new StoreError("invalid-input");
  const bullets = changes.map(({ type, text }) => {
    if (
      typeof text !== "string" ||
      text.length > 1000 ||
      /[\r\n]/.test(text) ||
      (type !== undefined && !RELEASE_CHANGE_TYPES.includes(type))
    )
      throw new StoreError("invalid-input");
    const said = text.trim();
    return type ? `- **${CHANGE_LABEL[type]}** ${said}`.trimEnd() : `- ${said}`;
  });
  const block = `## ${chosen} — ${date}\n\n${(bullets.length ? bullets : ["- "]).join("\n")}\n`;
  const [front, body] = splitFront(markdown);
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = body.split(/(?<=\n)/);
  let at = -1,
    offset = 0,
    fenced = false;
  for (const line of lines) {
    if (/^(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && /^##[ \t]/.test(line)) {
      at = offset;
      break;
    }
    offset += line.length;
  }
  const insert = block.replaceAll("\n", eol);
  let next;
  if (at >= 0) next = `${body.slice(0, at)}${insert}${eol}${body.slice(at)}`;
  else {
    const trimmed = body.replace(/(\r?\n)*$/, "");
    next = trimmed ? `${trimmed}${eol}${eol}${insert}` : insert;
  }
  return { text: `${front}${next}`, version: chosen, date };
}
