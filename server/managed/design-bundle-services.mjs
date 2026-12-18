/**
 * DG-551 (RS-41 build plan, bulk upload): a whole theme package in and out as one bundle
 * (design-bundle.mjs).
 *
 * Import fills the person's own draft of the package, never a published design:
 * - the package is found by its name: the published one (their open draft of its current version,
 *   else a new draft of it), else their own draft of a package that was never published, else a
 *   new package draft;
 * - each bundled design goes into their member draft in it. One that is already what the bundle
 *   says, but for its version, is left alone, so the same bundle again writes nothing;
 * - a design the package names and the bundle leaves out stays as it is on the server; their
 *   other member drafts are reported (`leftOut`), never deleted.
 * The rights are those of the single steps (content-services.mjs `designDrafts`): the package
 * needs a right on one of its sections, each changed or new design on its own.
 *
 * Everything is written in one transaction, or nothing. What to write is planned in a read, the
 * copies and creates it needs are prepared outside the transaction (as every save is), and the
 * plan is made again under the package lock: when it differs, the import starts over.
 *
 * Export reads a published package, or the person's own package draft with their member drafts,
 * and answers the bundle's text and the pictures it names.
 */
import { createServiceContext, commandAudit } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";
import { requireUuid } from "./facts.mjs";
import { compareVersions } from "../../src/spec/semver.mjs";
import {
  bundledName,
  bundleFiles,
  bundleLeftBehind,
  bundlePictures,
  designBundleText,
  MAX_BUNDLE_FILES,
  MAX_DESIGN_BUNDLE_BYTES,
  parseDesignBundle,
  statedIdentity,
} from "./design-bundle.mjs";
import { ownDiagnostics } from "./design-diagnostics.mjs";
import { designDraftText } from "./design-draft-text.mjs";
import {
  isOwnPackageDraft,
  packageMembers,
  parsePackage,
  sameExceptVersion,
  withDesignVersion,
  withMemberVersions,
} from "./design-packages.mjs";
import { loadDesignEntries } from "./design-resolution.mjs";
import { titleOf } from "./design-start.mjs";
import { isNewDesign, memberDraftTexts } from "./package-plan.mjs";
import { MAX_DESIGN_BATCH } from "./repositories/design-records.mjs";
import { namespaceChanged } from "./source-selection.mjs";
import { uploadRefusal } from "./theme-artwork-services.mjs";

/** How often an import starts over because something changed between its plan and its commit. */
const ATTEMPTS = 3;
/** The most hashes one `themeArtwork.known` call takes (repositories/theme-artwork.mjs). */
const KNOWN_BATCH = 256;
/** The most sentences one refusal carries. */
const MAX_REASONS = 20;
const REVISION_KIND = "mcp";

const keyOf = (kind, name) => `${kind}\u0000${name}`;
const refusedAs = (lead) => (reasons) =>
  Object.assign(new StoreError("template-version-refused"), {
    lead,
    reasons: reasons.slice(0, MAX_REASONS),
  });
const refused = refusedAs("Nothing was imported.");
const notExported = refusedAs("This theme package was not exported.");
/** The plan changed between its read and the commit; the import starts over. */
class PlanChanged extends StoreError {
  constructor() {
    super("conflict");
  }
}

/**
 * The pictures and (DG-549) font files of `hashes` the tenant holds: a Map of hash to
 * `{ mediaType, byteLength }`. A theme names a hash as one or the other; the stores share none.
 */
export async function heldPictures(tx, { tenantId, hashes }) {
  if (!tx.themeArtwork) throw new StoreError("unavailable");
  const held = new Map();
  for (let at = 0; at < hashes.length; at += KNOWN_BATCH) {
    const batch = hashes.slice(at, at + KNOWN_BATCH);
    for (const [hash, picture] of await tx.themeArtwork.known({
      tenantId,
      hashes: batch,
    }))
      held.set(hash, picture);
    const fonts = tx.themeFonts
      ? await tx.themeFonts.known({
          tenantId,
          hashes: batch.filter((hash) => !held.has(hash)),
        })
      : new Map();
    for (const [hash, font] of fonts)
      held.set(hash, {
        mediaType: font.mediaType,
        byteLength: font.byteLength,
      });
  }
  return held;
}

/** `content` is the content services (`designDrafts`, `preparedCommands`) of the same config. */
export function createDesignBundleServices(config) {
  const c = createServiceContext(config),
    { store, settings } = c,
    tenantId = settings.tenantId,
    { designDrafts: drafts, preparedCommands: commands } = config.content;

  /**
   * The person's own draft of a package named `name` that was never published, its document id,
   * or null. A draft of a published package keeps its source, so renaming one makes no new one.
   */
  async function ownNewPackage(tx, actor, name) {
    const rows = (
      await tx.designRecords.followerCandidates({
        kind: "design-package",
        limit: MAX_DESIGN_BATCH,
      })
    ).filter((row) => row.ownerId === actor.id && !row.publicationId);
    const texts = await tx.designRecords.revisionTexts(
      rows.map((row) => row.headRevisionId),
    );
    for (const row of rows) {
      const { manifest } = parsePackage(texts.get(row.headRevisionId) ?? "");
      if (manifest?.package !== name) continue;
      const document = await tx.documents.get(row.documentId);
      if (!document?.lineage && isOwnPackageDraft(document, actor.id))
        return row.documentId;
    }
    return null;
  }

  async function headText(tx, documentId) {
    const { headRevisionId } = await tx.documents.get(documentId);
    return (
      (await tx.designRecords.revisionTexts([headRevisionId])).get(
        headRevisionId,
      ) ?? ""
    );
  }

  /** Where the bundle goes: the published package and the person's open draft of it, if any. */
  async function target(tx, actor, state, { name, designs }) {
    const release =
      designs.packages.find((p) => p.current && p.name === name) ?? null;
    if (!release) {
      const draftId = await ownNewPackage(tx, actor, name);
      if (!draftId) {
        await drafts.designSectionsAllowed(tx, actor, state, [
          "design-package",
        ]);
        await drafts.designNameFree(tx, "design-package", name);
      }
      return { release: null, draftId };
    }
    const document = await drafts.draftablePackage(
      tx,
      actor,
      state,
      release.documentId,
    );
    const [draftId = null] = await tx.designRecords.packageDraftsOf({
      packageDocumentId: document.id,
      ownerId: actor.id,
      basePublicationId: document.publicationId,
    });
    return { release, draftId };
  }

  /** Whether the person may change published design `documentId`, whose section decides. */
  async function mayChange(tx, actor, state, documentId) {
    const facts = await drafts.authorized(tx, actor, state, "document.read", {
      kind: "document",
      id: documentId,
    });
    return drafts.mayDraftIn(
      tx,
      actor,
      state,
      facts.documents[documentId].folderId,
    );
  }

  /**
   * What importing `bundle` writes, read only: `{ release, draftId, packageText, steps, leftOut,
   * opens, signature }`. A step is `{ design, change, action, documentId?, entry? }`: `action`
   * `keep`, `save` (an open draft), `copy` (a draft of the published design first) or `create`.
   * `packageText` is the package draft's new text, or null when it stays.
   */
  async function plan(tx, actor, state, bundle) {
    const { manifest, text } = bundle.package;
    const designs = await loadDesignEntries(tx, tenantId);
    const { release, draftId } = await target(tx, actor, state, {
      name: manifest.package,
      designs,
    });
    const published = new Map(
      [...designs.current.values()].map((e) => [keyOf(e.kind, e.name), e]),
    );
    const open = draftId ? await memberDraftTexts(tx, draftId) : [];
    const openRows = draftId
      ? await tx.designRecords.packageDraftMembers(draftId)
      : [];
    const started = new Map(
      open
        .filter(isNewDesign)
        .map((d) => [keyOf(d.kind, statedIdentity(d.kind, d.text)?.name), d]),
    );
    const reasons = [];
    const bundled = new Set(bundle.designs.map((d) => keyOf(d.kind, d.name)));
    const missing = packageMembers(manifest).filter((m) => {
      const key = keyOf(m.kind, m.name);
      return !bundled.has(key) && !published.has(key) && !started.has(key);
    });
    if (missing.length)
      reasons.push(
        `The package names ${missing.map(bundledName).join(", ")}, but the bundle does not have ${missing.length === 1 ? "it" : "them"} and neither does Atlas. Add ${missing.length === 1 ? "it" : "them"} to the bundle's designs.`,
      );
    const memberships = await tx.designRecords.packageMemberships(
      bundle.designs.flatMap(
        (d) => published.get(keyOf(d.kind, d.name))?.documentId ?? [],
      ),
    );
    const texts = await tx.designRecords.revisionTexts(
      bundle.designs.flatMap(
        (d) => published.get(keyOf(d.kind, d.name))?.revisionId ?? [],
      ),
    );
    const steps = [];
    const used = new Set();
    for (const design of bundle.designs) {
      const key = keyOf(design.kind, design.name);
      const entry = published.get(key) ?? null;
      const draft = entry
        ? open.find((d) => d.memberDocumentId === entry.documentId)
        : started.get(key);
      const step = { design, entry, change: entry ? "changed" : "new" };
      if (draft) {
        used.add(draft.draftId);
        steps.push({
          ...step,
          documentId: draft.draftId,
          ...(draft.text === design.text
            ? { change: "unchanged", action: "keep" }
            : { action: "save" }),
        });
        continue;
      }
      if (!entry) {
        await drafts.designSectionsAllowed(tx, actor, state, [design.kind]);
        await drafts.designNameFree(tx, design.kind, design.name);
        steps.push({ ...step, action: "create" });
        continue;
      }
      const membership = memberships.get(entry.documentId);
      if (membership && membership.packageDocumentId !== release?.documentId) {
        reasons.push(
          `A published design is already named as ${bundledName(design)} and belongs to another theme package. Give the bundle's one another name.`,
        );
        continue;
      }
      if (
        sameExceptVersion(
          design.text,
          designDraftText(texts.get(entry.revisionId) ?? "").text,
        )
      ) {
        steps.push({ ...step, change: "unchanged", action: "keep" });
        continue;
      }
      if (
        openRows.some((m) => m.memberDocumentId === entry.documentId && !m.live)
      ) {
        reasons.push(
          `Your draft of ${bundledName(design)} is in the Trash. Restore it there, then import again.`,
        );
        continue;
      }
      if (!(await mayChange(tx, actor, state, entry.documentId))) {
        reasons.push(
          `The bundle changes ${bundledName(design)}, which you may not change. Leave it out of the bundle's designs, or ask a design owner of its section.`,
        );
        continue;
      }
      steps.push({ ...step, action: "copy" });
    }
    if (reasons.length) throw refused(reasons);

    const writes = steps.filter((s) => s.action !== "keep");
    const packageText = await packageChange(tx, { release, draftId, text });
    const opens = !draftId && (writes.length > 0 || packageText !== null);
    const leftOut = open
      .filter((d) => !used.has(d.draftId))
      .map((d) => ({
        kind: d.kind,
        name: statedIdentity(d.kind, d.text)?.name ?? null,
        documentId: d.draftId,
      }));
    return {
      release,
      draftId,
      packageText,
      opens,
      steps,
      leftOut,
      signature: JSON.stringify([
        release?.publicationId ?? null,
        draftId,
        packageText,
        openRows.map((m) => [m.memberDraftId, m.headRevisionId, m.live]),
        steps.map((s) => [s.action, s.entry?.publicationId, s.documentId]),
      ]),
    };
  }

  /**
   * The text the package draft gets, or null when it stays. An open draft takes the bundle's text
   * as it is. Against the published package two things do not count: the versions of its designs,
   * which Atlas sets, and an older package version (an export of an earlier release), which would
   * only have to be raised again.
   */
  async function packageChange(tx, { release, draftId, text }) {
    let wanted = text;
    if (release && compareVersions(versionOf(text), release.version) < 0)
      wanted = withDesignVersion(text, release.version) ?? text;
    if (draftId)
      return (await headText(tx, draftId)) === wanted ? null : wanted;
    if (!release) return wanted;
    const [row] = await tx.designRecords.publications([release.publicationId]);
    const current = designDraftText(
      (await tx.designRecords.revisionTexts([row.revisionId])).get(
        row.revisionId,
      ) ?? "",
    ).text;
    const leveled =
      withMemberVersions(wanted, namedIn(wanted, release.members)) ?? wanted;
    const same =
      leveled ===
      (withMemberVersions(current, namedIn(current, release.members)) ??
        current);
    return same ? null : wanted;
  }
  const versionOf = (text) => parsePackage(text).manifest?.version ?? "";
  /** The `members` that package text `text` names. */
  function namedIn(text, members) {
    const { manifest } = parsePackage(text);
    const named = new Set(
      (manifest ? packageMembers(manifest) : []).map((m) =>
        keyOf(m.kind, m.name),
      ),
    );
    return members.filter((m) => named.has(keyOf(m.kind, m.name)));
  }

  /** Refuses a bundle whose theme names a picture nobody has sent yet, before anything is made. */
  async function picturesHeld(tx, hashes) {
    if (!hashes.length) return;
    if (hashes.length > MAX_BUNDLE_FILES)
      throw uploadRefusal(
        422,
        `A bundle holds at most ${MAX_BUNDLE_FILES} pictures and font files.`,
      );
    const held = await heldPictures(tx, { tenantId, hashes });
    const missing = hashes.filter((hash) => !held.has(hash));
    if (missing.length)
      throw uploadRefusal(
        422,
        `${missing.length === 1 ? "A picture" : `${missing.length} pictures`} of this bundle ${missing.length === 1 ? "is" : "are"} not in Atlas yet, so nothing was imported. Send ${missing.length === 1 ? "it" : "them"} over an upload link first: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""}.`,
      );
  }

  /** One sentence for a design with errors `errors`, its own name first. */
  const faulty = (design, errors) =>
    [
      `${bundledName(design).replace(/^t/, "T")} has errors${errors.length ? ":" : "."}`,
      ...new Set(errors.map((d) => d.message)),
    ].join(" ");

  /** Refuses the import when a text it would write has errors, naming every such design. */
  function textsValid(planned) {
    const reasons = planned.steps
      .filter((step) => step.action !== "keep")
      .map(({ design }) => ({
        design,
        errors: ownDiagnostics(design.kind, design.text),
      }))
      .filter(({ errors }) => errors.length)
      .map(({ design, errors }) => faulty(design, errors));
    if (reasons.length) throw refused(reasons);
  }

  /**
   * What only the save itself finds (a picture too large for its piece, a reference): a private
   * draft stores such a text and says so, any other document refuses it. Either way the whole
   * import is refused: a bundle is not left half usable.
   */
  async function sound(design, write) {
    let saved;
    try {
      saved = await write();
    } catch (error) {
      if (error?.code !== "invalid-content") throw error;
      saved = { valid: false, diagnostics: error.diagnostics };
    }
    if (saved?.valid !== false) return saved;
    throw refused([
      faulty(
        design,
        (saved.diagnostics ?? []).filter((d) => d.severity !== "warning"),
      ),
    ]);
  }

  /** The drafts and creates `planned` needs, prepared: each step's `commit(tx)`. */
  async function prepare({ actor, requestId, bundle, planned, made }) {
    const { manifest } = bundle.package;
    const folderId = await drafts.personalRoot({ actor, requestId });
    const create = (kind, name, title, manifestText) =>
      sound({ kind, name }, () =>
        commands.prepareCreateTemplate({
          actor,
          folderId,
          title,
          manifest: manifestText,
          requestId,
          kind,
          newDesign: name,
          revisionKind: REVISION_KIND,
        }),
      );
    const copy = (sourcePublicationId, record) =>
      drafts.prepareCopy({
        actor,
        input: { sourcePublicationId },
        requestId,
        design: true,
        packaged: {
          // The plan made again under the lock found none.
          existing: async () => null,
          ...(record
            ? {
                get packageDraftId() {
                  return made.packageDraftId;
                },
                record,
              }
            : {}),
        },
      });
    const own = !planned.opens
      ? null
      : planned.release
        ? { copy: await copy(planned.release.publicationId) }
        : {
            create: await create(
              "design-package",
              manifest.package,
              manifest.label ?? manifest.package,
              planned.packageText,
            ),
          };
    const members = new Map();
    for (const step of planned.steps) {
      const { design, entry } = step;
      if (step.action === "create")
        members.set(step, {
          create: await create(
            design.kind,
            design.name,
            titleOf(manifest.label ?? manifest.package, design.kind),
            design.text,
          ),
        });
      if (step.action === "copy")
        members.set(step, {
          copy: await copy(entry.publicationId, (tx, memberDraftId) =>
            tx.designRecords.insertPackageDraftMember({
              packageDraftId: made.packageDraftId,
              memberDocumentId: entry.documentId,
              memberDraftId,
            }),
          ),
        });
    }
    return { own, members };
  }

  async function attempt({ actor, requestId, bundle, pictures }) {
    const planned = await store.read(async (tx) => {
      const state = await c.authenticate(tx, actor);
      const found = await plan(tx, actor, state, bundle);
      textsValid(found);
      await picturesHeld(tx, pictures);
      return found;
    });
    if (!planned.opens && planned.packageText === null)
      if (planned.steps.every((s) => s.action === "keep"))
        return answer(bundle, planned, planned.draftId, new Map());
    const made = { packageDraftId: planned.draftId };
    const ready = await prepare({ actor, requestId, bundle, planned, made });
    return store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      await tx.designRecords.lockPackages(tenantId);
      const again = await plan(tx, actor, state, bundle);
      if (again.signature !== planned.signature) throw new PlanChanged();
      // Each copy and save is decided with a request's whole read budget, as on its own.
      const commit = async (handles) =>
        handles.create
          ? (await commands.execute(tx, { actor, prepared: handles.create }))
              .value.id
          : (await handles.copy(tx, await c.authenticate(tx, actor))).value
              .documentId;
      const save = async (documentId, text) =>
        drafts.saveDraftText(tx, {
          actor,
          documentId,
          text,
          requestId,
          revisionKind: REVISION_KIND,
        });
      if (ready.own) made.packageDraftId = await commit(ready.own);
      const documents = new Map();
      for (const step of planned.steps) {
        if (step.action === "keep") continue;
        const { design } = step;
        const handles = ready.members.get(step);
        const documentId = handles ? await commit(handles) : step.documentId;
        documents.set(step, documentId);
        if (step.action === "create")
          await tx.designRecords.insertPackageDraftMember({
            packageDraftId: made.packageDraftId,
            memberDocumentId: documentId,
            memberDraftId: documentId,
          });
        else await sound(design, () => save(documentId, design.text));
      }
      if (planned.packageText !== null && !ready.own?.create)
        await sound(
          { kind: "design-package", name: bundle.package.manifest.package },
          () => save(made.packageDraftId, planned.packageText),
        );
      return answer(bundle, planned, made.packageDraftId, documents);
    });
  }

  function answer(bundle, planned, packageDraftId, documents) {
    const { manifest } = bundle.package;
    const changed =
      planned.opens ||
      planned.packageText !== null ||
      planned.steps.some((s) => s.action !== "keep");
    return {
      package: {
        documentId: packageDraftId,
        name: manifest.package,
        version: manifest.version,
        publishedDocumentId: planned.release?.documentId ?? null,
      },
      created: planned.opens,
      changed,
      designs: planned.steps.map((step) => ({
        kind: step.design.kind,
        name: step.design.name,
        change: step.change,
        documentId: documents.get(step) ?? step.documentId ?? null,
      })),
      leftOut: planned.leftOut,
      pictures: bundlePictures(bundle.designs).length,
    };
  }

  /** A publication's text as a draft of it begins, its read decided. */
  async function publicationText(tx, actor, state, id) {
    const facts = await drafts.authorized(
      tx,
      actor,
      state,
      "publication.read",
      { kind: "publication", id },
    );
    const { revisionId } = facts.publications[id];
    return designDraftText(
      (await tx.designRecords.revisionTexts([revisionId])).get(revisionId) ??
        "",
    ).text;
  }
  const exported = (kind, text) => ({
    kind,
    text,
    name: statedIdentity(kind, text)?.name ?? null,
    version: statedIdentity(kind, text)?.version ?? null,
  });

  async function publishedTexts(tx, actor, state, { publicationId }) {
    const designs = [];
    for (const m of await tx.designRecords.packageReleaseMembers([
      publicationId,
    ]))
      designs.push(
        exported(
          m.kind,
          await publicationText(tx, actor, state, m.memberPublicationId),
        ),
      );
    return {
      packageText: await publicationText(tx, actor, state, publicationId),
      designs,
    };
  }

  /** The person's own package draft: their member drafts, else the published designs it names. */
  async function draftTexts(tx, actor, state, document) {
    if (document.ownerId !== actor.id) throw new StoreError("not-found");
    const packageText = await headText(tx, document.id);
    const { manifest } = parsePackage(packageText);
    const open = await memberDraftTexts(tx, document.id);
    const { current } = await loadDesignEntries(tx, tenantId);
    const designs = [];
    const lost = [];
    for (const m of manifest ? packageMembers(manifest) : []) {
      const entry = [...current.values()].find(
        (e) => e.kind === m.kind && e.name === m.name,
      );
      const draft = open.find(
        (d) =>
          d.kind === m.kind &&
          (entry && !isNewDesign(d)
            ? d.memberDocumentId === entry.documentId
            : statedIdentity(d.kind, d.text)?.name === m.name),
      );
      if (draft) designs.push(exported(m.kind, draft.text));
      else if (entry)
        designs.push(
          exported(
            m.kind,
            await publicationText(tx, actor, state, entry.publicationId),
          ),
        );
      else lost.push(m);
    }
    if (lost.length)
      throw notExported([
        `It names ${lost.map(bundledName).join(", ")}, which does not exist. Take it out of the package, or add a draft of it.`,
      ]);
    return { packageText, designs };
  }

  return Object.freeze({
    /**
     * `{ actor, bundle, requestId }`, `bundle` the parsed JSON or its text, to `{ package:
     * { documentId, name, version, publishedDocumentId }, created, changed, designs: [{ kind,
     * name, change, documentId }], leftOut: [{ kind, name, documentId }], pictures }`.
     * `package.documentId` is the person's package draft, null when the published package is
     * already the bundle and no draft is open; `pictures` counts what the themes name.
     */
    async importBundle({ actor, bundle: value, requestId }) {
      commandAudit(actor, "copy.create", requestId);
      const bundle = parseDesignBundle(value);
      // DG-549 (F6): the font files its themes name are needed like their pictures.
      const pictures = bundleFiles(bundle.designs);
      for (let at = 1; ; at++) {
        try {
          return await attempt({ actor, requestId, bundle, pictures });
        } catch (error) {
          if (
            at >= ATTEMPTS ||
            !(error instanceof PlanChanged || namespaceChanged(error))
          )
            throw error;
        }
      }
    },
    /**
     * `{ actor, documentId }`, a published theme package or the person's own package draft, to
     * `{ text, name, version, designs: [{ kind, name, version }], pictures: [{ hash, mediaType,
     * bytes }], notCarried: [{ kind, name, reference }] }`: `text` is the bundle, `notCarried`
     * the Image documents its designs name, which another server does not have.
     */
    async exportBundle({ actor, documentId }) {
      requireUuid(documentId);
      return store.read(async (tx) => {
        const state = await c.authenticate(tx, actor);
        const facts = await drafts.authorized(
          tx,
          actor,
          state,
          "document.read",
          { kind: "document", id: documentId },
        );
        const document = facts.documents[documentId];
        if (document.kind !== "design-package")
          throw new StoreError("not-found");
        const source = document.publicationId
          ? await publishedTexts(tx, actor, state, document)
          : await draftTexts(tx, actor, state, document);
        const { manifest } = parsePackage(source.packageText);
        if (!manifest)
          throw notExported([
            "Its text has errors. Fix them in its Source first.",
          ]);
        // DG-549 (F6): with the font files its themes name, byte for byte.
        const hashes = bundleFiles(source.designs);
        const held = await heldPictures(tx, { tenantId, hashes });
        const lost = hashes.filter((hash) => !held.has(hash));
        if (lost.length)
          throw notExported([
            `One of its themes names ${lost.length === 1 ? "a picture or font file" : `${lost.length} pictures or font files`} that Atlas does not hold: ${lost.slice(0, 5).join(", ")}.`,
          ]);
        const pictures = hashes.map((hash) => ({
          hash,
          mediaType: held.get(hash).mediaType,
          bytes: held.get(hash).byteLength,
        }));
        const text = designBundleText({ ...source, files: pictures });
        if (Buffer.byteLength(text) > MAX_DESIGN_BUNDLE_BYTES)
          throw notExported([
            "Its texts are larger than 4 MB together, too much for one bundle.",
          ]);
        return {
          text,
          name: manifest.package,
          version: manifest.version,
          designs: source.designs.map(({ kind, name, version }) => ({
            kind,
            name,
            version,
          })),
          pictures,
          notCarried: bundleLeftBehind(source.designs),
        };
      });
    },
  });
}
