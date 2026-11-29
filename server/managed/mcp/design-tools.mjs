import { randomUUID } from "node:crypto";
import { assetKind } from "../asset-kinds.mjs";
import { designIdentity } from "../design-resolution.mjs";
import { copyError } from "../routes/copies.mjs";
import { domainError } from "../routes/domain.mjs";
import { StoreError } from "../store-errors.mjs";
import {
  MAX_TEMPLATE_LENGTH,
  parseTemplate,
  TEMPLATE_SCHEMA,
} from "../story-template.mjs";
import { MAX_THEME_LENGTH, parseTheme } from "../theme.mjs";
import { ToolArgumentError } from "./errors.mjs";
import { uuid } from "./schemas.mjs";

/**
 * DG-420 (owner decision 2026-11-22: read and write): the design tools `theme_read`,
 * `theme_write`, `story_template_read` and `story_template_write`, for administrators only.
 *
 * Who: the administrator gate decides before any argument is examined (`admin.gate`, as the
 * admin_* tools and the administration routes), so anyone else gets exactly the refusal an
 * unknown document id gets: `not-found`. The services below then decide again, each in its own
 * transaction: `document.read` for a read, `copy.create` with the design-draft rule (an
 * administrator or a design owner of the section) for a new draft, `document.write` for a save.
 * Nothing here evaluates policy.
 *
 * What a write does is what Atlas does when a person changes a design (DG-326/327): a published
 * design in the Design area is never saved over. Its write makes a private draft of it in the
 * caller's Personal area (`createDesignDraft`, audited `copy.create`; the draft's base is the
 * design's current publication) and saves the text into that draft (`saveRevision`, the
 * ordinary document save every editor uses, audited with its revision). A write naming the
 * caller's own draft saves into it. The text is checked first by the same save, run as a dry
 * run (the theme schema for a theme, the story template schema and its cross-references for a
 * story template, the theme artwork check): a text with errors is refused with its diagnostics
 * and nothing is written. The draft is then proposed with proposal_submit and approved by a
 * design owner or an administrator in Atlas, whose approval checks the version rules; no tool
 * here publishes. The frozen DG-178 design change tables are never touched.
 *
 * Stale: `expectedRevision` is the head revision id of the caller's latest read of the named
 * document. When the head moved since, the write is `conflict` and writes nothing: read again.
 *
 * Operations (schema/managed-api.v1.json): the reads `getDocument` and `getRevision`; the
 * writes those plus `createDesignDraft` and `saveRevision`.
 */

/** The two design kinds these tools serve, with each one's tool names and text limit. */
export const DESIGN_TOOL_KINDS = Object.freeze({
  theme: Object.freeze({
    read: "theme_read",
    write: "theme_write",
    noun: "theme",
    maxLength: MAX_THEME_LENGTH,
  }),
  "story-template": Object.freeze({
    read: "story_template_read",
    write: "story_template_write",
    noun: "story template",
    maxLength: MAX_TEMPLATE_LENGTH,
  }),
});

/**
 * DG-333: each design tool's reference (tool-reference.mjs), beside the
 * tools the loop below makes for both kinds.
 */
const DESIGN_REFERENCE = Object.freeze({
  theme_read: {
    whenNot: "story templates; use story_template_read.",
    errors: [
      "invalid-request",
      "not-found",
      "precondition-failed",
      "conflict",
      "session-read-only",
    ],
    result:
      "`{document, etag, kind, name, version, text, revisionId, publicationId, draft}`",
    operation: "`getDocument`, `getRevision`",
    example: { documentId: "00000000-0000-4000-8000-000000000018" },
  },
  theme_write: {
    whenNot: "story templates; use story_template_write.",
    errors: [
      "invalid-request",
      "not-found",
      "precondition-failed",
      "conflict",
      "session-read-only",
      "validation-failed",
      "locked",
    ],
    result:
      "`{draft, revision, etag, name, version, diagnosticCount, diagnostics, next}` (revision without text)",
    operation: "`getDocument`, `saveRevision`, `createDesignDraft`",
    example: {
      documentId: "00000000-0000-4000-8000-000000000018",
      expectedRevision: "00000000-0000-4000-8000-000000000003",
      text: "theme: brand\nversion: 1.1.0\n",
    },
  },
  story_template_read: {
    whenNot: "themes; use theme_read.",
    errors: [
      "invalid-request",
      "not-found",
      "precondition-failed",
      "conflict",
      "session-read-only",
    ],
    result:
      "`{document, etag, kind, name, version, text, revisionId, publicationId, draft}`",
    operation: "`getDocument`, `getRevision`",
    example: { documentId: "00000000-0000-4000-8000-000000000019" },
  },
  story_template_write: {
    whenNot: "themes; use theme_write.",
    errors: [
      "invalid-request",
      "not-found",
      "precondition-failed",
      "conflict",
      "session-read-only",
      "validation-failed",
      "locked",
    ],
    result:
      "`{draft, revision, etag, name, version, diagnosticCount, diagnostics, next}` (revision without text)",
    operation: "`getDocument`, `saveRevision`, `createDesignDraft`",
    example: {
      documentId: "00000000-0000-4000-8000-000000000019",
      expectedRevision: "00000000-0000-4000-8000-000000000003",
      text: "template: deck\nversion: 1.1.0\n",
    },
  },
});

/**
 * DG-466: `story_template_schema`, the story design's JSON Schema (2020-12): every key a story
 * template may hold, each with a one-line description. The served schema is the object
 * story_template_write's check interprets (`TEMPLATE_SCHEMA`, story-template-schema.mjs), so it
 * cannot drift from what a save accepts; the cross-reference rules the check adds on top (a
 * layout's artwork, a token, a weight or step being defined) are named in the descriptions.
 *
 * Who: any key holder, as spec_schema (`mcp.connect` only): the schema is the same static text
 * for everyone, reads no document and calls no service, so it reveals nothing about a tenant.
 * Writing a design stays story_template_write's, administrators only.
 */
export const STORY_TEMPLATE_SCHEMA_TOOL = "story_template_schema";

export function storyTemplateSchemaTool({ tool }) {
  const { schemaVersion } = assetKind("story-template");
  return tool({
    name: STORY_TEMPLATE_SCHEMA_TOOL,
    whenNot:
      "a design's current text; use story_template_read. Diagrams; use spec_schema.",
    errors: ["invalid-request"],
    result: "`{kind, schemaVersion, schema}`: the story template JSON Schema",
    operation: "static, no service",
    example: {},
    title: "Story template schema",
    description:
      "The story template (story design) JSON Schema: every key a story template may hold, " +
      "each with a one-line description: panels, outlines, looks, region weights and the rest. " +
      "It is the schema story_template_write checks a text against, so read it before drafting " +
      "or changing a design. Some rules sit beside it, named in the descriptions: a name a key " +
      "uses (a token, a layout, a weight, a type-scale or spacing step, an artwork id) must be " +
      "defined in the same design. Any key holder may read it; writing a design is for " +
      "administrators.",
    authoringCapabilities: [
      { category: "schema", id: "story-template", version: schemaVersion },
    ],
    run: () => ({
      kind: "story-template",
      schemaVersion,
      schema: TEMPLATE_SCHEMA,
    }),
  });
}

/** The diagnostics a refused write carries, at most this many. */
export const DESIGN_DIAGNOSTICS = 20;

const storeCode = (error) =>
  error?.name === "StoreError" ? error.code : undefined;

const withoutYaml = ({ yaml: _yaml, ...revision }) => revision;

/** A save's diagnostics as `{code, severity, path, message}`, at most DESIGN_DIAGNOSTICS. */
function diagnosticsOf(list) {
  const all = Array.isArray(list) ? list : [];
  return {
    diagnosticCount: all.length,
    diagnostics: all.slice(0, DESIGN_DIAGNOSTICS).map((d) => ({
      code: typeof d?.code === "string" ? d.code : "invalid",
      severity: d?.severity === "warning" ? "warning" : "error",
      path: typeof d?.path === "string" ? d.path : "",
      message: typeof d?.message === "string" ? d.message : "",
    })),
  };
}

/**
 * The text's own diagnostics, as the save's content check finds them (content-compatibility.mjs:
 * the theme or story template schema and its cross-references, stage `template`). A shared
 * document's refused save carries only its dependency diagnostics (the artwork check among
 * them), so a refusal adds these, as document_write's does.
 */
function ownDiagnostics(kind, text) {
  const { diagnostics } =
    kind === "theme" ? parseTheme(text) : parseTemplate(text);
  return diagnostics.map((d) => ({
    stage: "template",
    code: d.code,
    severity: "error",
    path: d.path ?? "",
    message: d.message,
  }));
}

/** `carried` then `own`, each problem once. */
function merged(carried, own) {
  const seen = new Set();
  return [...(Array.isArray(carried) ? carried : []), ...own].filter((d) => {
    const key = JSON.stringify([d?.code, d?.path, d?.message]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const errorsIn = (list) =>
  (Array.isArray(list) ? list : []).filter((d) => d?.severity !== "warning");

/** The text of a revision as this person reads it, or undefined when it is not found. */
async function revisionText(reads, actor, documentId, revisionId) {
  if (typeof revisionId !== "string") return undefined;
  try {
    const revision = await reads.getRevision({ actor, documentId, revisionId });
    return typeof revision?.yaml === "string" ? revision.yaml : undefined;
  } catch (error) {
    if (storeCode(error) === "not-found") return undefined;
    throw error;
  }
}

/**
 * The tools, or none without the administration, read, write and copy adapters a hosted
 * composition gives them (as every tool family here, by the adapter's presence). `tool` is
 * tools.mjs's definition helper; `writeBodyBytes` bounds a write's whole request (the document
 * save's limit).
 */
export function designTools({
  tool,
  admin,
  reads,
  writes,
  copies,
  proposals,
  writeBodyBytes,
}) {
  if (!admin || !reads || !writes || !copies) return [];
  const gate = ({ actor }) => admin.gate({ actor });

  /** The document as this person reads it; another kind is not-found, as an unknown id. */
  async function designDocument(actor, documentId, kind) {
    const found = await reads.getDocument({ actor, documentId });
    if (found?.value?.kind !== kind) throw new StoreError("not-found");
    return found;
  }

  /**
   * The live text of a published design: its current publication's snapshot. An approved
   * draft publishes the draft's revision, so the design's own head keeps the text it had
   * before; reading the head would hand back a superseded version. Undefined without one.
   */
  async function publishedText(actor, documentId) {
    if (typeof proposals?.getPublishedDocument !== "function") return undefined;
    try {
      const published = await proposals.getPublishedDocument({
        actor,
        documentId,
      });
      const yaml = (published?.value ?? published)?.snapshot?.root?.yaml;
      return typeof yaml === "string" ? yaml : undefined;
    } catch (error) {
      // A publication this person may not read is the head's text, as before (a read error).
      if (error?.code === "not-found") return undefined;
      throw error;
    }
  }

  /** Whether `document` is the caller's own private draft (else a design to draft from). */
  const ownDraft = (actor, document) =>
    document.visibility === "private" && document.ownerId === actor.id;

  /**
   * The ordinary save of `text` into `documentId` as the person, at `expectedRevisionId`
   * under `etag`; `dryRun` checks it and writes nothing.
   */
  const save = ({ actor, documentId, kind, etag, input, requestId, dryRun }) =>
    writes.saveRevision({
      actor,
      documentId,
      input: {
        schemaVersion: assetKind(kind).schemaVersion,
        summary: "",
        ...input,
      },
      ifMatch: etag,
      requestId: requestId ?? randomUUID(),
      ...(dryRun ? { dryRun: true } : {}),
    });

  /**
   * The dry run of the save: a text with errors refuses the write with its diagnostics
   * (`state.diagnosis`) before anything is written. A shared document's dry run refuses
   * invalid text itself (`invalid-content`); a private draft's answers `valid: false`.
   */
  async function checked({ state, ...attempt }) {
    let result;
    try {
      result = await save({ ...attempt, dryRun: true });
    } catch (error) {
      if (storeCode(error) === "invalid-content")
        state.diagnosis = {
          valid: false,
          ...diagnosticsOf(
            merged(
              error?.diagnostics,
              ownDiagnostics(attempt.kind, attempt.input.yaml),
            ),
          ),
        };
      throw error;
    }
    const found = Array.isArray(result?.diagnostics)
      ? result.diagnostics
      : Array.isArray(result?.value?.diagnostics)
        ? result.value.diagnostics
        : [];
    if (result?.valid === false || errorsIn(found).length) {
      state.diagnosis = { valid: false, ...diagnosticsOf(found) };
      throw new StoreError("invalid-content");
    }
    return diagnosticsOf(found);
  }

  const tools = [];
  for (const [kind, names] of Object.entries(DESIGN_TOOL_KINDS)) {
    const { noun } = names;
    tools.push(
      tool({
        name: names.read,
        ...DESIGN_REFERENCE[names.read],
        title: `Read ${noun}`,
        description: `Administrators only (anyone else gets not-found, as for an unknown id): a ${noun} (kind "${kind}") with its whole YAML text: a published one in the Design area, or your own draft of one. Returns {document, etag, kind, name, version, text, revisionId, publicationId, draft}: text is the live one: the current publication's for a published ${noun} (an approved change publishes its draft's revision), else the head revision's; revisionId is the document's head (pass it to ${names.write}), publicationId the current publication (null before the first), name and version what the text declares (null unless it is a valid ${noun}), draft true for your own private draft. Give revisionId to ${names.write} as expectedRevision. Find a ${noun} with library_list (query: its title)${kind === "story-template" ? " or story (verb contract) (template: its name; the answer's documentId)" : ""}. A document of another kind is not-found.${kind === "story-template" ? ` Every key a ${noun} may hold, each described: ${STORY_TEMPLATE_SCHEMA_TOOL}.` : ""}`,
        properties: { documentId: uuid(`The ${noun}'s document ID.`) },
        required: ["documentId"],
        gate,
        mapError: domainError,
        run: async ({ actor, args }) => {
          const { value, etag } = await designDocument(
            actor,
            args.documentId,
            kind,
          );
          const live =
            !ownDraft(actor, value) && typeof value.publicationId === "string"
              ? await publishedText(actor, value.id)
              : undefined;
          const text =
            live ??
            (await revisionText(
              reads,
              actor,
              value.id,
              value.headRevisionId,
            )) ??
            null;
          const identity = text === null ? null : designIdentity(kind, text);
          return {
            document: value,
            etag,
            kind,
            name: identity?.name ?? null,
            version: identity?.version ?? null,
            text,
            revisionId: value.headRevisionId ?? null,
            publicationId: value.publicationId ?? null,
            draft: ownDraft(actor, value),
          };
        },
      }),
      tool({
        name: names.write,
        ...DESIGN_REFERENCE[names.write],
        title: `Change ${noun}`,
        description: `Administrators only (anyone else gets not-found, as for an unknown id): save a new text of a ${noun} (kind "${kind}") the way Atlas does. For a published ${noun} in the Design area it makes your private draft of it in your Personal area (based on its current publication) and saves the text there; the published ${noun} does not change. For your own draft (draft: true in ${names.read}) it saves into that draft. expectedRevision is the revisionId of your latest ${names.read} of documentId: when someone saved since, it is conflict and nothing is written, so read again. The text is the whole YAML (at most ${names.maxLength.toLocaleString("en-US")} characters), checked as Atlas checks a ${noun} save first${kind === "story-template" ? ` (the keys it may hold, each described: ${STORY_TEMPLATE_SCHEMA_TOOL})` : ""}: with errors it is refused (validation-failed) with {valid: false, diagnosticCount, diagnostics} and nothing is written. Raise its version: approval refuses one not above the current. Returns {draft: {documentId, created, basePublicationId, sourceVersion, currentVersion}, revision (without text), etag, name, version, diagnosticCount, diagnostics, next}. Then propose it with proposal_submit (targetDocumentId: the published ${noun}, submittedDocumentId: draft.documentId, submittedRevisionId: revision.id, expectedPublicationId: draft.basePublicationId); a design owner or an administrator approves it in Atlas. If the draft was made but its save failed, the error carries draft: write to draft.documentId next time.`,
        kind: "write",
        maxBodyBytes: writeBodyBytes,
        properties: {
          documentId: uuid(
            `The ${noun}'s document ID: a published ${noun}, or your own draft of one.`,
          ),
          expectedRevision: uuid(
            `The revisionId of your latest ${names.read} of documentId.`,
          ),
          text: {
            type: "string",
            minLength: 1,
            maxLength: names.maxLength,
            description: `The ${noun}'s whole YAML text.`,
          },
          summary: {
            type: "string",
            maxLength: 500,
            description: "What changed, shown in history (default empty).",
          },
        },
        required: ["documentId", "expectedRevision", "text"],
        gate,
        mapError: copyError,
        errorExtra: (state) => ({
          ...(state.diagnosis ?? {}),
          ...(state.draft ? { draft: state.draft } : {}),
        }),
        run: async ({ actor, args, requestId, state }) => {
          const found = await designDocument(actor, args.documentId, kind);
          const document = found.value;
          // Stale before anything else: the head this write is based on moved.
          if (document.headRevisionId !== args.expectedRevision)
            throw new StoreError("conflict");
          const summary = args.summary ?? "";
          let draft, target;
          if (ownDraft(actor, document)) {
            target = { documentId: document.id, etag: found.etag };
            draft = {
              documentId: document.id,
              created: false,
              basePublicationId: null,
              sourceVersion: null,
              currentVersion: null,
            };
            await checked({
              actor,
              kind,
              state,
              documentId: document.id,
              etag: found.etag,
              input: {
                expectedRevisionId: args.expectedRevision,
                yaml: args.text,
                summary,
              },
            });
          } else {
            if (typeof document.publicationId !== "string")
              throw new ToolArgumentError([
                `documentId: this ${noun} has no published version to draft from; change it in Atlas.`,
              ]);
            // The same check the draft's save makes, on the design itself: nothing is written.
            await checked({
              actor,
              kind,
              state,
              documentId: document.id,
              etag: found.etag,
              input: {
                expectedRevisionId: args.expectedRevision,
                yaml: args.text,
                summary,
              },
            });
            const { value: made } = await copies.createDesignDraft({
              actor,
              input: { sourcePublicationId: document.publicationId },
              requestId,
            });
            draft = {
              documentId: made.documentId,
              created: true,
              basePublicationId: made.basePublicationId ?? null,
              sourceVersion: made.sourceVersion ?? null,
              currentVersion: made.currentVersion ?? null,
            };
            state.draft = draft;
            const fresh = await reads.getDocument({
              actor,
              documentId: made.documentId,
            });
            target = {
              documentId: made.documentId,
              etag: fresh.etag,
              head: fresh.value?.headRevisionId,
            };
          }
          // As the design editor saves a draft: the draft keeps the base its creation gave it.
          const saved = await save({
            actor,
            kind,
            requestId,
            documentId: target.documentId,
            etag: target.etag,
            input: {
              expectedRevisionId: target.head ?? args.expectedRevision,
              yaml: args.text,
              summary,
            },
          });
          const identity = designIdentity(kind, args.text);
          const revision = withoutYaml(saved?.value ?? {});
          const { diagnostics, ...rest } = revision;
          return {
            draft,
            revision: rest,
            etag: saved?.etag,
            name: identity?.name ?? null,
            version: identity?.version ?? null,
            ...diagnosticsOf(diagnostics),
            next: `Propose it with proposal_submit: targetDocumentId ${draft.created ? document.id : "the published " + noun + " (none for a new theme: targetFolderId Design › Themes, in Atlas)"}, submittedDocumentId ${target.documentId}, submittedRevisionId ${rest.id ?? "revision.id"}, expectedPublicationId ${draft.created ? draft.basePublicationId : "the published " + noun + "'s publicationId"}. A design owner or an administrator approves it in Atlas.`,
          };
        },
      }),
    );
  }
  return tools;
}
