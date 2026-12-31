import { createHash, randomUUID } from "node:crypto";
import { writeError } from "../routes/domain.mjs";
import { StoreError } from "../store-errors.mjs";
import { assetKind } from "../asset-kinds.mjs";
import { addHeadingIds } from "../document-references.mjs";
import { headingIdsOf, moveHeadingIdsToEnd } from "../document-heading-ids.mjs";
import {
  boundedYaml,
  frontMatterOf,
  inspectDocument,
} from "../document-inspection.mjs";
import { DOCUMENT_KIND_IDS } from "../document-kinds.mjs";
import { mayNameDocumentDesign } from "../design-names.mjs";
import { DIAGNOSTIC_MEANINGS } from "./dialect-guide.mjs";
import {
  DOCUMENT_KIND,
  refuseImageKind,
  refuseStoryKind,
  refuseProjectKind,
  refuseProductKind,
  refuseWhiteboardKind,
  refuseChartKind,
  createdPins,
  keyedOptions,
  keyExtra,
  retryKey,
} from "./documents.mjs";
import { ToolArgumentError } from "./errors.mjs";
import {
  contractField,
  etag,
  idempotencyKeyProperty,
  uuid,
} from "./schemas.mjs";
import { MCP_BODY_BYTES } from "./transport.mjs";
import { markdownFormulaWarnings } from "../formula-diagnostics.mjs";

/**
 * DG-144 step 3: the hosted MCP tools that write Markdown documents (kind
 * `doc`): document_write, document_create, template_fields and
 * document_validate. Like every hosted tool they act as the API key's person:
 * every save is `writes.saveRevision` / `writes.createDocument` with the
 * actor, exactly the call the HTTP routes make (routes/documents.mjs), and
 * every read is the person's own (`reads`, `proposals`). Nothing here reads a
 * repository, evaluates policy or filters for permission; a refusal is the
 * service's, mapped by the routes' writeError. Markdown, YAML and arguments
 * are data.
 *
 * The text rules are the editor's: heading ids move to the end and id-less
 * headings get ids as the editor's save does, except that no id the replaced
 * revision had is ever given to a new heading (prepareDocumentText); the
 * placeholder find and fill (DG-140) and the first text of a new document
 * come from the content engine through the `flow` adapter, so the editor and
 * these tools cannot differ.
 */

/** The largest document text, in UTF-8 bytes (the save's own limit). */
export const DOCUMENT_TEXT_MAX_BYTES = assetKind(DOCUMENT_KIND).maxBytes;
/**
 * template_fields: the most names one call fills, and the longest value. Each
 * fill parses the whole text once in the content engine: on a text at the
 * placeholder limit, dense with code blocks and placeholders, the find took
 * about 180 ms and one fill about 150 ms (DG-144 fix round, built engine), so
 * five keep a whole call under 1 s (0.8 to 0.95 s measured).
 */
export const FILL_MAX_NAMES = 5;
export const FILL_VALUE_MAX = 2000;
/**
 * The most text, in UTF-8 bytes, ever handed to the content engine's
 * placeholder find or fill (DG-144 security review). Both parse the whole
 * Markdown in this process, so a larger text, or values that grow it fill by
 * fill, would hold the server for everyone. template_fields and a template
 * create refuse beyond it; document_validate skips only its placeholder check.
 */
export const PLACEHOLDER_TEXT_MAX_BYTES = 65_536;
/** The most heading ids listed as added or removed (a count is always given). */
export const HEADING_ID_LIST_MAX = 200;
/** The most placeholders listed, occurrences per placeholder, and fields. */
export const PLACEHOLDER_LIST_MAX = 100;
export const OCCURRENCE_LIST_MAX = 20;
const FIELD_LIST_MAX = 20;
/** Diagnostics shown by document_validate and attached to a refused save. */
export const VALIDATE_DIAGNOSTICS = 50;
export const ERROR_DIAGNOSTICS = 20;
/** The editor's refusal when a template's header cannot take the name. */
export const TEMPLATE_TITLE_REFUSED =
  "This template's header could not take the name. Choose another start, or fix the template.";
/** The fixed title of the create a folder-only document_validate checks. */
const VALIDATE_TITLE = "Validation";
const PLACEHOLDER_NAME = "^[A-Za-z][A-Za-z0-9_-]{0,63}$";
const TEMPLATES_SLOT = "public-templates";
const FROM_KINDS = ["blank", "outline", "template", "text"];
const FROM_FIELDS = {
  blank: [],
  outline: ["outline"],
  template: ["templateDocumentId"],
  text: ["text"],
};

/** The heading-id preparation and the ids it moved (the typed ids). */
function preparation(text, head, randomId) {
  try {
    const moved = moveHeadingIdsToEnd(text, head);
    const prepared = addHeadingIds(moved, {
      reserved: head === undefined ? [] : headingIdsOf(head),
      ...(randomId ? { randomId } : {}),
    }).text;
    return { prepared, moved };
  } catch {
    // As in the editor: a writer that throws leaves the text as typed.
    return { prepared: text, moved: text };
  }
}

/**
 * DG-343: the heading-id source of a keyed document_create or document_write:
 * base36 characters drawn from SHA-256 of the key and a counter, so a retry
 * with the same key and text prepares the same text and answers the same
 * headingIdsAdded as the first call. Heading ids are visible in the text and
 * need no secrecy; a key the tool made is itself random.
 */
export function keyedHeadingIds(key) {
  const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
  let block = 0,
    bytes = Buffer.alloc(0),
    at = 0;
  return (length) => {
    let out = "";
    while (out.length < length) {
      if (at >= bytes.length) {
        bytes = createHash("sha256").update(`${key}:${block++}`).digest();
        at = 0;
      }
      const byte = bytes[at++];
      if (byte < 252) out += BASE36[byte % 36];
    }
    return out;
  };
}

/**
 * The text a document_write or document_create saves: heading ids typed
 * mid-heading moved to the end, then an id for each id-less heading that is
 * never one of `head`'s ids (the replaced revision's text; undefined for a
 * new document). Unlike the editor's prepareMarkdownForSave, an id the typed
 * text lost is never reused: the client gets it back in headingIdsRemoved.
 * `randomId` is for tests.
 */
export function prepareDocumentText(text, head, { randomId } = {}) {
  return preparation(text, head, randomId).prepared;
}

/** Unique ids of `ids` that `kept` does not hold, in order. */
function missing(ids, kept) {
  const have = new Set(kept);
  return [...new Set(ids)].filter((id) => !have.has(id));
}

/** A bounded id list: `{name: ids, nameCount}`, at most HEADING_ID_LIST_MAX. */
function idList(name, ids) {
  return {
    [name]: ids.slice(0, HEADING_ID_LIST_MAX),
    [`${name}Count`]: ids.length,
  };
}

/** The heading ids a save adds (not typed) and the head's ids it drops. */
export function headingIdChanges({ prepared, moved, head }) {
  const ids = headingIdsOf(prepared);
  return {
    ...idList("headingIdsAdded", missing(ids, headingIdsOf(moved))),
    ...idList(
      "headingIdsRemoved",
      head === undefined ? [] : missing(headingIdsOf(head), ids),
    ),
  };
}

const utf8Bytes = (text) => Buffer.byteLength(text, "utf8");

/**
 * Offset after the closing fence of a closed front matter, else 0: the rule
 * of the editor's document-front-matter.ts (a BOM, then a "---" line, closed
 * by the first "---" or "..." line), without parsing anything.
 */
export function frontMatterEnd(text) {
  const lineAt = (at) => {
    const nl = text.indexOf("\n", at);
    const line = text.slice(at, nl === -1 ? text.length : nl);
    return {
      line: line.endsWith("\r") ? line.slice(0, -1) : line,
      next: nl === -1 ? -1 : nl + 1,
    };
  };
  const open = lineAt(text.charCodeAt(0) === 0xfeff ? 1 : 0);
  if (open.line !== "---" || open.next === -1) return 0;
  for (let at = open.next; at !== -1;) {
    const current = lineAt(at);
    if (current.line === "---" || current.line === "...")
      return current.next === -1 ? text.length : current.next;
    at = current.next;
  }
  return 0;
}

/** UTF-8 bytes of `value` written as a YAML double-quoted scalar (worst escape). */
function quotedBytes(value) {
  let size = 2;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if ('\\"\n\r\t'.includes(ch)) size += 2;
    else if (code < 32 || code === 127) size += 4;
    else size += utf8Bytes(ch);
  }
  return size;
}

/**
 * An upper bound of the UTF-8 size of the content engine's
 * fillPlaceholder(text, name, value), with no Markdown parse. Every literal
 * {{name}} counts, also one in code that the fill leaves alone (an
 * over-estimate). In the body the value lands as written. In the front matter
 * it lands in a YAML scalar, counted as its double-quoted worst case, and a
 * rewritten scalar may re-escape what it already held (at most four bytes for
 * one), so the front matter counts four times. The YAML writer's line folding
 * of a long rewritten scalar can add a few bytes more; the filled text's real
 * size is checked again after every fill.
 */
export function fillSizeBound(text, name, value) {
  const token = `{{${name}}}`;
  const end = frontMatterEnd(text);
  const front = text.slice(0, end);
  const inFront = front.split(token).length - 1;
  const inBody = text.slice(end).split(token).length - 1;
  return (
    utf8Bytes(text) +
    inBody * (utf8Bytes(value) - utf8Bytes(token)) +
    (inFront ? 3 * utf8Bytes(front) + inFront * quotedBytes(value) : 0)
  );
}

/**
 * Refused before the content engine sees a text over the placeholder limit:
 * 413 (content-too-large, as the save's own limit), the sizes in the result.
 */
function placeholderTextTooLarge(state, sizeBytes, what) {
  state.diagnosis = {
    limitBytes: PLACEHOLDER_TEXT_MAX_BYTES,
    sizeBytes,
    hint: `${what} Placeholders are found and filled only in a text of at most ${PLACEHOLDER_TEXT_MAX_BYTES} bytes; nothing was saved. Edit the text with document_write instead.`,
  };
  return new StoreError("content-too-large");
}

/** The revision or template `text`, refused when over the placeholder limit. */
function placeholderText(state, text, what) {
  const size = utf8Bytes(text);
  if (size > PLACEHOLDER_TEXT_MAX_BYTES)
    throw placeholderTextTooLarge(state, size, `${what} is ${size} bytes.`);
  return text;
}

/**
 * One fill through the engine, never on a text that could outgrow the
 * placeholder limit: the bound is checked before the call (so chained values,
 * whose fills bring in further placeholders, cannot grow the text past it),
 * and the real size after it.
 */
async function boundedFill(flow, state, text, name, value) {
  const bound = fillSizeBound(text, name, value);
  if (bound > PLACEHOLDER_TEXT_MAX_BYTES)
    throw placeholderTextTooLarge(
      state,
      bound,
      `Filling {{${name}}} could make the text ${bound} bytes.`,
    );
  const filled = await flow.fillPlaceholder(text, name, value);
  if (typeof filled === "string") {
    const size = utf8Bytes(filled);
    if (size > PLACEHOLDER_TEXT_MAX_BYTES)
      throw placeholderTextTooLarge(
        state,
        size,
        `Filling {{${name}}} makes the text ${size} bytes.`,
      );
  }
  return filled;
}

/** Refused before any work: the save's own 413 (content-too-large). */
function checkSize(text) {
  if (Buffer.byteLength(text, "utf8") > DOCUMENT_TEXT_MAX_BYTES)
    throw new StoreError("content-too-large");
}

const storeCode = (error) =>
  error?.name === "StoreError" ? error.code : undefined;
const notFound = (error) =>
  (error?.name === "StoreError" || error?.name === "ManagedReadError") &&
  error.code === "not-found";
/** Copies only the named arguments that are present (explicit null kept). */
const present = (args, names) =>
  Object.fromEntries(
    names
      .filter((key) => Object.hasOwn(args, key))
      .map((key) => [key, args[key]]),
  );

/** A Revision without its text, its diagnostics bounded. */
function revisionOf({ yaml: _yaml, ...revision }) {
  if (!Array.isArray(revision.diagnostics)) return revision;
  return {
    ...revision,
    diagnostics: revision.diagnostics.slice(0, ERROR_DIAGNOSTICS),
    diagnosticCount: revision.diagnostics.length,
  };
}

/** Offsets where each line of `text` starts. */
function lineStarts(text) {
  const starts = [0];
  for (let index = text.indexOf("\n"); index >= 0;) {
    starts.push(index + 1);
    index = text.indexOf("\n", index + 1);
  }
  return starts;
}

/** 1-based line and column of `offset` in `text` (none out of range). */
function positioner(text) {
  let starts;
  return (offset) => {
    if (
      typeof text !== "string" ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > text.length
    )
      return {};
    starts ??= lineStarts(text);
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - starts[low] + 1 };
  };
}

/**
 * DG-596 (M7): a saved text's `:value` and `:calc` problems, as warnings (the save went
 * through; the reader sees "—"), or nothing when it has none.
 */
function formulaWarningsOf(text) {
  const warnings = markdownFormulaWarnings(text);
  return warnings.length === 0
    ? {}
    : diagnosticSummary(warnings, text, VALIDATE_DIAGNOSTICS);
}

/** At most `max` diagnostics, positioned in `text`, with their meanings. */
function diagnosticSummary(diagnostics, text, max) {
  const position = positioner(text);
  const shown = diagnostics.slice(0, max);
  const meanings = {};
  for (const { code } of shown)
    if (typeof code === "string" && Object.hasOwn(DIAGNOSTIC_MEANINGS, code))
      meanings[code] = DIAGNOSTIC_MEANINGS[code];
  return {
    diagnosticCount: diagnostics.length,
    diagnostics: shown.map((diagnostic) => ({
      ...diagnostic,
      ...(Array.isArray(diagnostic.range) ? position(diagnostic.range[0]) : {}),
    })),
    meanings,
  };
}

/**
 * The pure checks of a text: front matter, kind fields, directives, budgets. `designSlugs`
 * (DG-178): the tenant's current design pieces its decorations are checked against;
 * `designNames` (DG-323): the tenant's published document design names its front matter's
 * `design` is checked against (without them, the release's).
 */
function inspected(text, { designSlugs, designNames } = {}) {
  try {
    return inspectDocument(text, {
      designSlugs,
      ...(designNames ? { designNames } : {}),
    });
  } catch {
    return { valid: true, diagnostics: [] };
  }
}

/**
 * The advice attached to a refused shared save: the service's diagnostics
 * (references) and the text's own errors, positioned in the text it would
 * have stored.
 */
function refusalDiagnosis(error, text, designNames) {
  const carried = Array.isArray(error?.diagnostics) ? error.diagnostics : [];
  const own = inspected(text, { designNames }).diagnostics.filter(
    (diagnostic) => diagnostic.severity === "error",
  );
  const seen = new Set();
  const all = [...carried, ...own].filter((diagnostic) => {
    const key = JSON.stringify([
      diagnostic.code,
      diagnostic.message,
      diagnostic.range,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    ...diagnosticSummary(all, text, ERROR_DIAGNOSTICS),
    hint: "A shared document must stay valid: fix these and save again (document_validate checks a text without saving). A private document saves an invalid text as a draft.",
  };
}

/**
 * DG-557: `writeError`, but a reason the refusal's diagnostics already say, at
 * its place, is not said a second time in the message.
 */
function documentWriteError(error) {
  const said = new Set(error?.diagnostics?.map?.(({ message }) => message));
  return error?.code === "invalid-content" &&
    error.storyProblems?.every(({ message }) => said.has(message))
    ? writeError({ name: error.name, code: error.code })
    : writeError(error);
}

/**
 * The placeholders of `text`, each with where it stands (bounded) and the
 * top-level front-matter fields whose value holds it. DG-443: a front matter
 * past the YAML write bounds (document-inspection.mjs `boundedYaml`) is
 * unreadable and never parsed: no placeholder names a field.
 */
function placeholderList(uses, text) {
  const position = positioner(text);
  const front = frontMatterOf(text);
  const frontEnd = front?.closed ? front.end : -1;
  let fields = {};
  if (front?.closed) {
    try {
      const parsed = boundedYaml(front.yaml);
      if (parsed.ok && parsed.value && typeof parsed.value === "object")
        fields = parsed.value;
    } catch {
      fields = {};
    }
  }
  const holds = (value, mark) =>
    typeof value === "string"
      ? value.includes(mark)
      : Array.isArray(value) && value.some((item) => holds(item, mark));
  return {
    placeholders: uses.slice(0, PLACEHOLDER_LIST_MAX).map((use) => {
      const mark = `{{${use.name}}}`;
      return {
        name: use.name,
        count: use.count,
        occurrences: use.offsets.slice(0, OCCURRENCE_LIST_MAX).map((at) => ({
          ...position(at),
          in: at < frontEnd ? "front-matter" : "body",
        })),
        fields: Array.isArray(fields)
          ? []
          : Object.keys(fields)
              .filter((key) => holds(fields[key], mark))
              .slice(0, FIELD_LIST_MAX),
      };
    }),
    placeholderCount: uses.length,
  };
}

/** Unfilled placeholders as information entries, never errors (DG-140). */
function placeholderInformation(uses) {
  return {
    information: uses.slice(0, PLACEHOLDER_LIST_MAX).map((use) => ({
      severity: "info",
      code: "unfilled-placeholder",
      name: use.name,
      count: use.count,
      message: `{{${use.name}}} is not filled yet (${use.count} ${use.count === 1 ? "place" : "places"}); template_fields fills it.`,
    })),
    informationCount: uses.length,
  };
}

/**
 * A `doc` only: anything else is refused, naming the tool that takes it; an
 * Image asset (DG-145) is changed only in Atlas, a story (DG-221)
 * with story (verb write) and a brand template in Atlas.
 */
function requireMarkdown(document, documentId) {
  refuseImageKind(document?.kind);
  refuseStoryKind(document?.kind);
  refuseProjectKind(document?.kind);
  refuseProductKind(document?.kind);
  refuseWhiteboardKind(document?.kind);
  refuseChartKind(document?.kind);
  if (document?.kind !== DOCUMENT_KIND)
    throw new ToolArgumentError([
      `Document ${documentId} is not a Markdown document (kind "doc"): save a diagram, component or catalog entry with diagram_write.`,
    ]);
}

/** document_write's tools-list entry and the other write tools. */
function documentWriteTools({
  tool,
  reads,
  writes,
  flow,
  proposals,
  addresses,
  catalog,
  references,
  personalRootId,
}) {
  if (
    !writes ||
    typeof flow?.placeholders !== "function" ||
    typeof flow?.fillPlaceholder !== "function" ||
    typeof flow?.outline !== "function" ||
    typeof flow?.blankDocument !== "function"
  )
    return [];

  /**
   * DG-323: the tenant's published document design names for a text that may name one
   * (`mayNameDocumentDesign`, as a save reads them), else undefined (the release's names).
   */
  const designNamesFor = async (actor, text) =>
    typeof catalog?.documentDesignNames === "function" &&
    mayNameDocumentDesign(text)
      ? ((await catalog.documentDesignNames({ actor })) ?? undefined)
      : undefined;

  /** One canonical answer for every template that is not one to this person. */
  const templateNotFound = () => new StoreError("not-found");

  /**
   * The document as this person reads it, or undefined when they may not (or
   * it does not exist): the save then gives the route's own answer.
   */
  async function documentRead(actor, documentId) {
    try {
      return await reads.getDocument({ actor, documentId });
    } catch (error) {
      if (notFound(error)) return undefined;
      throw error;
    }
  }

  /** A revision's text as this person reads it, or undefined (not found). */
  async function revisionText(actor, documentId, revisionId) {
    try {
      const revision = await reads.getRevision({
        actor,
        documentId,
        revisionId,
      });
      return typeof revision?.yaml === "string" ? revision.yaml : undefined;
    } catch (error) {
      if (notFound(error)) return undefined;
      throw error;
    }
  }

  /**
   * The save behind document_write and template_fields: the editor's rules,
   * then writes.saveRevision with the actor, as POST .../revisions does.
   * `head` is the replaced revision's text when the caller already read it.
   */
  async function saveDocument({
    actor,
    requestId,
    state,
    args,
    text,
    head,
    tool: name,
  }) {
    checkSize(text);
    const { documentId, expectedRevisionId } = args;
    if (head === undefined) {
      const read = await documentRead(actor, documentId);
      // Unreadable or unknown: the save answers, exactly as the route does.
      if (read) requireMarkdown(read.value, documentId);
      head = read
        ? await revisionText(actor, documentId, expectedRevisionId)
        : undefined;
    }
    const { prepared, moved } = preparation(
      text,
      head,
      state.idempotencyKey ? keyedHeadingIds(state.idempotencyKey) : undefined,
    );
    const changes = headingIdChanges({ prepared, moved, head });
    const unchanged = head !== undefined && prepared === head;
    const dryRun = args.dryRun === true || unchanged;
    let saved;
    try {
      saved = await writes.saveRevision({
        actor,
        documentId,
        input: {
          expectedRevisionId,
          yaml: prepared,
          schemaVersion: "1",
          summary: args.summary ?? "",
          ...present(args, ["reviewBasePublicationId", "assetIds"]),
        },
        ifMatch: args.etag,
        requestId: requestId ?? randomUUID(),
        ...(dryRun ? { dryRun: true } : {}),
        // DG-343: document_write's key; an unchanged text is a dry run and
        // takes none.
        ...(dryRun ? {} : keyedOptions(name, args, state.idempotencyKey)),
      });
    } catch (error) {
      state.diagnosis =
        storeCode(error) === "invalid-content"
          ? refusalDiagnosis(
              error,
              prepared,
              await designNamesFor(actor, prepared),
            )
          : undefined;
      throw error;
    }
    // The editor's "already saved" rule: the same text saves nothing. The
    // dry run above still proved the etag, revision and right to save.
    if (unchanged)
      return {
        unchanged: true,
        revisionId: expectedRevisionId,
        ...(args.dryRun === true ? { dryRun: true } : {}),
      };
    if (args.dryRun === true)
      return {
        dryRun: true,
        valid: saved?.valid !== false,
        ...diagnosticSummary(
          [
            ...(Array.isArray(saved?.diagnostics) ? saved.diagnostics : []),
            ...markdownFormulaWarnings(prepared),
          ],
          prepared,
          VALIDATE_DIAGNOSTICS,
        ),
        ...changes,
      };
    return {
      revision: revisionOf(saved.value),
      etag: saved.etag,
      ...formulaWarningsOf(prepared),
      ...changes,
      ...addresses(documentId, DOCUMENT_KIND),
      ...keyExtra(state),
    };
  }

  /**
   * DG-469: the review base a repin sends when the caller gives none, as the editor's own save
   * does: a shared original (no lineage, not published into Public) is based on its current
   * publication, so the new revision can be proposed against what readers see. Anything else
   * (a private draft, a copy, an original with publishedAs) keeps the parent revision's base
   * unless the caller names one.
   */
  function repinBase(document, args) {
    if (Object.hasOwn(args, "reviewBasePublicationId")) return {};
    if (
      document?.visibility !== "shared" ||
      (document.lineage ?? null) !== null ||
      (document.publishedAs ?? null) !== null
    )
      return {};
    return { reviewBasePublicationId: document.publicationId ?? null };
  }

  /**
   * DG-469: document_write with `repin: true`. The replaced revision's own text saved again,
   * unchanged, as one new revision under the same If-Match and expectedRevisionId: the save
   * re-derives every ws/ pin, so each embed whose readable head moved is pinned to that head.
   * The stale list is the references answer's (`stalePins`, only for a person who may save the
   * document). No stale pin saves nothing; the dry run before it still proves the etag, the
   * revision and the right to save, so a concurrent edit is still precondition-failed.
   */
  async function repinDocument({ actor, requestId, state, args }) {
    if (typeof references?.revisionReferences !== "function")
      throw new StoreError("unavailable");
    const { documentId, expectedRevisionId } = args;
    const read = await documentRead(actor, documentId);
    if (read) requireMarkdown(read.value, documentId);
    const head = read
      ? await revisionText(actor, documentId, expectedRevisionId)
      : undefined;
    const stalePins =
      head === undefined
        ? []
        : ((
            await references.revisionReferences({
              actor,
              documentId,
              revisionId: expectedRevisionId,
              view: "live",
            })
          )?.stalePins ?? []);
    const dryRun = args.dryRun === true || stalePins.length === 0;
    let saved;
    try {
      saved = await writes.saveRevision({
        actor,
        documentId,
        input: {
          expectedRevisionId,
          // Unknown or unreadable: the save gives the route's own answer.
          yaml: head ?? "",
          schemaVersion: "1",
          summary: args.summary ?? "Update pins",
          ...repinBase(read?.value, args),
          ...present(args, ["reviewBasePublicationId", "assetIds"]),
        },
        ifMatch: args.etag,
        requestId: requestId ?? randomUUID(),
        ...(dryRun ? { dryRun: true } : {}),
        ...(dryRun
          ? {}
          : keyedOptions("document_write", args, state.idempotencyKey)),
      });
    } catch (error) {
      state.diagnosis =
        storeCode(error) === "invalid-content" && head !== undefined
          ? refusalDiagnosis(error, head, await designNamesFor(actor, head))
          : undefined;
      throw error;
    }
    // A save that succeeded without a readable head cannot happen; never answer it as one.
    if (head === undefined) throw new StoreError("not-found");
    if (stalePins.length === 0)
      return {
        unchanged: true,
        revisionId: expectedRevisionId,
        stalePins: [],
        ...(args.dryRun === true ? { dryRun: true } : {}),
      };
    if (args.dryRun === true)
      return { dryRun: true, valid: saved?.valid !== false, stalePins };
    return {
      revision: revisionOf(saved.value),
      etag: saved.etag,
      repinned: stalePins,
      ...addresses(documentId, DOCUMENT_KIND),
      ...keyExtra(state),
    };
  }

  /**
   * A template's text: the current publication of a `doc` directly in
   * Public/Templates that this person may read, read as they read it. Any
   * other id (unknown, unreadable, unpublished, not a doc, elsewhere) gets
   * the one not-found answer.
   */
  async function templateText(actor, documentId) {
    let published;
    try {
      published = await proposals.getPublishedDocument({ actor, documentId });
    } catch (error) {
      if (notFound(error)) throw templateNotFound();
      throw error;
    }
    const text = published?.snapshot?.root?.yaml;
    if (published?.document?.kind !== DOCUMENT_KIND || typeof text !== "string")
      throw templateNotFound();
    let folder;
    try {
      folder = await reads.getFolder({
        actor,
        folderId: published.document.folderId,
      });
    } catch (error) {
      if (notFound(error)) throw templateNotFound();
      throw error;
    }
    if (folder?.value?.slot !== TEMPLATES_SLOT) throw templateNotFound();
    return text;
  }

  /** The first text of a new document, exactly as the Create dialog builds it. */
  async function firstText(actor, title, from, state) {
    switch (from.kind) {
      case "blank":
        return flow.blankDocument(title);
      case "outline":
        return flow.outline(from.outline, title);
      case "template": {
        const template = placeholderText(
          state,
          await templateText(actor, from.templateDocumentId),
          "The template",
        );
        const filled = await boundedFill(flow, state, template, "title", title);
        if (typeof filled !== "string")
          throw new ToolArgumentError([TEMPLATE_TITLE_REFUSED]);
        return filled;
      }
      default:
        return from.text;
    }
  }

  const etagProperty = etag(
    "The document's etag from your latest document_read, exactly as returned (quotes included).",
  );
  const expectedRevision = (description) =>
    contractField("SaveRevision", "expectedRevisionId", { description });
  const textProperty = (description) => ({ type: "string", description });
  const summaryProperty = contractField("SaveRevision", "summary", {
    description: "What changed, shown in history (default empty).",
  });
  const errorExtra = (state) => state.diagnosis ?? {};
  const headingRule = `Heading ids typed inside a heading move to its end and every heading without an id gets a new {#s-…} id, never one the replaced revision had; the result lists headingIdsAdded and headingIdsRemoved (the replaced revision's ids your text no longer has: put them back to keep links to those sections working), at most ${HEADING_ID_LIST_MAX} each with their counts.`;
  const sharedRule =
    "A shared document must stay valid: an invalid one is refused with validation-failed and its diagnostics; a private one saves an invalid text as a draft.";

  return [
    tool({
      name: "document_write",
      whenNot: "a diagram; use diagram_write.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
        "request-too-large",
      ],
      result:
        "`{revision, etag, idempotencyKey, headingIdsAdded, headingIdsAddedCount, headingIdsRemoved, headingIdsRemovedCount, addresses}`; a text that saves nothing `{unchanged, revisionId}`; `repin` `{revision, etag, repinned, addresses}`, or with no stale pin `{unchanged, revisionId, stalePins: []}`",
      operation:
        "`getDocument`, `getRevision`, `saveRevision`, after the editor's heading-id preparation (a lost id is never reused); `repin`: `getRevisionReferences` (its `stalePins`), then `saveRevision` of the unchanged text",
      example: {
        documentId: "00000000-0000-4000-8000-000000000016",
        etag: '"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
        expectedRevisionId: "00000000-0000-4000-8000-000000000003",
        text: "# Notes {#s-notes}\n",
      },
      title: "Save document",
      description: `Save a new revision of a Markdown document (kind "doc"), as the Atlas editor saves it; every save stays in history. Needs the etag and head revision id (expectedRevisionId) of your latest document_read: if someone saved in between it fails with precondition-failed (stale etag) or conflict (stale expectedRevisionId), so read again and merge. text is the whole document, front matter included, at most ${DOCUMENT_TEXT_MAX_BYTES} bytes. ${headingRule} A text equal to the replaced revision's after this saves nothing and returns {unchanged: true, revisionId}. ${sharedRule} Returns the revision (without text), the new etag and the heading id lists. A diagram, component, catalog entry (save it with diagram_write) or Image asset is refused.`,
      kind: "write",
      maxBodyBytes: MCP_BODY_BYTES,
      cost: 2,
      properties: {
        documentId: uuid("Document ID of a Markdown document."),
        etag: etagProperty,
        expectedRevisionId: expectedRevision(
          "The head revision id your change is based on.",
        ),
        text: textProperty("The whole Markdown document."),
        repin: {
          type: "boolean",
          description:
            "true, without text: save this revision unchanged so each embed in document_read's references.stalePins pins its current head.",
        },
        summary: summaryProperty,
        reviewBasePublicationId: contractField(
          "SaveRevision",
          "reviewBasePublicationId",
          {
            description:
              "The publication this revision is based on; proposal_submit accepts only a revision based on the document's current publication. Set it to document_read's publicationId when it is not null; for an original with publishedAs, to that Public document's current publicationId (published_read). Omitted, the previous revision's base is kept.",
          },
        ),
        assetIds: contractField("SaveRevision", "assetIds", {
          description:
            "Linked asset IDs; omit to keep the current ones (a Markdown document links none).",
        }),
        dryRun: {
          type: "boolean",
          description:
            "true: run the whole save and discard it, so nothing is written. Returns {dryRun: true, valid, diagnostics, …} or exactly the error the save would return. Default false.",
        },
        idempotencyKey: idempotencyKeyProperty(),
      },
      required: ["documentId", "etag", "expectedRevisionId"],
      mapError: documentWriteError,
      errorExtra: (state) => ({ ...errorExtra(state), ...keyExtra(state) }),
      // DG-315: the text budget is refused before the Public guard reads.
      precheck: ({ args }) => {
        if (args.repin === true && args.text !== undefined)
          throw new ToolArgumentError([
            "repin changes no text: give either text or repin: true, not both.",
          ]);
        if (args.repin !== true && args.text === undefined)
          throw new ToolArgumentError([
            "text is required (or repin: true to update the embed pins only).",
          ]);
        if (args.text !== undefined) checkSize(args.text);
      },
      run: ({ actor, args, requestId, state }) => {
        retryKey(args, state);
        if (args.repin === true)
          return repinDocument({ actor, requestId, state, args });
        return saveDocument({
          actor,
          requestId,
          state,
          args,
          text: args.text,
          tool: "document_write",
        });
      },
    }),
    tool({
      name: "document_create",
      whenNot: "a diagram; use diagram_create.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "validation-failed",
        "conflict",
        "session-read-only",
        "request-too-large",
      ],
      result:
        "`{document, etag, revisionId, idempotencyKey, headingIdsAdded, headingIdsAddedCount, addresses}`",
      operation:
        "`createDocument`; from a template `getPublishedDocument` and `getFolder` (Public/Templates only); the content engine's blank text, outlines and title fill",
      example: {
        folderId: "00000000-0000-4000-8000-000000000001",
        title: "Notes",
      },
      title: "Create document",
      description: `Create a shared Markdown document (kind "doc") in a folder, as the Atlas Create dialog does. from (default blank) chooses the first text: {kind: "blank"} a title heading; {kind: "outline", outline} the outline of a document kind (${DOCUMENT_KIND_IDS.join(", ")}); {kind: "template", templateDocumentId} a copy of the current publication of a document in Public/Templates you may read, with {{title}} filled from title and no link back to the template (any other id is not-found; a template over ${PLACEHOLDER_TEXT_MAX_BYTES} bytes is refused with request-too-large); {kind: "text", text} your own Markdown (at most ${DOCUMENT_TEXT_MAX_BYTES} bytes). Every heading gets an id before the first revision. Placement, permission and validation are the app's: a folder that takes no documents is refused, and an invalid text with validation-failed and its diagnostics. Returns the document, its etag and revisionId (document_write's etag and expectedRevisionId; no read needed) and headingIdsAdded.`,
      kind: "write",
      maxBodyBytes: MCP_BODY_BYTES,
      // A template's {{title}} fill parses up to PLACEHOLDER_TEXT_MAX_BYTES of
      // Markdown in this process (about 150 ms worst case, FILL_MAX_NAMES).
      cost: 4,
      properties: {
        folderId: uuid(
          "Folder ID to create the document in: any folder of your Personal area or a team folder you may edit; Public Assets, Templates and Examples (and any folder below them) take documents too. Omitted, the top of your Personal area (it has no fixed folders).",
        ),
        title: contractField("CreateDocument", "title", {
          branch: 1,
          description: "Document title, shown in Atlas.",
        }),
        from: {
          type: "object",
          description:
            'Where the first text comes from: {kind: "blank"}, {kind: "outline", outline}, {kind: "template", templateDocumentId} or {kind: "text", text}. Default blank.',
          properties: {
            kind: { type: "string", enum: FROM_KINDS },
            outline: {
              type: "string",
              enum: [...DOCUMENT_KIND_IDS],
              description: "The document kind whose outline to start from.",
            },
            templateDocumentId: uuid(
              "Document ID of a template in Public/Templates.",
            ),
            text: textProperty("The whole Markdown document."),
          },
          required: ["kind"],
          additionalProperties: false,
        },
        dryRun: {
          type: "boolean",
          description:
            "true: run the whole create and discard it. Returns {dryRun: true, valid, diagnostics, …} or exactly the error the create would return. Default false.",
        },
        idempotencyKey: idempotencyKeyProperty(),
      },
      required: ["title"],
      errorExtra: (state) => ({ ...errorExtra(state), ...keyExtra(state) }),
      run: async ({ actor, args, requestId, state }) => {
        const key = retryKey(args, state);
        const from = args.from ?? { kind: "blank" };
        const extra = Object.keys(from).filter(
          (key) => key !== "kind" && !FROM_FIELDS[from.kind].includes(key),
        );
        const absent = FROM_FIELDS[from.kind].filter(
          (key) => !Object.hasOwn(from, key),
        );
        if (extra.length || absent.length)
          throw new ToolArgumentError([
            `from: {kind: "${from.kind}"} takes ${
              FROM_FIELDS[from.kind].length
                ? FROM_FIELDS[from.kind].join(", ")
                : "nothing else"
            }.`,
          ]);
        if (from.kind === "text") checkSize(from.text);
        const text = await firstText(actor, args.title, from, state);
        checkSize(text);
        const { prepared, moved } = preparation(
          text,
          undefined,
          key ? keyedHeadingIds(key) : undefined,
        );
        const changes = headingIdChanges({
          prepared,
          moved,
          head: undefined,
        });
        let created;
        try {
          created = await writes.createDocument({
            actor,
            input: {
              folderId: args.folderId ?? (await personalRootId(actor)),
              title: args.title,
              kind: DOCUMENT_KIND,
              yaml: prepared,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId,
            ...(args.dryRun === true ? { dryRun: true } : {}),
            ...keyedOptions("document_create", args, key),
          });
        } catch (error) {
          state.diagnosis =
            storeCode(error) === "invalid-content"
              ? refusalDiagnosis(
                  error,
                  prepared,
                  await designNamesFor(actor, prepared),
                )
              : undefined;
          throw error;
        }
        if (args.dryRun === true)
          return {
            dryRun: true,
            valid: created?.valid !== false,
            ...diagnosticSummary(
              [
                ...(Array.isArray(created?.diagnostics)
                  ? created.diagnostics
                  : []),
                ...markdownFormulaWarnings(prepared),
              ],
              prepared,
              VALIDATE_DIAGNOSTICS,
            ),
            headingIdsAdded: changes.headingIdsAdded,
            headingIdsAddedCount: changes.headingIdsAddedCount,
          };
        const { value } = created;
        return {
          document: value,
          // DG-343: what the first document_write needs, without a read.
          ...createdPins(created),
          ...formulaWarningsOf(prepared),
          headingIdsAdded: changes.headingIdsAdded,
          headingIdsAddedCount: changes.headingIdsAddedCount,
          ...addresses(value.id, DOCUMENT_KIND),
          idempotencyKey: key,
        };
      },
    }),
    tool({
      name: "template_fields",
      whenNot: "free editing; use document_write.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "precondition-failed",
        "conflict",
        "validation-failed",
        "session-read-only",
        "locked",
      ],
      result:
        "`{documentId, revisionId, placeholders, placeholderCount}`; with `values` the result of `document_write`",
      operation:
        "`getDocument`, `getRevision`, the content engine's placeholder find and fill; with `values` `saveRevision`",
      example: { documentId: "00000000-0000-4000-8000-000000000016" },
      title: "List or fill placeholders",
      description: `The {{name}} placeholders of a Markdown document (DG-140), or fill them. Without values: lists each placeholder of the head (or of revisionId) with its count, where it stands (line, column, in "front-matter" or "body"; at most ${OCCURRENCE_LIST_MAX} places) and the front-matter fields whose value holds it; at most ${PLACEHOLDER_LIST_MAX} placeholders. Placeholders in code are not placeholders. With values ({name: value}, at most ${FILL_MAX_NAMES} names, each value at most ${FILL_VALUE_MAX} characters) plus etag and expectedRevisionId: fills every occurrence of each name in the revision expectedRevisionId names, in the order given, exactly as the Atlas editor does (a front-matter value is quoted for its place), then saves like document_write (same heading-id rules, same refusals, unchanged text saves nothing). A value that cannot be placed without changing another front-matter value refuses the whole call, naming the placeholder, and nothing is saved. Works only on a text of at most ${PLACEHOLDER_TEXT_MAX_BYTES} bytes: a larger revision, or a fill that could grow the text past it (a value may bring in further placeholders), is refused with request-too-large and nothing is saved; fill more names in further calls.`,
      kind: "write",
      maxBodyBytes: MCP_BODY_BYTES,
      // A find and up to FILL_MAX_NAMES fills, each parsing the whole text in
      // this process: about 0.9 s worst case, so the highest weight (DG-144
      // security review; document_read_flattened pays 12 for about 0.65 s).
      cost: 16,
      properties: {
        documentId: uuid("Document ID of a Markdown document."),
        revisionId: uuid(
          "List the placeholders of this revision, as document_read answers it, instead of the head. Not with values.",
        ),
        values: {
          type: "object",
          description: "The value of each placeholder to fill, by name.",
          maxProperties: FILL_MAX_NAMES,
          minProperties: 1,
          propertyNames: { type: "string", pattern: PLACEHOLDER_NAME },
          additionalProperties: { type: "string", maxLength: FILL_VALUE_MAX },
        },
        etag: etagProperty,
        expectedRevisionId: expectedRevision(
          "With values: the head revision id the fill is based on.",
        ),
        summary: summaryProperty,
      },
      required: ["documentId"],
      errorExtra,
      run: async ({ actor, args, requestId, state }) => {
        const { documentId } = args;
        if (args.values === undefined) {
          if (args.etag !== undefined || args.expectedRevisionId !== undefined)
            throw new ToolArgumentError([
              "etag and expectedRevisionId go with values.",
            ]);
          const { value } = await reads.getDocument({ actor, documentId });
          requireMarkdown(value, documentId);
          const revisionId = args.revisionId ?? value.headRevisionId;
          const revision = await reads.getRevision({
            actor,
            documentId,
            revisionId,
          });
          const text = placeholderText(
            state,
            typeof revision?.yaml === "string" ? revision.yaml : "",
            "The revision text",
          );
          return {
            documentId,
            revisionId,
            ...placeholderList(await flow.placeholders(text), text),
          };
        }
        const missingArgs = ["etag", "expectedRevisionId"].filter(
          (key) => args[key] === undefined,
        );
        if (missingArgs.length || args.revisionId !== undefined)
          throw new ToolArgumentError([
            "values needs etag and expectedRevisionId (and fills that revision, not revisionId).",
          ]);
        const { value } = await reads.getDocument({ actor, documentId });
        requireMarkdown(value, documentId);
        const head = await reads.getRevision({
          actor,
          documentId,
          revisionId: args.expectedRevisionId,
        });
        const original = placeholderText(
          state,
          typeof head?.yaml === "string" ? head.yaml : "",
          "The revision text",
        );
        const known = new Set(
          (await flow.placeholders(original)).map((use) => use.name),
        );
        const unknown = Object.keys(args.values).filter(
          (name) => !known.has(name),
        );
        if (unknown.length)
          throw new ToolArgumentError(
            unknown
              .slice(0, 5)
              .map(
                (name) => `values.${name}: the revision has no {{${name}}}.`,
              ),
          );
        let text = original;
        for (const [name, fill] of Object.entries(args.values)) {
          const next = await boundedFill(flow, state, text, name, fill);
          if (typeof next !== "string")
            throw new ToolArgumentError([
              `values.${name}: the value cannot be placed in the front matter without changing another value; nothing was saved.`,
            ]);
          text = next;
        }
        return saveDocument({
          actor,
          requestId,
          state,
          args: {
            documentId,
            etag: args.etag,
            expectedRevisionId: args.expectedRevisionId,
            ...present(args, ["summary"]),
          },
          text,
          head: original,
        });
      },
    }),
    tool({
      name: "document_validate",
      whenNot: "diagram YAML; use spec_validate.",
      errors: [
        "invalid-request",
        "request-too-large",
        "not-found",
        "forbidden",
      ],
      result:
        "`{valid, checked, referencesResolved, diagnosticCount, diagnostics, meanings, information, informationCount, headingIdsAdded, headingIdsAddedCount}`",
      operation:
        "with `documentId` `getDocument`, `getRevision` and `saveRevision` as a dry run; with `folderId` `createDocument` as a dry run",
      example: {
        text: "# Notes\n",
        documentId: "00000000-0000-4000-8000-000000000016",
      },
      title: "Check document",
      description: `Check a Markdown text without saving anything. Always: the front matter and its kind fields, directives, heading ids and budgets; unfilled {{placeholders}} are listed as information, never as errors (in a text over ${PLACEHOLDER_TEXT_MAX_BYTES} bytes they are not checked, and information says so). With documentId: also checks it exactly as a save of that document would (references as you resolve them, the shared-document rule; needs the right to save it) and lists the heading ids the save would add. With folderId instead: checks it as a create there would (placement, references). Returns {valid, checked ("text", "save" or "create"), referencesResolved, diagnosticCount, diagnostics (at most ${VALIDATE_DIAGNOSTICS}, with line and column), meanings, information, headingIdsAdded}.`,
      maxBodyBytes: MCP_BODY_BYTES,
      mapError: writeError,
      // The placeholder find alone takes up to about 180 ms (FILL_MAX_NAMES).
      cost: 4,
      properties: {
        text: textProperty("The whole Markdown document."),
        documentId: uuid("Check as a save of this Markdown document."),
        folderId: uuid("Check as a new document in this folder."),
      },
      required: ["text"],
      run: async ({ actor, args, requestId }) => {
        if (args.documentId !== undefined && args.folderId !== undefined)
          throw new ToolArgumentError([
            "Give documentId or folderId, not both.",
          ]);
        checkSize(args.text);
        // The document is read, and an Image asset refused, before the
        // content engine sees the text (DG-145).
        const target =
          args.documentId === undefined
            ? undefined
            : await reads.getDocument({ actor, documentId: args.documentId });
        if (target) requireMarkdown(target.value, args.documentId);
        const size = utf8Bytes(args.text);
        const information =
          size > PLACEHOLDER_TEXT_MAX_BYTES
            ? {
                information: [
                  {
                    severity: "info",
                    code: "placeholders-not-checked",
                    message: `Placeholders were not checked: the text is ${size} bytes, and they are checked only in a text of at most ${PLACEHOLDER_TEXT_MAX_BYTES} bytes. Every other check ran.`,
                  },
                ],
                informationCount: 1,
              }
            : placeholderInformation(await flow.placeholders(args.text));
        let head;
        let check;
        if (target) {
          const { value, etag: tag } = target;
          head = await revisionText(
            actor,
            args.documentId,
            value.headRevisionId,
          );
          check = (yaml) =>
            writes.saveRevision({
              actor,
              documentId: args.documentId,
              input: {
                expectedRevisionId: value.headRevisionId,
                yaml,
                schemaVersion: "1",
                summary: "",
              },
              ifMatch: tag,
              requestId: requestId ?? randomUUID(),
              dryRun: true,
            });
        } else if (args.folderId !== undefined)
          check = (yaml) =>
            writes.createDocument({
              actor,
              input: {
                folderId: args.folderId,
                title: VALIDATE_TITLE,
                kind: DOCUMENT_KIND,
                yaml,
                schemaVersion: "1",
                dependencySelections: [],
              },
              requestId: requestId ?? randomUUID(),
              dryRun: true,
            });
        const { prepared, moved } = preparation(args.text, head);
        const { headingIdsAdded, headingIdsAddedCount } = headingIdChanges({
          prepared,
          moved,
          head,
        });
        const answer = (valid, checked, diagnostics) => ({
          valid,
          checked,
          referencesResolved: checked !== "text",
          // DG-596 (M7): the text's `:value` and `:calc` problems follow, as warnings.
          ...diagnosticSummary(
            [...diagnostics, ...markdownFormulaWarnings(prepared)],
            prepared,
            VALIDATE_DIAGNOSTICS,
          ),
          ...information,
          headingIdsAdded,
          headingIdsAddedCount,
        });
        if (!check) {
          // DG-178: decorations against the current pieces of the text's own design, then the
          // tenant's (DG-569), as a save checks them.
          // DG-323: a front matter's `design` against the tenant's published names, as a save.
          const own = inspected(prepared, {
            designSlugs:
              typeof catalog?.designSlugs === "function" &&
              prepared.includes("::decoration")
                ? await catalog.designSlugs({ actor, text: prepared })
                : undefined,
            designNames: await designNamesFor(actor, prepared),
          });
          return answer(own.valid, "text", own.diagnostics);
        }
        const checked = args.documentId !== undefined ? "save" : "create";
        try {
          const result = await check(prepared);
          const diagnostics = Array.isArray(result?.diagnostics)
            ? result.diagnostics
            : inspected(prepared, {
                designNames: await designNamesFor(actor, prepared),
              }).diagnostics;
          return answer(result?.valid !== false, checked, diagnostics);
        } catch (error) {
          if (storeCode(error) !== "invalid-content") throw error;
          const refused = refusalDiagnosis(
            error,
            prepared,
            await designNamesFor(actor, prepared),
          );
          return {
            ...answer(false, checked, []),
            diagnosticCount: refused.diagnosticCount,
            diagnostics: refused.diagnostics,
            meanings: refused.meanings,
          };
        }
      },
    }),
  ];
}

export { documentWriteTools };
