import { randomUUID } from "node:crypto";
import { assetKind } from "../asset-kinds.mjs";
import { designDraftText } from "../design-draft-text.mjs";
import { MAX_PACKAGE_LENGTH, parsePackage } from "../design-packages.mjs";
import { designIdentity } from "../design-resolution.mjs";
import {
  MAX_DOCUMENT_DESIGN_LENGTH,
  parseDocumentDesign,
} from "../document-design.mjs";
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
 * DG-546: the kinds design (verb write) changes, each with its noun and text limit:
 * theme_write's and story_template_write's two, the document design and (DG-547) the theme
 * package.
 */
export const DESIGN_WRITE_KINDS = Object.freeze({
  theme: Object.freeze({ noun: "theme", maxLength: MAX_THEME_LENGTH }),
  "story-template": Object.freeze({
    noun: "story template",
    maxLength: MAX_TEMPLATE_LENGTH,
  }),
  "document-design": Object.freeze({
    noun: "document design",
    maxLength: MAX_DOCUMENT_DESIGN_LENGTH,
  }),
  "design-package": Object.freeze({
    noun: "theme package",
    maxLength: MAX_PACKAGE_LENGTH,
  }),
});

/** The name and version `text` declares as a `kind`, or null. */
function identityOf(kind, text) {
  if (kind !== "design-package") return designIdentity(kind, text);
  const { manifest } = parsePackage(text);
  return manifest
    ? { name: manifest.package, version: manifest.version }
    : null;
}

/**
 * DG-546: whether `document` is the caller's own draft, written in place: a private draft
 * (a copy of a published design) or a document the caller owns that was never published
 * (a new theme or an independent document design, which lands shared in the caller's
 * Personal area so that it can be proposed into its Design section). A published design,
 * even one the caller owns, is drafted from instead.
 */
export const isOwnDraft = (actor, document) =>
  typeof actor?.id === "string" &&
  document?.ownerId === actor.id &&
  (document.visibility === "private" ||
    typeof document.publicationId !== "string");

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
    whenNot:
      "a section design owner's write, or a document design; use design (verb write).",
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
      "`{kind, draft, revision, etag, name, version, diagnosticCount, diagnostics, next}` (revision without text)",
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
    whenNot:
      "a section design owner's write, or a document design; use design (verb write).",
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
      "`{kind, draft, revision, etag, name, version, diagnosticCount, diagnostics, next}` (revision without text)",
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
    kind === "theme"
      ? parseTheme(text)
      : kind === "document-design"
        ? parseDocumentDesign(text)
        : kind === "design-package"
          ? parsePackage(text)
          : parseTemplate(text);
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
 * DG-546: the write every design write tool shares (design verb write, theme_write and
 * story_template_write), over the read, write and copy adapters. Nothing here authorizes:
 * the read decides who sees the design, the save decides who changes a draft (the author of a
 * private draft, a contributor of a shared one), and the design-draft rule decides who drafts
 * from a published design (an administrator or a design owner of its section).
 *
 * `write({actor, args, requestId, state, kind})`: `kind` fixes the design kind (an alias
 * tool); without it any of DESIGN_WRITE_KINDS is taken and every other kind is not-found, as
 * an unknown id. `args.dryRun` checks the text as the save would and stores nothing.
 *
 * DG-547: a design in a theme package is proposed with its package. Its draft is the person's
 * member draft inside their package draft (createDesignDraft opens both), `packageBump`
 * (`design.packageBump`) says what the package draft would publish and the version it needs,
 * and `next` proposes the package draft, never the member.
 */
export function designWriter({ reads, writes, copies, proposals, design }) {
  /** The document as this person reads it; another kind is not-found, as an unknown id. */
  async function designDocument(actor, documentId, kind) {
    const found = await reads.getDocument({ actor, documentId });
    const actual = found?.value?.kind;
    if (kind === undefined ? !DESIGN_WRITE_KINDS[actual] : actual !== kind)
      throw new StoreError("not-found");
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
   * The dry run of the save, as `{valid, diagnosticCount, diagnostics}`. A shared document's
   * dry run refuses invalid text itself (`invalid-content`, its diagnostics plus the text's
   * own); a private draft's answers `valid: false`. Any other refusal is thrown.
   */
  async function diagnosed(attempt) {
    let result;
    try {
      result = await save({ ...attempt, dryRun: true });
    } catch (error) {
      if (storeCode(error) !== "invalid-content") throw error;
      return {
        valid: false,
        ...diagnosticsOf(
          merged(
            error?.diagnostics,
            ownDiagnostics(attempt.kind, attempt.input.yaml),
          ),
        ),
      };
    }
    const found = Array.isArray(result?.diagnostics)
      ? result.diagnostics
      : Array.isArray(result?.value?.diagnostics)
        ? result.value.diagnostics
        : [];
    return {
      valid: !(result?.valid === false || errorsIn(found).length),
      ...diagnosticsOf(found),
    };
  }

  /**
   * The dry run as a gate: a text with errors refuses the write with its diagnostics
   * (`state.diagnosis`) before anything is written.
   */
  async function checked({ state, ...attempt }) {
    const diagnosis = await diagnosed(attempt);
    if (!diagnosis.valid) {
      state.diagnosis = diagnosis;
      throw new StoreError("invalid-content");
    }
    return diagnosis;
  }

  /**
   * DG-547: what the package draft around `documentId` would publish with `text` in it, or null
   * for a draft that is in none.
   */
  const bumpOf = async (actor, documentId, text) =>
    typeof design?.packageBump === "function"
      ? await design.packageBump({ actor, documentId, text })
      : null;

  /**
   * DG-547: refuses to write over a package or member draft the person already had open, unless
   * it still holds the published text. `fresh` is that draft as read.
   */
  async function refuseChangedDraft({ actor, document, fresh, text, noun }) {
    const [published, held] = await Promise.all([
      publishedText(actor, document.id),
      revisionText(reads, actor, fresh.value.id, fresh.value.headRevisionId),
    ]);
    if (held === text || held === designDraftText(published ?? "").text) return;
    throw new ToolArgumentError([
      `documentId: you already have an open draft of this ${noun} with other changes (documentId ${fresh.value.id}). Read that draft (design, verb read) and write to it instead; nothing was written.`,
    ]);
  }

  async function write({ actor, args, requestId, state, kind }) {
    const found = await designDocument(actor, args.documentId, kind);
    const document = found.value;
    const designKind = document.kind;
    const { noun } = DESIGN_WRITE_KINDS[designKind];
    // Stale before anything else: the head this write is based on moved.
    if (document.headRevisionId !== args.expectedRevision)
      throw new StoreError("conflict");
    const own = isOwnDraft(actor, document);
    if (!own && typeof document.publicationId !== "string")
      throw new ToolArgumentError([
        `documentId: this ${noun} has no published version to draft from; change it in Atlas.`,
      ]);
    const summary = args.summary ?? "";
    // The check runs on the named document itself: the draft's own save, or, for a published
    // design, the same check its draft's save makes. Nothing is written.
    const attempt = {
      actor,
      kind: designKind,
      documentId: document.id,
      etag: found.etag,
      input: {
        expectedRevisionId: args.expectedRevision,
        yaml: args.text,
        summary,
      },
    };
    const identity = identityOf(designKind, args.text);
    if (args.dryRun === true) {
      const diagnosis = await diagnosed(attempt);
      const bump =
        own && diagnosis.valid
          ? await bumpOf(actor, document.id, args.text)
          : null;
      return {
        dryRun: true,
        kind: designKind,
        ...diagnosis,
        name: identity?.name ?? null,
        version: identity?.version ?? null,
        ...(bump ? { packageBump: bump } : {}),
        next: !diagnosis.valid
          ? "Nothing was stored. Fix the diagnostics and check again."
          : `Nothing was stored. Write it again without dryRun to save it.${versionAdvice(bump)}`,
      };
    }
    let draft, target, bump;
    if (own) {
      target = { documentId: document.id, etag: found.etag };
      draft = {
        documentId: document.id,
        created: false,
        basePublicationId: null,
        sourceVersion: null,
        currentVersion: null,
      };
      await checked({ state, ...attempt });
      // Before the save: a failed read of the package never hides a stored revision.
      bump = await bumpOf(actor, document.id, args.text);
    } else {
      await checked({ state, ...attempt });
      const { value: made, existing } = await copies.createDesignDraft({
        actor,
        input: { sourcePublicationId: document.publicationId },
        requestId,
      });
      draft = {
        documentId: made.documentId,
        created: existing !== true,
        basePublicationId: made.basePublicationId ?? null,
        sourceVersion: made.sourceVersion ?? null,
        currentVersion: made.currentVersion ?? null,
        ...(made.packageDraftId ? { packageDraftId: made.packageDraftId } : {}),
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
      if (existing === true)
        await refuseChangedDraft({
          actor,
          document,
          fresh,
          text: args.text,
          noun,
        });
      bump = await bumpOf(actor, made.documentId, args.text);
    }
    // As the design editor saves a draft: the draft keeps the base its creation gave it.
    const saved = await save({
      actor,
      kind: designKind,
      requestId,
      documentId: target.documentId,
      etag: target.etag,
      input: {
        expectedRevisionId: target.head ?? args.expectedRevision,
        yaml: args.text,
        summary,
      },
    });
    const revision = withoutYaml(saved?.value ?? {});
    const { diagnostics, ...rest } = revision;
    const revisionId = rest.id ?? "revision.id";
    // A draft of a published design goes back to it; a never-published draft of the
    // caller's own (a new or copied design) goes into its Design section.
    const next = bump
      ? proposePackage(
          bump,
          designKind === "design-package"
            ? revisionId
            : bump.packageDraftRevisionId,
        )
      : !own || typeof document.publicationId === "string"
        ? `Propose it with proposal_submit: targetDocumentId ${own ? `the published ${noun}` : document.id}, submittedDocumentId ${target.documentId}, submittedRevisionId ${revisionId}, expectedPublicationId ${own ? `the published ${noun}'s publicationId` : draft.basePublicationId}.`
        : `Propose it with proposal_submit: targetFolderId its Design section (design verb area), submittedDocumentId ${target.documentId}, submittedRevisionId ${revisionId}, expectedPublicationId null.`;
    return {
      kind: designKind,
      draft,
      revision: rest,
      etag: saved?.etag,
      name: identity?.name ?? null,
      version: identity?.version ?? null,
      ...diagnosticsOf(diagnostics),
      ...(bump ? { packageBump: bump } : {}),
      next: `${next} A design owner or an administrator approves it in Atlas.`,
    };
  }

  /**
   * The design with its whole live text, as theme_read answers it: the current publication's
   * text for a published design, else the head revision's (the caller's own draft).
   */
  async function read({ actor, documentId, kind }) {
    const { value, etag } = await designDocument(actor, documentId, kind);
    const own = isOwnDraft(actor, value);
    const live =
      !own && typeof value.publicationId === "string"
        ? await publishedText(actor, value.id)
        : undefined;
    const text =
      live ??
      (await revisionText(reads, actor, value.id, value.headRevisionId)) ??
      null;
    const identity = text === null ? null : identityOf(value.kind, text);
    return {
      document: value,
      etag,
      kind: value.kind,
      name: identity?.name ?? null,
      version: identity?.version ?? null,
      text,
      revisionId: value.headRevisionId ?? null,
      publicationId: value.publicationId ?? null,
      draft: own,
    };
  }

  return { read, write };
}

/** DG-547: the version to set in the package draft first, or nothing. */
const versionAdvice = (bump) =>
  !bump || bump.ok
    ? ""
    : ` The theme package cannot be proposed like this yet: ${bump.problems.join(" ")} Its version is set in the package draft (documentId ${bump.packageDraftId}).`;

/**
 * DG-547: how to propose the package draft `bump` is about, at its revision `revisionId`. A
 * package that is not published yet (DG-548) goes into Design › Themes instead of back to one.
 */
const proposePackage = (bump, revisionId) =>
  `Propose the theme package, which holds this change, with proposal_submit: ${
    bump.packageId
      ? `targetDocumentId ${bump.packageId}`
      : "targetFolderId Design › Themes (design verb area)"
  }, submittedDocumentId ${bump.packageDraftId}, submittedRevisionId ${revisionId}, expectedPublicationId ${bump.expectedPublicationId ?? "null"}.${versionAdvice(bump)}`;

/** What a failed write carries besides its code: the diagnostics and a draft already made. */
export const designWriteExtra = (state) => ({
  ...(state.diagnosis ?? {}),
  ...(state.draft ? { draft: state.draft } : {}),
});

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
  design,
  writeBodyBytes,
}) {
  if (!admin || !reads || !writes || !copies) return [];
  const gate = ({ actor }) => admin.gate({ actor });
  const writer = designWriter({ reads, writes, copies, proposals, design });

  const tools = [];
  for (const [kind, names] of Object.entries(DESIGN_TOOL_KINDS)) {
    const { noun } = names;
    tools.push(
      tool({
        name: names.read,
        ...DESIGN_REFERENCE[names.read],
        title: `Read ${noun}`,
        description: `Administrators only (anyone else gets not-found, as for an unknown id): a ${noun} (kind "${kind}") with its whole YAML text: a published one in the Design area, or your own draft of one. Returns {document, etag, kind, name, version, text, revisionId, publicationId, draft}: text is the live one: the current publication's for a published ${noun} (an approved change publishes its draft's revision), else the head revision's; revisionId is the document's head (pass it to ${names.write}), publicationId the current publication (null before the first), name and version what the text declares (null unless it is a valid ${noun}), draft true for your own draft. Give revisionId to ${names.write} as expectedRevision. Find a ${noun} with find (kind ${kind})${kind === "story-template" ? " or story (verb contract) (template: its name; the answer's documentId)" : ""}. A document of another kind is not-found.${kind === "story-template" ? ` Every key a ${noun} may hold, each described: ${STORY_TEMPLATE_SCHEMA_TOOL}.` : ""}`,
        properties: { documentId: uuid(`The ${noun}'s document ID.`) },
        required: ["documentId"],
        gate,
        mapError: domainError,
        run: ({ actor, args }) =>
          writer.read({ actor, documentId: args.documentId, kind }),
      }),
      tool({
        name: names.write,
        ...DESIGN_REFERENCE[names.write],
        title: `Change ${noun}`,
        description: `Use design (verb write), which section design owners may call too. Kept as an alias, administrators only (anyone else gets not-found, as for an unknown id): save a new text of a ${noun} (kind "${kind}") the way Atlas does. A published ${noun} gets your draft of it in your Personal area, with the text saved there; your own draft (draft: true in ${names.read}) is saved in place. expectedRevision is the revisionId of your latest ${names.read}; when someone saved since, it is conflict. The whole YAML (at most ${names.maxLength.toLocaleString("en-US")} characters) is checked first${kind === "story-template" ? ` (${STORY_TEMPLATE_SCHEMA_TOOL})` : ""}: with errors it is validation-failed with {valid: false, diagnosticCount, diagnostics} and nothing is written. A ${noun} in a theme package is proposed with its package: Atlas sets its own version, you set the package's (packageBump). Any other: raise its version, approval refuses one not above the current. Returns {kind, draft: {documentId, created, basePublicationId, sourceVersion, currentVersion, packageDraftId}, revision (without text), etag, name, version, diagnosticCount, diagnostics, packageBump, next}; next says how to propose it with proposal_submit. If the draft was made but its save failed, the error carries draft.`,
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
        errorExtra: designWriteExtra,
        run: ({ actor, args, requestId, state }) =>
          writer.write({ actor, args, requestId, state, kind }),
      }),
    );
  }
  return tools;
}
