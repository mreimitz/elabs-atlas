import { StoreError } from "./store-errors.mjs";
import { shownTitle } from "./shown-title.mjs";
import { createServiceContext, requireDecision } from "./service-context.mjs";
import { createSourceSelection } from "./source-selection.mjs";
import { draftAccess, effectiveDocumentAccess } from "./policy.mjs";
import { visibleFolderPath } from "./read-services.mjs";
import {
  capacity,
  displayTitle,
  homeAccess,
  homeActor,
  people,
} from "./home-access.mjs";

/**
 * DG-493: Pins, a person's own shortcuts on Home (draft contract RS-39
 * "Home reads", section 6). One stored list per person (public.home_pins,
 * the home-pins migration): the folders and documents they pinned, in their
 * order, at most `PIN_LIMIT`.
 *
 * - `pins({ actor, apiKey })` (GET /api/v1/me/pins) reads the list inside a
 *   read-only transaction and answers `{ items }`, each `PinItem` checked at
 *   read with the same rules as the listings: a folder the caller may
 *   `folder.read`, a document whose draft they may author or whose current
 *   publication they may read. A pin whose target they can no longer read,
 *   or that is in the Trash (or below a folder in the Trash), is left out
 *   silently; nothing counts it.
 * - `setPins({ actor, items, apiKey })` (PUT /api/v1/me/pins) replaces the
 *   whole ordered list in one write transaction and answers as `pins` does.
 *   Each target is checked as the read checks it; a target the caller may
 *   not read is dropped silently (the answer and the stored list leave it
 *   out), so a pin that stopped being readable is gone after the next write
 *   and a target restored after that write does not come back by itself (the
 *   read never writes, so one restored before any write shows again). More than
 *   `PIN_LIMIT`, a duplicate, a malformed entry or an area root (a folder
 *   without a parent: Public, a Personal root) is `invalid-input` and
 *   nothing is written. Refused during directory-outage grace by
 *   `authenticate` in a write transaction (503 `session-read-only`). Last
 *   write wins; no audit row (the person's own preference, as the
 *   notification settings).
 *
 * `apiKey: true` admits a personal API key acting as its own person; only
 * the hosted MCP adapter passes it. The HTTP routes never do.
 */
export const PIN_LIMIT = 8;
export const PIN_TYPES = Object.freeze(["folder", "document"]);
/** The 400 sentence of a list longer than PIN_LIMIT (routes/home-pins.mjs). */
export const PIN_LIMIT_MESSAGE =
  "You can pin up to eight folders or documents. Remove a pin, then add another.";
/** The 400 sentence of a pin on an area root (routes/home-pins.mjs). */
export const PIN_AREA_MESSAGE =
  "An area cannot be pinned. Pin a folder or document inside it.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SKIPPED = Object.freeze([
  "forbidden",
  "not-found",
  "invalid-scope",
  "dependency-denied",
  "audience-unproven",
]);

/** A refusal the route words with its own sentence (`rule` names which). */
function refused(rule) {
  const error = new StoreError("invalid-input");
  Object.defineProperty(error, "pinRule", { value: rule });
  return error;
}

/**
 * `items` as the stored list: an array of at most PIN_LIMIT `{ type, id }`,
 * each exactly those two keys, `type` one of PIN_TYPES and `id` a canonical
 * lowercase UUID, no target twice. Anything else is `invalid-input`.
 */
export function requirePinList(items) {
  if (!Array.isArray(items)) throw new StoreError("invalid-input");
  if (items.length > PIN_LIMIT) throw refused("limit");
  const seen = new Set();
  return items.map((item) => {
    if (
      item === null ||
      typeof item !== "object" ||
      Array.isArray(item) ||
      Object.keys(item).length !== 2 ||
      !PIN_TYPES.includes(item.type) ||
      typeof item.id !== "string" ||
      !UUID.test(item.id)
    )
      throw new StoreError("invalid-input");
    const key = `${item.type}:${item.id}`;
    if (seen.has(key)) throw new StoreError("invalid-input");
    seen.add(key);
    return { type: item.type, id: item.id };
  });
}

/** The stored list of a row, keeping only well-formed entries. */
function storedPins(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (p) =>
        p &&
        PIN_TYPES.includes(p.type) &&
        typeof p.id === "string" &&
        UUID.test(p.id),
    )
    .slice(0, PIN_LIMIT);
}

export function createHomePins(config) {
  const c = config.context ?? createServiceContext(config),
    sources =
      config.sources ?? createSourceSelection({ ...config, context: c }),
    access = homeAccess(c, sources);

  function allows(decision) {
    if (decision.allowed) return true;
    if (SKIPPED.includes(decision.code)) return false;
    requireDecision(decision);
    return false;
  }

  /** A readable, live folder as a pin (`ownerIds` for the owner), or null. */
  async function folderPin(tx, actor, state, id) {
    const resource = { kind: "folder", id },
      facts = await access.factsOrNull(
        tx,
        actor,
        state,
        "folder.read",
        resource,
      ),
      f = facts?.folders?.[id];
    if (!f || f.deletedAt != null) return null;
    if (!access.decide(facts, actor, state, "folder.read", resource))
      return null;
    return {
      type: "folder",
      id,
      title: String(f.name),
      kind: "folder",
      place:
        f.parentId === null
          ? ""
          : visibleFolderPath(facts, actor, state.now, f.parentId),
      root: f.parentId === null,
      owners: Array.isArray(f.ownerIds) ? f.ownerIds : [],
    };
  }

  /**
   * A live document as a pin, read as GET /me/recent lists it: its draft
   * title for a person who may author it, else its current publication's
   * recorded display title; or null when they may read neither.
   */
  async function documentPin(tx, actor, state, id) {
    const head = { kind: "document", id },
      facts = await access.factsOrNull(tx, actor, state, "document.read", head),
      d = facts?.documents?.[id];
    if (!d || d.deletedAt != null) return null;
    const folderAccess = effectiveDocumentAccess({
      facts,
      actor,
      now: state.now,
      documentId: id,
    });
    const view = allows(folderAccess)
      ? draftAccess(folderAccess, d, actor.id)
      : null;
    let title = null;
    if (
      view !== null &&
      access.decide(facts, actor, state, "document.read", {
        ...head,
        revisionId: d.headRevisionId,
      })
    )
      title = d.title;
    else if (d.publicationId) {
      const p = await access.publication(tx, actor, state, id, d.publicationId);
      if (p) title = displayTitle(p);
    }
    if (typeof title !== "string" || !title) return null;
    return {
      type: "document",
      id,
      // DG-523: a legacy title over 512 characters is shown shortened.
      title: shownTitle(title),
      kind: d.kind,
      place: visibleFolderPath(facts, actor, state.now, d.folderId),
      root: false,
      owners: [d.ownerId],
    };
  }

  /** The pins of `list` the caller may read, in order. */
  async function resolve(tx, actor, state, list) {
    const out = [];
    for (const pin of list) {
      const found =
        pin.type === "folder"
          ? await folderPin(tx, actor, state, pin.id)
          : await documentPin(tx, actor, state, pin.id);
      if (found) out.push(found);
    }
    return out;
  }

  /** `{ items }`: each pin with its owner, left out when the caller owns it. */
  async function answer(tx, actor, found) {
    const owners = found.map((p) =>
      p.owners.includes(actor.id) ? null : (p.owners[0] ?? null),
    );
    const names = await people(tx, owners);
    return {
      items: found.map((p, i) => {
        const item = {
          type: p.type,
          id: p.id,
          title: p.title,
          kind: p.kind,
          place: p.place,
        };
        const owner = owners[i] && names.get(owners[i]);
        if (owner) item.owner = owner;
        return item;
      }),
    };
  }

  return Object.freeze({
    /** GET /api/v1/me/pins: `{ items }`; never writes. */
    pins({ actor, apiKey = false }) {
      homeActor(actor, apiKey);
      return c.store
        .read(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const { rows } = await tx.query(
            "SELECT pins FROM public.home_pins WHERE subject_id = $1",
            [actor.id],
          );
          const found = await resolve(
            tx,
            actor,
            state,
            storedPins(rows[0]?.pins),
          );
          return answer(tx, actor, found);
        })
        .catch(capacity);
    },

    /** PUT /api/v1/me/pins: replaces the whole list; answers as `pins`. */
    setPins({ actor, items, apiKey = false }) {
      homeActor(actor, apiKey);
      const list = requirePinList(items);
      return c.store
        .transaction(async (tx) => {
          const state = await c.authenticate(tx, actor);
          const found = await resolve(tx, actor, state, list);
          if (found.some((p) => p.root)) throw refused("area");
          await tx.query(
            `INSERT INTO public.home_pins AS p (subject_id, pins)
             VALUES ($1, $2::jsonb)
             ON CONFLICT (subject_id)
             DO UPDATE SET pins = EXCLUDED.pins, updated_at = clock_timestamp()`,
            [
              actor.id,
              JSON.stringify(found.map(({ type, id }) => ({ type, id }))),
            ],
          );
          return answer(tx, actor, found);
        })
        .catch(capacity);
    },
  });
}

/** Which named refusal of `setPins` `error` is (`limit`, `area`), if any. */
export function pinRefusal(error) {
  return error?.name === "StoreError" && error.code === "invalid-input"
    ? (error.pinRule ?? null)
    : null;
}
