/**
 * DG-557: the charts an approval publishes, or shows, read before it is made.
 *
 * The approval's own functions (review-services.mjs) decide which revision of
 * which chart is published. A read runs those same functions with a look
 * (`chartLook`): they decide as they would, lock and write nothing, and note
 * here what they would publish. What a reviewer sees and what the approval
 * does therefore cannot drift apart. This module keeps those notes and makes
 * the answer from them.
 */
import { createHash } from "node:crypto";
import { parseChart } from "../../src/spec/chart-source.mjs";
import {
  brokenChart,
  refusesApproval,
  storedPastBound,
} from "./approval-charts.mjs";
import { OWNED_KIND } from "./owned-charts.mjs";
import { placementIndex } from "./whiteboard-placement-index.mjs";

/** What one answer carries at most; the next one goes on from there. */
export const CHART_READ_LIMITS = Object.freeze({
  charts: 60,
  bytes: 2 * 1024 * 1024,
});

/** The publication a read stands for one that does not exist yet: it has no ID. */
const notYet = (documentId, r) => ({
  id: null,
  documentId,
  revisionDocumentId: r.documentId,
  revisionId: r.id,
});

/**
 * The notes of one look. `asApprover`: the reader wrote the proposal and does
 * not review it, so what only an approver's rights decide is taken as given.
 *
 * - `touched`: the documents the approval would lock.
 * - `going`: each chart it would publish, by chart ID, and as which revision.
 *   A chart that becomes one of another document is noted as what it is now.
 * - `current`: a chart whose publication stays. `refused`: why one is not
 *   published (approval-charts.mjs).
 * - `published`: each document it would publish along, as if it were.
 */
export function chartLook({ asApprover = false } = {}) {
  const going = new Map(),
    current = new Map(),
    refused = new Map(),
    published = new Map();
  const note = (r) =>
    going.set(r.documentId, { revisionId: r.id, contentHash: r.contentHash });
  return {
    asApprover,
    touched: new Set(),
    going,
    current,
    refused,
    published,
    /** What an own chart's function answers: its publication, or null. */
    chart({ chartId, documentId = chartId, r, reason = null, stays = null }) {
      if (reason !== null) {
        refused.set(chartId, reason);
        return null;
      }
      if (stays) {
        current.set(chartId, stays);
        return stays;
      }
      note(r);
      return notYet(documentId, r);
    },
    /** Document `documentId` would be published along, as revision `r`. */
    along(documentId, kind, r) {
      const pub = notYet(documentId, r);
      published.set(documentId, pub);
      if (kind === OWNED_KIND) note(r);
      return pub;
    },
  };
}

const withThis = (documentId, revisionId, contentHash) => ({
  documentId,
  state: "published-with-this",
  revisionId,
  contentHash,
  publicationId: null,
});
const already = (documentId, revisionId, contentHash, publicationId) => ({
  documentId,
  state: "already-published",
  revisionId,
  contentHash,
  publicationId,
});
const without = (documentId, state) => ({
  documentId,
  state,
  revisionId: null,
  contentHash: null,
  publicationId: null,
});

/**
 * What the reader may not see is `cannot-be-shown`, told as nothing else. Who
 * approves sees every chart the approval publishes; who only wrote the
 * proposal sees it where they may read that revision of it.
 */
async function seen(place, { reader, look }) {
  const shown =
    place.state === "already-published"
      ? await reader.publication(place.publicationId)
      : place.state !== "published-with-this" ||
        !look.asApprover ||
        (await reader.revision(place.documentId, place.revisionId));
  return shown ? place : without(place.documentId, "cannot-be-shown");
}

/** Whether the approval would not publish a chart for `reason`, and why is not told. */
const cannotGo = (reason) =>
  refusesApproval(reason) || brokenChart(reason) !== null;

/**
 * Whether `row`, a chart nothing publishes, is one that cannot go. Of a chart
 * the approval did not ask about, only a reader who may read it learns that:
 * to anyone else its state never changes, or it would tell what becomes of it.
 */
async function isBroken(tx, row, { reader, look }) {
  if (cannotGo(look.refused.get(row.id))) return true;
  if (!(await reader.revision(row.id, row.headRevisionId))) return false;
  const head = await tx.revisions.get(row.headRevisionId);
  return head.valid !== true || storedPastBound(row.kind, head) !== null;
}

/**
 * The charts a text shows that pins what it shows (every kind but a
 * whiteboard), in the order it first names them. `pins` are its revision's;
 * `plan` is what the approval makes of them (review-services.mjs
 * `draftPlan`), `taken` the pins it took from Public copies before, `left` the
 * charts of the document it comes from.
 */
export async function pinnedCharts(
  tx,
  { reader, look, text, pins, plan, taken = null, left = new Set() },
) {
  const places = new Map(),
    named = text.toLowerCase();
  for (const pin of pins) {
    const id = pin.documentId;
    if (places.has(id)) continue;
    const row = await reader.row(id);
    if (row?.kind !== OWNED_KIND) continue;
    const own = plan.own.get(id),
      next = plan.pins.get(pin.reference) ?? taken?.get(pin.reference),
      public_ =
        next ??
        (pin.authority?.type === "publication" && !left.has(id) ? pin : null);
    let place;
    if (refusesApproval(look.refused.get(id)))
      place = without(id, "cannot-be-shown");
    else if (own) place = withThis(id, own.r.id, own.r.contentHash);
    else if (public_)
      place =
        public_.authority.publicationId === null
          ? withThis(id, public_.revisionId, public_.contentHash)
          : already(
              id,
              public_.revisionId,
              public_.contentHash,
              public_.authority.publicationId,
            );
    else if (await isBroken(tx, row, { reader, look }))
      place = without(id, "cannot-be-shown");
    else place = without(id, "not-published");
    places.set(id, {
      at: named.indexOf(`ws/${id}`),
      place: await seen(place, { reader, look }),
    });
  }
  const at = (n) => (n < 0 ? Infinity : n);
  return [...places.values()]
    .sort(
      (a, b) =>
        (at(a.at) === at(b.at) ? 0 : at(a.at) - at(b.at)) ||
        (a.place.documentId < b.place.documentId ? -1 : 1),
    )
    .map(({ place }) => place);
}

/**
 * The charts a whiteboard's `text` places, in board order. `own` are the
 * charts of the board and of the document it comes from; what the approval
 * does with them is in `look`. Any other document is shown as it is public.
 *
 * A board may name any ID, so one that does not exist, one that is no chart
 * and one the reader may not read are all the same `not-published`.
 */
export async function placedCharts(tx, { reader, look, text, own }) {
  const places = [],
    asked = new Set();
  for (const { asset: id } of placementIndex(text)) {
    if (asked.has(id)) continue;
    asked.add(id);
    const row = await reader.row(id);
    if (own.has(id) && row) {
      const going = look.going.get(id),
        stays = look.current.get(id);
      const place = going
        ? withThis(id, going.revisionId, going.contentHash)
        : stays
          ? await publicAs(tx, id, stays)
          : without(
              id,
              cannotGo(look.refused.get(id))
                ? "cannot-be-shown"
                : "not-published",
            );
      places.push(await seen(place, { reader, look }));
    } else if (
      row &&
      !row.deletedAt &&
      row.publicationId &&
      (await reader.publication(row.publicationId))
    ) {
      if (row.kind === OWNED_KIND)
        places.push(
          await publicAs(tx, id, await tx.publications.get(row.publicationId)),
        );
    } else if (
      !row ||
      row.kind === OWNED_KIND ||
      !(await reader.revision(id, row.headRevisionId))
    )
      places.push(without(id, "not-published"));
  }
  return places;
}
const publicAs = async (tx, id, pub) =>
  already(
    id,
    pub.revisionId,
    (await tx.revisions.get(pub.revisionId)).contentHash,
    pub.id,
  );

/**
 * The charts `look` would publish that `places` does not show: those of
 * documents published along. Who only wrote the proposal gets those they may
 * read (`seen`), so that their number tells nothing of a draft they may not.
 */
export async function chartsAlong(places, { reader, look }) {
  const shown = new Set(places.map((place) => place.documentId)),
    along = [];
  for (const [id, { revisionId, contentHash }] of look.going)
    if (
      !shown.has(id) &&
      (!look.asApprover || (await reader.revision(id, revisionId)))
    )
      along.push(withThis(id, revisionId, contentHash));
  return along;
}

/**
 * The fingerprint of every chart revision an approval publishes or shows:
 * SHA-256 (hex) over each chart, its revision, that text's hash and its
 * state, in chart order. It covers the charts of documents published along
 * and those one answer has no room for. What is `cannot-be-shown` or
 * `not-published` for its reader counts as that, so it is the reader's own.
 */
export const publishedChartsDigest = (places) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        places
          .map(({ documentId, revisionId, contentHash, state }) => [
            documentId,
            revisionId,
            contentHash,
            state,
          ])
          .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
      ),
      "utf8",
    )
    .digest("hex");

/** Whether the chart `text` takes its rows from a table. They are never in the answer. */
const readsTable = (text) => parseChart(text).value?.data?.table !== undefined;

/**
 * One answer from position `from` on: the charts' texts until `limits` are
 * reached, at least one, and every place after that as `not-loaded`. `next`
 * is the first of those, null when none is left.
 */
export async function chartPage(
  tx,
  places,
  { from = 0, limits = CHART_READ_LIMITS } = {},
) {
  const charts = [];
  let next = null,
    loaded = 0,
    bytes = 0;
  for (let position = from; position < places.length; position++) {
    const { documentId, revisionId, contentHash, state } = places[position];
    if (next === null && revisionId !== null) {
      const text =
          loaded < limits.charts
            ? Buffer.from(
                (await tx.revisions.get(revisionId)).sourceBytes,
              ).toString("utf8")
            : null,
        size = text === null ? 0 : Buffer.byteLength(text);
      if (text === null || (loaded > 0 && bytes + size > limits.bytes))
        next = position;
      else {
        loaded++;
        bytes += size;
        charts.push({
          position,
          state,
          readsTable: readsTable(text),
          documentId,
          revisionId,
          contentHash,
          yaml: text,
        });
        continue;
      }
    }
    charts.push({
      position,
      state: next === null ? state : "not-loaded",
      readsTable: false,
    });
  }
  return { charts, total: places.length, next };
}
