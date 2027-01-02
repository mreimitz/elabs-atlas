import { BRAND_BROKEN, StoreError } from "./store-errors.mjs";
import {
  areaSlotsOf,
  catalogPlace,
  mayBePublic,
} from "./catalog-documents.mjs";
import {
  BRAND_KINDS,
  FOLDER_SYSTEM_PUBLIC_RULE,
  OFF_BRAND_PUBLIC_RULE,
  RULE_SETTING,
  brandFacts,
} from "./brand-mode.mjs";
import { redrawText } from "./brand-redraw.mjs";
import { brandSettingsIn } from "./brand-settings-services.mjs";
import {
  followerIndex,
  loadDesignEntries,
  resolveSubject,
} from "./design-resolution.mjs";
import { evaluatePolicy } from "./policy.mjs";
import { shownTitle } from "./shown-title.mjs";
import { isUnfinishedFinding } from "./story-save-problems.mjs";
import { publicationReader, resolveTemplate } from "./story-templates.mjs";
import { MAX_FOLDER_DESIGN_BATCH } from "./repositories/folder-design-systems.mjs";

/** The design kind whose workspace default an asset of each brand kind is redrawn with. */
const DEFAULT_KIND = Object.freeze({
  story: "story-template",
  doc: "document-design",
  diagram: "theme",
});
/** The reader for whom every design is there (`chosenSystem`). */
const everyDesign = async () => true;
/** The texts one statement of `requireMoveIntoPublic` reads. */
const MOVE_TEXTS = 50;
/** The refused assets `requireMoveIntoPublic` asks for one the mover may read. */
const MOVE_SHOWN_TRIES = 50;
/** The rule of a move refused for something the mover may not read: which one it is, or why, is not said. */
export const PUBLIC_MOVE_RULE = "public-move-refused";
/** The rule of a move refused for something in the Trash that the mover may see there. */
export const PUBLIC_MOVE_TRASHED_RULE = "public-move-trashed";
/**
 * The errors that leave open whether the mover sees an item: it needs more than the whole read
 * budget, or the transaction has no folder members left to read (service-context.mjs `load`),
 * which a fresh budget does not give back. They count as "not seen": the refusal found already
 * stands, told by the neutral rule. Only for these questions: anywhere else they surface, and
 * the move is not decided.
 */
const UNDECIDED = Object.freeze(["read-budget-exceeded", "capacity-exceeded"]);
/** The refusals that mean the mover does not see an item of the Trash. */
const NOT_SEEN = Object.freeze([
  "not-found",
  "forbidden",
  "invalid-scope",
  "dependency-denied",
  ...UNDECIDED,
]);

/**
 * `refusal` for a person who may not read the text it is about: it names `documentId` instead,
 * tells nothing of the text (no colour values) and offers no redraw. The rule, the setting,
 * whether the brand line can be read and a design system the person may read stay. The one place
 * this is decided, for an approval (review-services.mjs) and a folder publication (folder-publication-services.mjs).
 */
export function withoutText(refusal, documentId) {
  refusal.brandRefusal = Object.freeze({
    ...refusal.brandRefusal,
    documentId,
    redraw: false,
    colourValues: [],
  });
  return refusal;
}

/**
 * DG-610 (slice A): the one brand check of everything that goes to Public: a submission, its
 * approval, a folder publication (folder-publication-services.mjs), every publication itself
 * (`requireBrand` in review-services.mjs) and a move into the Public tree
 * (`requireMoveIntoPublic`). See docs/managed-platform-contract.md, "Brand mode
 * and Public". What publishes decides again and is authoritative: a setting switched off since
 * the request refuses it.
 *
 * `publicBrandCheck(tx, c, actor, state)` returns `async ({ documentId, facts, folderId })`,
 * with `facts` the text's `brandFacts` (brand-mode.mjs). It answers null when the text may go to
 * `folderId`, else the refusal (`StoreError("invalid-input")` with `rule`, as every placement
 * refusal, 400) carrying `brandRefusal`:
 * `{ documentId, designSystem: { id, name } | null, setting, redraw, colourValues }`.
 * One check serves many texts of one transaction: it reads each folder, each package, the
 * settings and the workspace's designs once.
 *
 * - Only a target in the Public tree is checked (catalog-documents.mjs `catalogPlace`); sharing
 *   with people is never checked. Only the kinds with a brand mode (brand-mode.mjs
 *   `BRAND_KINDS`) are checked.
 * - `off-brand-public`: the text says `brand: off` and `offBrandPublic` is off; or its brand line
 *   cannot be read (`facts.broken`), whatever the settings: nobody knows what it means, so it is
 *   never public, and no redraw is offered.
 * - `folder-design-system-public`: `folderSystemsPublic` is off and the text is drawn with a design
 *   package whose document lies outside the Design area. A text without a design choice of its own
 *   follows the nearest setting of the target folder. One that names a design is drawn with what the
 *   design resolver finds for that name (`chosenSystem`). An off-brand refusal names the followed
 *   system only: what a name stands for is not looked up for it.
 * - `designSystem` names that package only to an `actor` who may read it; to anyone else the
 *   refusal stands and names none.
 * - `colourValues`: the literal colour values in the text (brand-mode.mjs `brandFacts`; none when
 *   its brand line cannot be read, which is then the only reason), and
 *   `redraw` whether "Redraw with Corporate" could make the asset acceptable: only without any.
 *   A submission and an approval then answer `redraw` only when the redraw succeeds
 *   (`officialRedraw`, `requireBrand` in review-services.mjs); a folder publication and a move
 *   take no redraw themselves, so theirs says only that no colour value stands in the way.
 *
 * Reads only; writes nothing. The caller has authorized the submission or publication already.
 */
export function publicBrandCheck(tx, c, actor, state) {
  return publicBrandRules(tx, c, actor, state).check;
}
/**
 * The parts of `publicBrandCheck`: `check` itself; `systemOf(packageId)`, the design system a
 * folder names when it lies outside the Design area, else null; `mayRead(documentId)`, whether
 * `actor` may read that document now; `settings()`, the workspace's brand settings.
 */
function publicBrandRules(tx, c, actor, state) {
  const systems = new Map(),
    places = new Map(),
    shown = new Map(),
    chosen = new Map(),
    packages = new Map();
  let settings = null,
    designs = null;
  const once = async (memo, key, read) => {
    if (!memo.has(key)) memo.set(key, await read());
    return memo.get(key);
  };
  const brandSettings = async () =>
    (settings ??= await brandSettingsIn(tx, c.settings.tenantId));
  /** The nearest design system of `folderId` that lies outside the Design area, or null. */
  async function folderSystemOf(folderId) {
    if (typeof tx?.folderDesignSystems?.nearest !== "function") return null;
    const setting = (await tx.folderDesignSystems.nearest([folderId])).get(
      folderId,
    );
    return setting?.packageId ? systemOf(setting.packageId) : null;
  }
  /**
   * Design package `packageId` as `{ id, name }` when it lies outside the Design area, or null.
   * One in the Trash is no design system to draw with; `trashed` counts it too.
   */
  async function systemOf(packageId, { trashed = false } = {}) {
    const row = (
      await tx.query(
        `SELECT folder_id,title FROM documents WHERE id=$1${trashed ? "" : " AND deleted_at IS NULL"}`,
        [packageId],
      )
    ).rows[0];
    if (!row) return null;
    if (
      row.folder_id !== null &&
      (await areaSlotsOf(tx, c, state, row.folder_id)).includes("design-root")
    )
      return null;
    return {
      id: packageId,
      name: shownTitle(String(row.title ?? "")),
    };
  }
  /** The workspace's designs and the package each belongs to, read once. */
  async function loadDesigns() {
    const loaded = await loadDesignEntries(tx, c.settings.tenantId);
    return {
      loaded,
      memberships: await tx.designRecords.packageMemberships([
        ...loaded.current.keys(),
      ]),
    };
  }
  /**
   * The design system outside the Design area that a text making `choice` (brand-mode.mjs
   * `brandFacts`) is drawn with, or null: the package of the design, for a diagram of the theme,
   * that the resolver draws the published text with now. A name, or a pinned version, that is not
   * there stands for no design, so it has none. A package in the Trash counts: its designs stay
   * live, and a text that names one is still drawn with it. Every design is looked at, readable
   * to `actor` or not: this decides no right, and `refusal` names only a system the actor may read.
   */
  async function chosenSystem(choice) {
    designs ??= await loadDesigns();
    const { loaded, memberships } = designs,
      index = await followerIndex(tx, loaded, {
        readable: everyDesign,
        subjects: [choice],
      }),
      drawn = await resolveSubject(choice, index, { view: "live" }),
      { publicationId } =
        (choice.kind === "diagram" ? drawn.theme : drawn.design) ?? {},
      member = memberships.get(
        index.byPublication.get(publicationId)?.documentId,
      );
    return member
      ? once(packages, member.packageDocumentId, () =>
          systemOf(member.packageDocumentId, { trashed: true }),
        )
      : null;
  }
  /** The facts of `actor`'s `action` on `resource`, or null when it is not there for them. */
  async function factsOf(action, resource) {
    try {
      return await c.load(tx, actor, state, action, resource);
    } catch (error) {
      if (error instanceof StoreError && error.code === "not-found")
        return null;
      throw error;
    }
  }
  /** Whether `actor` may read document `documentId` now: its head, or what it published. */
  async function mayRead(documentId) {
    if (!actor) return false;
    const may = (facts, action, resource) =>
      evaluatePolicy({ facts, actor, now: state.now, action, resource })
        .allowed;
    const resource = { kind: "document", id: documentId },
      facts = await factsOf("document.read", resource),
      row = facts?.documents?.[documentId];
    if (!row) return false;
    if (
      may(facts, "document.read", {
        ...resource,
        revisionId: row.headRevisionId,
      })
    )
      return true;
    if ((row.publicationId ?? null) === null) return false;
    const publication = { kind: "publication", id: row.publicationId },
      read = await factsOf("publication.read", publication);
    return read !== null && may(read, "publication.read", publication);
  }
  async function refusal(rule, documentId, system, { broken, colourValues }) {
    const named =
      system !== null &&
      (await once(shown, system.id, () => mayRead(system.id)));
    return Object.assign(new StoreError("invalid-input"), {
      rule,
      brandRefusal: Object.freeze({
        documentId,
        designSystem: named ? { ...system } : null,
        setting: RULE_SETTING[rule],
        redraw: !broken && colourValues.length === 0,
        // A line that says nothing is why, whatever colours stand in the text. The browser tells
        // that case by `redraw` false without a colour (folder-publications.ts `brandLineWrong`).
        colourValues: broken ? [] : [...colourValues],
        ...(broken ? { [BRAND_BROKEN]: broken } : {}),
      }),
    });
  }
  /** `follows`: the design system the text would follow, when the caller knows it already. */
  async function check({ documentId, facts, folderId, follows }) {
    if (facts === null || folderId == null) return null;
    // What could refuse comes first: the text's own brand, then the folder system it follows, then
    // the design it names. A text with none of them is never refused, so it reads no folder
    // area: an older schema without area slots (before migration 019) submits as before.
    const system = !facts.follows
      ? null
      : follows !== undefined
        ? follows
        : await once(systems, folderId, () => folderSystemOf(folderId));
    if (!facts.off && !facts.broken && system === null && !facts.choice)
      return null;
    const place = await once(places, folderId, () =>
      catalogPlace(tx, c, state, folderId),
    );
    if (place !== "public") return null;
    if (facts.broken)
      return refusal(OFF_BRAND_PUBLIC_RULE, documentId, system, facts);
    const allowed = await brandSettings();
    if (facts.off && !allowed.offBrandPublic)
      return refusal(OFF_BRAND_PUBLIC_RULE, documentId, system, facts);
    if (allowed.folderSystemsPublic) return null;
    const drawnWith = facts.choice
      ? await once(chosen, JSON.stringify(facts.choice), () =>
          chosenSystem(facts.choice),
        )
      : system;
    return drawnWith === null
      ? null
      : refusal(FOLDER_SYSTEM_PUBLIC_RULE, documentId, drawnWith, facts);
  }
  return { check, systemOf, mayRead, settings: brandSettings };
}

/**
 * DG-610: `text` (a `kind` of BRAND_KINDS) drawn with the workspace's official default design
 * system, for its Public copy: `redrawText`'s answer (brand-redraw.mjs), with `design`, the name
 * of that default, when it succeeds.
 *
 * The default is the design the administrators chose for the kind (design-resolution.mjs
 * `loadDesignEntries`), by its current publication, and `actor` must be allowed to read it:
 * without one, or for anyone else, the answer is `no-default-system`. Only its name is used, so
 * a newer version of the same default is the same design.
 *
 * A story whose design changes is checked against the new one, as a template's own migration is:
 * one that would not be valid, or not finished, is not redrawn (`invalid-content`). Documents and
 * diagrams compile against no design. `inspect` is the content engine's `inspectContent`.
 *
 * Reads only. Asked after a refusal without colour values, or for a proposal that stores its
 * redraw, so an ordinary submission or approval reads none of this.
 */
export async function officialRedraw(
  tx,
  c,
  actor,
  state,
  { kind, text, inspect },
) {
  const none = { ok: false, reason: "no-default-system", colourValues: [] };
  if (!BRAND_KINDS.includes(kind) || !tx.designRecords) return none;
  const designKind = DEFAULT_KIND[kind],
    { current, chosen } = await loadDesignEntries(tx, c.settings.tenantId),
    entry = current.get(chosen[designKind]),
    readable = publicationReader(c, tx, actor, state);
  if (
    entry?.kind !== designKind ||
    !(await readable({ publicationId: entry.publicationId }))
  )
    return none;
  const redrawn = redrawText({ kind, text, design: entry.name });
  if (!redrawn.ok) return redrawn;
  if (kind === "story" && redrawn.changed) {
    const template = await resolveTemplate(tx, { name: entry.name, readable });
    if (!template) return none;
    const inspection = await inspect({
      kind,
      yamlText: redrawn.text,
      presentationTemplate: { manifest: template.manifest },
    });
    if (
      inspection.canPublish !== true ||
      (inspection.issues ?? []).some(isUnfinishedFinding)
    )
      return { ok: false, reason: "invalid-content", colourValues: [] };
  }
  return { ...redrawn, design: entry.name };
}

const ruleRefusal = (rule) =>
  Object.assign(new StoreError("invalid-input"), { rule });

/**
 * DG-610: refuses (400, rule `folder-design-system-public`, no `brandRefusal`: it is about no
 * asset) naming design package `packageId` as the design system of folder `folderId` in the
 * Public tree while `folderSystemsPublic` is off, when that package lies outside the Design
 * area: what `publicBrandCheck` would refuse every asset following it. `facts` are the
 * folder's, loaded for the rights decision the caller made before.
 */
export async function requireFolderSystemInPublic(
  tx,
  c,
  actor,
  state,
  { facts, folderId, packageId },
) {
  if (
    !mayBePublic(facts, folderId) ||
    (await catalogPlace(tx, c, state, folderId)) !== "public"
  )
    return;
  const rules = publicBrandRules(tx, c, actor, state);
  if ((await rules.settings()).folderSystemsPublic) return;
  if ((await rules.systemOf(packageId, { trashed: true })) !== null)
    throw ruleRefusal(FOLDER_SYSTEM_PUBLIC_RULE);
}

/**
 * How deep folders in the Trash are followed: not the depth limit of folders, since earlier moves
 * may have taken them below it. The same as where a move loads its facts (facts.mjs).
 */
const TRASH_DEPTH = 256;
/**
 * The folders in the Trash below the live folders `folderIds`, at any depth: a Map from folder
 * ID to its Trash entry (`deleted_root_id`). They move along untouched and come back in their
 * new place, and are no part of a live subtree (read-models.mjs `walk`). One statement; more
 * folders than a live subtree may have is `read-budget-exceeded`, as it is there. So is one nested
 * deeper than TRASH_DEPTH.
 */
async function trashedBelow(tx, limits, folderIds) {
  const { rows } = await tx.query(
    `WITH RECURSIVE trashed AS (
      SELECT f.id,f.deleted_root_id,1 AS depth FROM folders f WHERE f.parent_id=ANY($1::uuid[]) AND f.deleted_at IS NOT NULL
      UNION ALL
      SELECT f.id,f.deleted_root_id,t.depth+1 FROM folders f JOIN trashed t ON f.parent_id=t.id WHERE t.depth<=$2
    ) SELECT id,deleted_root_id,depth FROM trashed LIMIT $3`,
    [folderIds, TRASH_DEPTH, limits.maxClosureNodes + 1],
  );
  if (
    rows.length > limits.maxClosureNodes ||
    rows.some((row) => row.depth > TRASH_DEPTH)
  )
    throw new StoreError("read-budget-exceeded");
  return new Map(rows.map((row) => [row.id, row.deleted_root_id]));
}

/**
 * Whether `actor` sees an item of the Trash: `{ folder(id), document(id, folderId) }`, with
 * `trashed` the folders in the Trash (`trashedBelow`). The rights are those the Trash lists by
 * (deletion-services.mjs, folder-trash.mjs):
 *
 * - a folder: `folder.delete` under its Trash entry, for the entry and for the folder itself;
 * - a document: `document.deleted.read`. One in a folder in the Trash is not listed by itself,
 *   its entry is: that folder must be seen, and the document is then decided with every folder
 *   and every other document of the Trash counted as back. Those of other Trash entries too,
 *   which a restore of this entry leaves in the Trash, so this is not quite what a restore
 *   decides. It is safe: the move is refused whatever is answered here, only what the refusal
 *   tells depends on it, and counting something as back changes no role. The rights on
 *   the document's folder and on the document itself (a private one: its author alone) are
 *   still decided in full.
 *
 * Each decision has the whole read budget again, as every item of a folder's restore has; one
 * that cannot be decided is "not seen" (UNDECIDED).
 */
function trashSeenBy(tx, c, actor, state, trashed) {
  const folders = new Map();
  async function may(action, resource, operation, back = (facts) => facts) {
    try {
      const facts = await c.load(
        tx,
        actor,
        { ...state, readBudget: { ...state.readBudget } },
        action,
        resource,
      );
      return evaluatePolicy({
        facts: back(facts),
        actor,
        now: state.now,
        action,
        resource,
        operation,
      }).allowed;
    } catch (error) {
      if (error instanceof StoreError && NOT_SEEN.includes(error.code))
        return false;
      throw error;
    }
  }
  async function folder(id) {
    if (!folders.has(id)) {
      const root = trashed.get(id);
      folders.set(
        id,
        (id === root || (await folder(root))) &&
          (await may(
            "folder.delete",
            { kind: "folder", id },
            { trashRootId: root },
          )),
      );
    }
    return folders.get(id);
  }
  const live = (records, not) =>
    Object.fromEntries(
      Object.entries(records ?? {}).map(([id, row]) => [
        id,
        row && id !== not ? { ...row, deletedAt: null } : row,
      ]),
    );
  return {
    folder,
    async document(id, folderId) {
      const resource = { kind: "document", id };
      if (!trashed.has(folderId)) return may("document.deleted.read", resource);
      return (
        (await folder(folderId)) &&
        may("document.deleted.read", resource, undefined, (facts) => ({
          ...facts,
          folders: live(facts.folders),
          documents: live(facts.documents, id),
        }))
      );
    },
  };
}

/**
 * DG-610: refuses (400) moving `resource` (`{ kind: "folder" | "document", id }`) from outside
 * the Public tree into it when something that moves may not stand there: a document whose
 * current publication `publicBrandCheck` refuses, or, in a moved folder, a folder that itself
 * names a design system outside the Design area while `folderSystemsPublic` is off (whether or
 * not anything there is published). `facts` are the move's own (`resource.move`), and the
 * caller has decided the mover's rights already. A move within Public, or out of it, asks
 * nothing.
 *
 * The folders still stand in their old place here, so the design system a document follows
 * after the move is worked out: the nearest setting when it comes from inside the moved
 * folder, else the destination's.
 *
 * What lies in the Trash inside a moved folder is asked the same: it moves along and comes
 * back published where it lies, and a restore asks nothing. No lock is needed for it: a move,
 * a deletion and a restore each hold the policy row exclusively (`policyMutation`).
 *
 * The refusal is the first of these: that of a refused document the mover may read; the rule
 * alone for a moved folder's own design system (the mover owns every moved folder);
 * PUBLIC_MOVE_TRASHED_RULE for a document in the Trash the mover sees there, with its
 * `brandRefusal`, then alone for a folder there that names a design system; PUBLIC_MOVE_RULE
 * alone, which tells nothing more, not that it is about the Trash either. What the mover may
 * read or see is asked for the first MOVE_SHOWN_TRIES refused, living and trashed together.
 *
 * Bounded: nothing is read when the destination is not in Public (a text with a broken brand line
 * is refused whatever the settings, so they spare no read); the folders in the Trash are one
 * statement, the publications one, and the texts one per MOVE_TEXTS.
 */
export async function requireMoveIntoPublic(
  tx,
  c,
  actor,
  state,
  { facts, resource, destinationFolderId },
) {
  const inPublic = async (folderId) =>
    mayBePublic(facts, folderId) &&
    (await catalogPlace(tx, c, state, folderId)) === "public";
  const folder = resource.kind === "folder",
    from = folder ? resource.id : facts.documents[resource.id].folderId;
  if (!(await inPublic(destinationFolderId)) || (await inPublic(from))) return;
  const rules = publicBrandRules(tx, c, actor, state),
    settings = await rules.settings();
  const tree = folder ? facts.subtrees[resource.id] : null,
    living = tree?.folderIds ?? [],
    { limits } = c.settings,
    trashed = folder ? await trashedBelow(tx, limits, living) : new Map(),
    // The living folders first, then those in the Trash.
    moved = new Set([...living, ...trashed.keys()]);

  // The design system each folder's documents follow after the move, read once per package.
  const nearest = new Map(),
    starts = [...moved, destinationFolderId];
  if (typeof tx.folderDesignSystems?.nearest === "function")
    for (let n = 0; n < starts.length; n += MAX_FOLDER_DESIGN_BATCH)
      for (const [id, found] of await tx.folderDesignSystems.nearest(
        starts.slice(n, n + MAX_FOLDER_DESIGN_BATCH),
      ))
        nearest.set(id, found);
  const systems = new Map(),
    followed = async (folderId) => {
      const own = moved.has(folderId) ? nearest.get(folderId) : undefined,
        found = moved.has(own?.folderId)
          ? own
          : nearest.get(destinationFolderId);
      if (!found?.packageId) return null;
      if (!systems.has(found.packageId))
        systems.set(found.packageId, await rules.systemOf(found.packageId));
      return systems.get(found.packageId);
    };

  const documents = (tree?.documentIds ?? [resource.id])
      .map((id) => facts.documents[id])
      .filter((d) => BRAND_KINDS.includes(d.kind) && d.deletedAt == null),
    // The living ones first, then those in the Trash.
    published =
      documents.length || moved.size
        ? (
            await tx.query(
              "SELECT d.id,p.revision_id,d.kind,d.folder_id,d.deleted_at IS NOT NULL AS trashed FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.publication_id IS NOT NULL AND ((d.id=ANY($1::uuid[]) AND d.deleted_at IS NULL) OR (d.folder_id=ANY($2::uuid[]) AND d.deleted_at IS NOT NULL AND d.kind=ANY($3::text[]))) ORDER BY trashed,d.id LIMIT $4",
              [
                documents.map((d) => d.id),
                [...moved],
                BRAND_KINDS,
                documents.length + limits.maxClosureNodes + 1,
              ],
            )
          ).rows
        : [];
  if (published.filter((row) => row.trashed).length > limits.maxClosureNodes)
    throw new StoreError("read-budget-exceeded");
  const seen = trashSeenBy(tx, c, actor, state, trashed);
  let hidden = false,
    inTrash = null,
    tries = 0;
  // A refused asset ends the move, so what asking for it costs is not charged to it.
  const shownToMover = async (d) => {
    if (d.visibility === "private" && d.authorId !== actor.id) return false;
    if (++tries > MOVE_SHOWN_TRIES) return false;
    try {
      return await publicBrandRules(tx, c, actor, {
        ...state,
        readBudget: { ...state.readBudget },
      }).mayRead(d.id);
    } catch (error) {
      if (error instanceof StoreError && UNDECIDED.includes(error.code))
        return false;
      throw error;
    }
  };
  for (let n = 0; n < published.length && !inTrash; n += MOVE_TEXTS) {
    const some = published.slice(n, n + MOVE_TEXTS),
      texts = await tx.folderPublications.sourceBytes(
        some.map((row) => row.revision_id).filter((id) => id !== null),
      );
    for (const row of some) {
      const text = texts.get(row.revision_id)?.sourceBytes;
      // Never moved unchecked: a text that is not there is a fault, not an answer.
      if (text == null) throw new StoreError("unavailable");
      const refusal = await rules.check({
        documentId: row.id,
        facts: brandFacts(row.kind, Buffer.from(text).toString("utf8")),
        folderId: destinationFolderId,
        follows: folder
          ? await followed(row.folder_id)
          : await followed(destinationFolderId),
      });
      if (!refusal) continue;
      if (!row.trashed) {
        if (await shownToMover(facts.documents[row.id])) throw refusal;
      } else if (
        ++tries <= MOVE_SHOWN_TRIES &&
        (await seen.document(row.id, row.folder_id))
      ) {
        // Its own rule, and nothing of its text: seeing it in the Trash is not reading it.
        inTrash = withoutText(refusal, row.id);
        inTrash.rule = PUBLIC_MOVE_TRASHED_RULE;
        break;
      }
      hidden = true;
    }
  }
  if (
    folder &&
    !settings.folderSystemsPublic &&
    typeof tx.folderDesignSystems?.ownPackages === "function"
  ) {
    const own = await tx.folderDesignSystems.ownPackages([...moved]),
      outside = new Map();
    for (const id of moved) {
      const packageId = own.get(id);
      if (packageId === undefined) continue;
      if (!outside.has(packageId))
        outside.set(
          packageId,
          (await rules.systemOf(packageId, { trashed: true })) !== null,
        );
      if (!outside.get(packageId)) continue;
      if (!trashed.has(id)) throw ruleRefusal(FOLDER_SYSTEM_PUBLIC_RULE);
      if (inTrash) break;
      if (++tries <= MOVE_SHOWN_TRIES && (await seen.folder(id)))
        inTrash = ruleRefusal(PUBLIC_MOVE_TRASHED_RULE);
      else hidden = true;
    }
  }
  if (inTrash) throw inTrash;
  if (hidden) throw ruleRefusal(PUBLIC_MOVE_RULE);
}
