import { randomUUID } from "node:crypto";

/**
 * DG-297 (owner decision 2026-11-01): a Personal area has no fixed folders
 * any more; a new one is its root alone. Many suites used the former fixed
 * children (Diagrams, Documents, Components, Catalog) only as convenient
 * ordinary folders of the person's own area. This helper gives them the
 * same: the Personal root (`folders.ensurePersonalArea`) and, once per root,
 * four ordinary folders with those names, created by the area's owner like
 * any folder (inherited access, the owner as the only owner). They carry no
 * slot and no kind rule, so each suite still proves what it proved about an
 * ordinary folder of the person's own Personal area. The keys are the
 * former slot names so the suites read as before; nothing here is a slot.
 *
 * Answers `{ value, etag, created, children }` with `children` keyed
 * `personal-diagrams`, `personal-documents`, `personal-components`,
 * `personal-catalog`, each the created Folder (`id`, `name`, ...).
 */
const NAMES = Object.freeze({
  "personal-diagrams": "Diagrams",
  "personal-documents": "Documents",
  "personal-components": "Components",
  "personal-catalog": "Catalog",
});
const made = new Map();

export async function personalFolders(folders, { actor, requestId }) {
  const area = await folders.ensurePersonalArea({ actor, requestId });
  const rootId = area.value.id;
  let pending = made.get(rootId);
  if (!pending) {
    pending = (async () => {
      const children = {};
      for (const [key, name] of Object.entries(NAMES))
        children[key] = (
          await folders.create({
            actor,
            // No owners: the caller becomes the only owner.
            input: {
              parentId: rootId,
              name,
              accessMode: "inherited",
              grants: [],
            },
            requestId: randomUUID(),
          })
        ).value;
      return Object.freeze(children);
    })();
    made.set(rootId, pending);
    pending.catch(() => made.delete(rootId));
  }
  return { ...area, children: await pending };
}
