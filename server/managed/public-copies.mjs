import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import {
  documentBodyStart,
  parseDocumentBody,
} from "./document-references.mjs";

/**
 * DG-181: the revision a Public copy publishes. A folder publication copies
 * each document of a Personal folder to Public; the copies must name each
 * other's copies, never the Personal drafts no Public reader may open. Both
 * the folder publication and a later single-document proposal of one of
 * those documents (owner decision 4) publish such a revision: the source's
 * exact bytes with every `ws/<source id>` reference of a switched source
 * rewritten to `ws/<copy id>`, its pins on those sources re-pointed to the
 * copy's publication, and its override bases following the same rewrite.
 * Nothing here reads the store; the callers supply the copies.
 */

const authorityType = (pin) => pin?.authority?.type ?? "direct";

/** The publication authority of a pin on `copy`'s current publication. */
export function copyAuthority(copy) {
  return {
    type: "publication",
    publicationId: copy.publicationId,
    targetDocumentId: copy.publicDocumentId,
  };
}

/**
 * The pin `pin` becomes in a Public revision when its document has the
 * Public copy `copy`, or null when it cannot switch: the copy is in the
 * trash, not shared or never published, or the pin names a revision the
 * copy's current publication does not stand for. Two revisions qualify:
 * the publication's own revision (a single-document proposal published the
 * source's revision as is), kept and given publication authority; and the
 * source revision the copy's current publication was made from
 * (`publishedSourceRevisionId`, a folder publication's snapshot), replaced
 * by the publication's revision of the copy.
 */
export function switchedPin(pin, copy) {
  if (
    !copy ||
    copy.deleted ||
    copy.visibility !== "shared" ||
    !copy.publicationId ||
    authorityType(pin) !== "direct" ||
    pin.documentId !== copy.sourceDocumentId
  )
    return null;
  if (
    pin.documentId === copy.publicationRevisionDocumentId &&
    pin.revisionId === copy.publicationRevisionId
  )
    return { ...pinFields(pin), authority: copyAuthority(copy) };
  if (
    copy.publishedSourceRevisionId &&
    pin.revisionId === copy.publishedSourceRevisionId
  )
    return {
      ...pinFields(pin),
      documentId: copy.publicationRevisionDocumentId,
      revisionId: copy.publicationRevisionId,
      contentHash: copy.publicationContentHash,
      authority: copyAuthority(copy),
    };
  return null;
}

/** The stored fields of a pin (a listed pin also carries `hashMeaning`). */
export function pinFields(pin) {
  return {
    reference: pin.reference,
    kind: pin.kind,
    documentId: pin.documentId,
    revisionId: pin.revisionId,
    contentHash: pin.contentHash,
    authority:
      authorityType(pin) === "direct"
        ? { type: "direct" }
        : {
            type: "publication",
            publicationId: pin.authority.publicationId,
            targetDocumentId: pin.authority.targetDocumentId,
          },
  };
}

/**
 * The switch plan of a revision's `pins` over the Public `copies` of their
 * documents: `ids` maps each switched source document to its copy, `pins`
 * maps each pin's reference to its switched pin. A source switches only
 * when every one of its pins does, so text and pins never disagree about
 * it; a source with any other pin stays as it is (and the approval's own
 * checks then refuse an unpublished one).
 */
export function switchPlan(pins, copies) {
  const bySource = new Map(copies.map((copy) => [copy.sourceDocumentId, copy]));
  const groups = new Map();
  for (const pin of pins) {
    if (!bySource.has(pin.documentId)) continue;
    if (!groups.has(pin.documentId)) groups.set(pin.documentId, []);
    groups.get(pin.documentId).push(pin);
  }
  const ids = new Map(),
    switched = new Map();
  for (const [sourceId, group] of groups) {
    const copy = bySource.get(sourceId),
      next = group.map((pin) => switchedPin(pin, copy));
    if (next.some((pin) => pin === null)) continue;
    ids.set(sourceId, copy.publicDocumentId);
    group.forEach((pin, i) => switched.set(pin.reference, next[i]));
  }
  return { ids, pins: switched };
}

/**
 * DG-434 (migration 097): an id run a server write inserts after a heading's
 * text (`addMissingHeadingIds`): a space and `{#s-…}`, followed on its line by
 * nothing but blanks and a closing `#` sequence. Migration 097's
 * `check_review_publication()` uses the same pattern; keep the two equal.
 */
export const INSERTED_HEADING_ID =
  / \{#(s-[a-z0-9]{3,8})\}(?=(?:[ \t]+#+)?[ \t]*\r?$)/;
/** A `{#…}` of any content where `INSERTED_HEADING_ID` would stand: an id already there. */
const ID_AT_END = /\{#[^{}\r\n]*\}(?=(?:[ \t]+#+)?[ \t]*\r?$)/;

/**
 * DG-434: whether `stored` is `submitted` with heading ids inserted and
 * nothing else. Line by line (both split at "\n", the same number of lines):
 * every line is the submitted one, or the submitted one, which does not end
 * with a `{#…}` of its own (`ID_AT_END`), with one `INSERTED_HEADING_ID` run
 * inserted (migration 097 checks exactly this much),
 * and each inserted run is the `{#id}` of a heading of `stored`
 * (`parseDocumentBody`), so no id lands in a paragraph, a code block or the
 * front matter. Equal texts qualify.
 */
export function headingIdsInserted(submitted, stored) {
  if (submitted === stored) return true;
  const before = submitted.split("\n"),
    after = stored.split("\n");
  if (before.length !== after.length) return false;
  const inserted = [];
  let offset = 0;
  for (let i = 0; i < after.length; i++) {
    const line = after[i];
    if (line !== before[i]) {
      const run = INSERTED_HEADING_ID.exec(line);
      if (
        !run ||
        ID_AT_END.test(before[i]) ||
        line.slice(0, run.index) + line.slice(run.index + run[0].length) !==
          before[i]
      )
        return false;
      // Where the run's `{` stands in `stored`, and its id.
      inserted.push([offset + run.index + 1, run[1]]);
    }
    offset += line.length + 1;
  }
  const ids = new Map();
  for (const heading of parseDocumentBody(stored, documentBodyStart(stored))
    .headings)
    if (heading.id && heading.idRange) ids.set(heading.idRange[0], heading.id);
  return inserted.every(([at, id]) => ids.get(at) === id);
}

/**
 * DG-315 (migration 072): refuses, as an internal failure that writes
 * nothing, a Public revision's bytes (`rewritten`) that are not the
 * submitted bytes (`original`) with only the `ws/` references of `ids`
 * (source document to the Public document standing for it) rewritten: every
 * rewritten reference mapped back to its original must give `original`
 * exactly (the ids of `ids` compared in lower case, as the rewrite writes
 * them). Two sources standing for one document, or a text that already
 * named a Public document it maps to, cannot be told apart and are refused.
 * DG-434 (migration 097): with `headingIds` (a Markdown document published
 * into Public), the text mapped back may also have heading ids inserted
 * (`headingIdsInserted`), and nothing else. With no `ids` there is nothing
 * to map back and no `engine` is needed. DG-437 (migration 098): with
 * `copiesNamed` (an update of an existing Public document), a text that
 * already names a Public document `ids` maps to is taken: both texts are
 * compared with every reference to a source or to its Public document
 * written as the source, the normalisation migration 098 compares with.
 */
export function assertRewriteOnly(
  engine,
  original,
  rewritten,
  ids,
  { headingIds = false, copiesNamed = false } = {},
) {
  const text = (bytes) => Buffer.from(bytes).toString("utf8");
  const submitted = text(original);
  let back = null,
    same = null;
  if (ids.size) {
    if (typeof engine?.rewriteWsRefs !== "function")
      throw new StoreError("unavailable");
    back = {};
    same = {};
    for (const [from, to] of ids) {
      const source = from.toLowerCase(),
        copy = to.toLowerCase();
      if (Object.hasOwn(back, copy) || Object.hasOwn(same, copy))
        throw new StoreError("unavailable");
      back[copy] = source;
      same[source] = source;
    }
    if (copiesNamed) Object.assign(same, back);
    else if (
      Object.keys(back).some(
        (copy) => engine.rewriteWsRefs(submitted, { [copy]: copy }).count,
      )
    )
      throw new StoreError("unavailable");
  }
  const mapped = back
      ? engine.rewriteWsRefs(text(rewritten), copiesNamed ? same : back).text
      : text(rewritten),
    expected = same ? engine.rewriteWsRefs(submitted, same).text : submitted;
  if (
    mapped !== expected &&
    !(headingIds && headingIdsInserted(expected, mapped))
  )
    throw new StoreError("unavailable");
}

/**
 * A plan that changes nothing. `waitsOn` (GitHub #25): the documents a run is
 * publishing now whose publication a pin of the plan waits for (`draftPlan`,
 * review-services.mjs). `own` (DG-574): the charts to create in the document
 * an approval creates (`planOwned` there).
 */
export const emptyPlan = () => ({
  ids: new Map(),
  pins: new Map(),
  waitsOn: new Set(),
  own: new Map(),
});

/**
 * The Public revision of source revision `r` under `plan` (`ids`: source
 * document to copy; `pins`: reference to replacement pin, from `switchPlan`
 * or a folder publication's own map). `engine` is the content engine
 * (`rewriteWsRefs`). Returns the rewritten `sourceBytes`, `dependencies` and
 * `overrideBases`; the bytes keep everything but the rewritten ids, so a
 * comment or a line never moves. An override basis that named a re-pointed
 * pin's revision names its replacement. `pinsRefIds` (DG-165) is `ids` in
 * lower case, or null for an empty plan: the revision input passes it with
 * `pinsFromRevisionId`, so the blocks filed into the Public document draw
 * the Public documents its text names (block-pins.mjs).
 */
export function publicRevision(engine, r, overrideBases, plan) {
  // An empty plan (DG-315: an approved change written into its Public
  // document) keeps the bytes exactly as they are.
  if (plan.ids.size && typeof engine?.rewriteWsRefs !== "function")
    throw new StoreError("unavailable");
  const map = Object.fromEntries(plan.ids);
  const rewrite = plan.ids.size
    ? (text) => engine.rewriteWsRefs(text, map).text
    : (text) => text;
  const text = Buffer.from(r.sourceBytes).toString("utf8");
  const revisions = new Map();
  const dependencies = (r.dependencies ?? []).map((pin) => {
    const next = plan.pins.get(pin.reference) ?? pinFields(pin);
    if (next.revisionId !== pin.revisionId)
      revisions.set(pin.revisionId, next.revisionId);
    return { ...next, reference: rewrite(pin.reference) };
  });
  const references = new Set(dependencies.map((pin) => pin.reference));
  if (references.size !== dependencies.length)
    throw new StoreError("invalid-input");
  return {
    sourceBytes: new Uint8Array(Buffer.from(rewrite(text), "utf8")),
    pinsRefIds: plan.ids.size
      ? Object.fromEntries(
          [...plan.ids].map(([from, to]) => [
            from.toLowerCase(),
            to.toLowerCase(),
          ]),
        )
      : null,
    dependencies,
    overrideBases: overrideBases.map((base) => ({
      directive: base.directive,
      reference: rewrite(base.reference),
      fragment: base.fragment,
      occurrence: base.occurrence,
      bodyHash: base.bodyHash,
      sourceHash: base.sourceHash ?? null,
      basisRevisionId:
        base.basisRevisionId === null || base.basisRevisionId === undefined
          ? null
          : (revisions.get(base.basisRevisionId) ?? base.basisRevisionId),
    })),
  };
}

/**
 * DG-156 (owner decision 2026-10-17, implementer defaults 2026-11-22): once a
 * proposal with no target document is approved, the documents its author may
 * write whose head names the proposed Personal document get one new revision
 * naming the approved Public copy instead (review-services.mjs
 * `switchToApprovedCopy`). At most `APPROVED_COPY_SWITCH_LIMIT` documents
 * switch per approval; the rest stay as they are and the approval's audit row
 * says so. Each new revision is the author's, with
 * `APPROVED_COPY_SWITCH_SUMMARY`; the approver's audit rows use
 * `APPROVED_COPY_SWITCH_AUDIT_ACTION`.
 */
export const APPROVED_COPY_SWITCH_LIMIT = 50;
export const APPROVED_COPY_SWITCH_SUMMARY =
  "References moved to the approved Public copy";
export const APPROVED_COPY_SWITCH_AUDIT_ACTION = "publication.copy-switch";

/**
 * DG-156: the switch plan (as `publicRevision` takes it) of a head revision's
 * `pins` onto an approved Public copy: `copy` is `{ sourceDocumentId,
 * publicDocumentId, publicationId, revisionId, contentHash }`, the proposed
 * Personal document and the copy's first publication (its own revision).
 * Every pin on the source moves to that publication, whichever draft
 * revision it named, exactly as a save of the rewritten text would pin it
 * (a publication first). Null when the head pins nothing of the source, or
 * pins it in any other way than a direct `ws/` pin (a publication pin, a
 * catalog pin): such a head is left as it is.
 */
export function approvedCopyPlan(pins, copy) {
  const onSource = (pins ?? []).filter(
    (pin) => pin.documentId === copy.sourceDocumentId,
  );
  if (
    !onSource.length ||
    onSource.some(
      (pin) => authorityType(pin) !== "direct" || pin.kind === "catalog",
    )
  )
    return null;
  const authority = copyAuthority({
    publicationId: copy.publicationId,
    publicDocumentId: copy.publicDocumentId,
  });
  return {
    ids: new Map([[copy.sourceDocumentId, copy.publicDocumentId]]),
    pins: new Map(
      onSource.map((pin) => [
        pin.reference,
        {
          ...pinFields(pin),
          documentId: copy.publicDocumentId,
          revisionId: copy.revisionId,
          contentHash: copy.contentHash,
          authority,
        },
      ]),
    ),
  };
}

/**
 * DG-156: `next` (the override bases `publicRevision` wrote, in the order of
 * `original`) with each basis revision as `original` recorded it. The basis
 * is the part revision an override's source text came from; a switch to the
 * approved copy does not change where the text came from, so the basis stays
 * the draft revision it was (the source-changed note compares hashes, not
 * revisions).
 */
export function keptBasisRevisions(original, next) {
  if (original.length !== next.length) throw new StoreError("unavailable");
  return next.map((base, i) => ({
    ...base,
    basisRevisionId: original[i].basisRevisionId ?? null,
  }));
}

const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
const digestOf = (text, length) => {
  const bytes = createHash("sha256").update(text).digest();
  let out = "";
  for (let i = 0; i < length; i++) out += BASE36[bytes[i] % 36];
  return out;
};

/**
 * DG-425: the heading ids a folder publication gives the id-less headings of
 * its copy `publicDocumentId` (`addMissingHeadingIds`' `reuseId` and
 * `randomId`; a fresh pair per text). Migration 084 requires each copy to
 * hold its snapshot's exact bytes, and a snapshot is hashed twice (outside
 * and under the policy lock), shown to reviewers and written at approval, so
 * the ids are a function of the copy and the heading, never random: the n-th
 * heading of a level and text gets `s-` and 6 base36 characters of
 * sha256(copy, level, text, n). A heading that keeps its level and text keeps
 * its id when the folder is published again, so a reader's comment on its
 * section stays on it. An id the document already has is never reused; the
 * replacement is drawn from the same hash with a counter.
 */
export function copyHeadingIds(publicDocumentId) {
  const seen = new Map();
  let draws = 0;
  return {
    reuseId(heading) {
      const key = `${heading.level}\n${heading.text}`,
        n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      return `s-${digestOf(`${publicDocumentId}\nheading\n${key}\n${n}`, 6)}`;
    },
    randomId(length) {
      return digestOf(`${publicDocumentId}\nfresh\n${draws++}`, length);
    },
  };
}
