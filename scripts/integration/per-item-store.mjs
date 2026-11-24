// DG-337: the per-item path of the hosted reads, for the database suites
// that compare it with the set path: a store whose every transaction hides
// the set entry points from its read models and repositories, so each
// caller takes its documented per-item fallback (each folder, owner, grant,
// document and revision read on its own). The set path is the only path the
// services configure; nothing in `server/managed/` can build this one. Not a
// test file: imported by managed-read-differential and the suites that used
// to compare the read services' per-item switches (removed in DG-337).

/**
 * The methods that start a set read, by repository: of the read models
 * (`tx.readModels` and every `withMetadataBudget` instance of it), and of
 * the transaction's own repositories. Each caller checks that the method is
 * there and takes its per-item fallback without it:
 *
 *   - `folders.prefetchTree`, `folders.accessTree` (read, project, view
 *     services, the product catalog, the facts loader, the role maps);
 *   - `documents.prefetchRecords` (facts, view services, the product
 *     catalog; and the project services, which without it also skip the
 *     page's texts statement, the release rows statement and the list's
 *     folder tags from its candidates, reading each on its own) and
 *     `documents.prefetchedRows` (project services);
 *   - `subjects.getWithSession` (the session recheck, `service-context.mjs`);
 *   - `projects.followersAndPeople` (project list: `people` and
 *     `followersOf`), `projects.profilesAndFolderTags` and
 *     `projects.profilesByKind` (`attachProfiles`: `attachTags` and each
 *     kind's `profilesOf`);
 *   - `designChanges.piecesAndArtRows` (`pieceRows` and `artRows`).
 *
 * Besides these, a candidate read's `prefetch` option (`listCandidates`
 * and the scans) and its narrowing inputs (NARROWING_INPUTS) are dropped
 * on the per-item path.
 */
export const SET_ENTRY_POINTS = Object.freeze({
  readModels: Object.freeze({
    folders: Object.freeze(["prefetchTree", "accessTree"]),
    documents: Object.freeze(["prefetchRecords", "prefetchedRows"]),
    subjects: Object.freeze(["getWithSession"]),
  }),
  transaction: Object.freeze({
    projects: Object.freeze([
      "followersAndPeople",
      "profilesAndFolderTags",
      "profilesByKind",
    ]),
    designChanges: Object.freeze(["piecesAndArtRows"]),
  }),
});
/** Every set entry point by name (`repository.method`). */
export const SET_ENTRY_POINT_NAMES = Object.freeze(
  Object.values(SET_ENTRY_POINTS).flatMap((repositories) =>
    Object.entries(repositories).flatMap(([repository, methods]) =>
      methods.map((method) => `${repository}.${method}`),
    ),
  ),
);
/**
 * The count name of the folder seed statement (`SEED_FOLDERS_SQL` of
 * `read-models.mjs`): every ancestry and subtree walk (`readAncestry`,
 * `readSubtree`) and a document's folder read (`seedFolders`) enter the
 * folders they have not read, with their owners, grants and people, as one
 * set. No method or switch gates it; the per-item path answers the
 * statement with no rows, its documented fallback (each folder is then read
 * on its own).
 */
export const SEED_STATEMENT = "folders.seedFolders(sql)";
/** Whether `sql` is the folder seed statement (its unique opening). */
export const isSeedStatement = (sql) =>
  typeof sql === "string" &&
  sql.startsWith(
    "SELECT z.batch_bytes,(SELECT array_agg(q.subject_id) FROM (SELECT subject_id FROM folder_owners o WHERE o.folder_id=t.id LIMIT 10001) q) AS batch_owners,",
  ) &&
  sql.includes(" AS batch_grants,") &&
  sql.includes(" AS batch_people,");

/** An input object without the options `keys` names (others unchanged). */
export function withoutKeys(v, keys) {
  if (
    !v ||
    typeof v !== "object" ||
    Object.getPrototypeOf(v) !== Object.prototype ||
    !keys.some((key) => Object.hasOwn(v, key))
  )
    return v;
  return Object.fromEntries(
    Object.entries(v).filter(([key]) => !keys.includes(key)),
  );
}
/** An input without its `prefetch` option (a candidate page's batch read). */
export const withoutPrefetch = (v) => withoutKeys(v, ["prefetch"]);

/**
 * DG-245: the candidate read inputs that leave out what the caller's folder
 * roles deny (`read-services.mjs`, the documents, folders and library scans
 * and search), by read model method: `draftScope`, `searchScope` and (DG-337,
 * the by-kind list and search without the index) `readScope` of
 * `documents.listCandidates`, `ids` of `folders.listAllCandidates`,
 * `folderIds` of `publications.listCandidates`. Only the read services
 * pass them to these methods. Without them every candidate is read and
 * authorized on its own, as before DG-245.
 */
export const NARROWING_INPUTS = Object.freeze({
  "documents.listCandidates": Object.freeze([
    "draftScope",
    "searchScope",
    "readScope",
  ]),
  "folders.listAllCandidates": Object.freeze(["ids"]),
  "publications.listCandidates": Object.freeze(["folderIds"]),
});
/** `repository` without the methods `methods` names (they close over tx). */
export const withoutMethods = (repository, methods) =>
  Object.fromEntries(
    Object.entries(repository).filter(([method]) => !methods.includes(method)),
  );

/** The hidden name of a candidate read's `prefetch` option. */
export const PREFETCH = "prefetch";
/** The hidden name of the candidate reads' narrowing (NARROWING_INPUTS). */
export const NARROWING = "narrowing";
/**
 * Every set entry point, the `prefetch` option, the narrowing and the seed
 * statement.
 */
export const EVERY_SET_READ = Object.freeze([
  ...SET_ENTRY_POINT_NAMES,
  PREFETCH,
  NARROWING,
  SEED_STATEMENT,
]);

/**
 * `models` (a transaction's `readModels`, or one `withMetadataBudget`
 * instance of it) without the read model set entry points `hidden` names
 * (`repository.method`), every method's `prefetch` option dropped when
 * `hidden` names PREFETCH, the narrowing inputs (NARROWING_INPUTS) when it
 * names NARROWING, and every instance it makes the same.
 */
export function perItemModels(models, hidden = EVERY_SET_READ) {
  const dropPrefetch = hidden.includes(PREFETCH),
    dropNarrowing = hidden.includes(NARROWING);
  const out = {};
  for (const [name, value] of Object.entries(models)) {
    if (name === "withMetadataBudget")
      out[name] = (v) => perItemModels(models.withMetadataBudget(v), hidden);
    else if (value && typeof value === "object") {
      const repository = {};
      for (const [method, fn] of Object.entries(value)) {
        if (
          SET_ENTRY_POINTS.readModels[name]?.includes(method) &&
          hidden.includes(`${name}.${method}`)
        )
          continue;
        const dropped = [
          ...(dropPrefetch ? ["prefetch"] : []),
          ...((dropNarrowing && NARROWING_INPUTS[`${name}.${method}`]) || []),
        ];
        repository[method] =
          typeof fn === "function" && dropped.length
            ? (v, ...rest) => fn(withoutKeys(v, dropped), ...rest)
            : fn;
      }
      out[name] = repository;
    } else out[name] = value;
  }
  return out;
}

/**
 * A store whose every transaction `onTransaction(tx)` changes once, before
 * the services see it.
 */
export function wrappedStore(store, onTransaction) {
  const entered = new WeakSet();
  const enter = (tx) => {
    if (!entered.has(tx)) {
      entered.add(tx);
      onTransaction(tx);
    }
    return tx;
  };
  return {
    ...store,
    read: (fn, options) => store.read((tx) => fn(enter(tx)), options),
    transaction: (fn, options) =>
      store.transaction((tx) => fn(enter(tx)), options),
  };
}
/**
 * A store whose every transaction hides the set reads `hidden` names (of
 * EVERY_SET_READ): its read models are `perItemModels`, its repositories
 * lack the named methods, and the folder seed statement (SEED_STATEMENT)
 * answers no rows. Each hidden read then takes its per-item fallback (the
 * callers check for the entry point and read one by one without it); the
 * rest stay set reads. A suite that compares one set read with its
 * fallback hides only that one.
 */
export function hidingStore(store, hidden) {
  for (const name of hidden)
    if (!EVERY_SET_READ.includes(name))
      throw new Error(`Not a set read: ${name}`);
  return wrappedStore(store, (tx) => {
    tx.readModels = perItemModels(tx.readModels, hidden);
    for (const [repository, methods] of Object.entries(
      SET_ENTRY_POINTS.transaction,
    )) {
      const gone = methods.filter((m) => hidden.includes(`${repository}.${m}`));
      if (gone.length && tx[repository] && typeof tx[repository] === "object")
        tx[repository] = withoutMethods(tx[repository], gone);
    }
    // The folder seed statement answers no rows (`seedFolders` then enters
    // nothing and each folder is read on its own).
    if (hidden.includes(SEED_STATEMENT)) {
      const query = tx.query;
      tx.query = (sql, ...rest) =>
        isSeedStatement(sql)
          ? Promise.resolve({ rows: [], rowCount: 0 })
          : query.call(tx, sql, ...rest);
    }
  });
}
/**
 * A store whose every transaction hides every set read (EVERY_SET_READ):
 * each read takes its per-item fallback.
 */
export const perItemStore = (store) => hidingStore(store, EVERY_SET_READ);
