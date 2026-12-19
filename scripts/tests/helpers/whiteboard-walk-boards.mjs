/**
 * DG-541: what the review and the recovery walk share. Alex (the administrator) shares one folder
 * of their Personal area, and every case of a walk gets its own copy of a board in it. Nothing
 * here is checked in a browser; it is all set up through the API, as `admin`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

/** The `wb-small` board, as the fixture holds it. */
export const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);

export const EDITOR = '[data-slot="whiteboard-editor"]';
export const VIEW = '[data-slot="whiteboard-view"]';

/**
 * A folder named `name` that `people` may use: `[{ name, role }]` by display name. The returned
 * `share(people)` changes who may, and `board(label, yaml)` stores a board in it. The folder
 * stands in `admin`'s Personal area unless `parentId` names another parent (`null`: a top-level
 * team folder, where a reader reads approved versions only).
 */
export async function sharedBoards(
  { admin, api, check, folderPrincipal, ownPrincipal, personalRootId },
  name,
  people,
  { parentId } = {},
) {
  const rootId = await personalRootId(admin);
  const self = await ownPrincipal(admin, rootId);
  const known = new Map();
  const grantsFor = async (wanted) => {
    const grants = [{ principal: self, role: "folder-owner" }];
    for (const { name: person, role } of wanted) {
      if (!known.has(person))
        known.set(person, await folderPrincipal(admin, rootId, person));
      const principal = known.get(person);
      if (!principal?.objectId)
        throw new Error(`setup: ${person} was not found`);
      grants.push({ principal, role });
    }
    // A folder owner other than `admin` is named among the owners too.
    const owners = [
      self,
      ...grants
        .slice(1)
        .filter((grant) => grant.role === "folder-owner")
        .map((grant) => grant.principal),
    ];
    return { accessMode: "restricted", owners, grants };
  };
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: parentId === undefined ? rootId : parentId,
    name,
    ...(await grantsFor(people)),
  });
  check(
    `Setup: the folder is shared with ${people.map((p) => `${p.name} (${p.role})`).join(", ")}`,
    folder.status === 201 && typeof folder.body?.id === "string",
    `${folder.status} ${folder.body?.code ?? ""}`,
  );
  const folderId = folder.body.id;
  const documentPath = (id) => `/api/v1/documents/${id}`;
  return {
    folderId,
    /** Changes who may use the folder; `people` as above, nobody else keeps access. */
    async share(wanted) {
      const now = await api(admin, "GET", `/api/v1/folders/${folderId}`);
      const changed = await api(
        admin,
        "PUT",
        `/api/v1/folders/${folderId}/grants`,
        await grantsFor(wanted),
        { "If-Match": now.etag },
      );
      check(
        `Setup: the folder is now shared with ${wanted.map((p) => `${p.name} (${p.role})`).join(", ") || "nobody else"}`,
        changed.status === 200,
        `${changed.status} ${changed.body?.code ?? ""}`,
      );
    },
    /** Stores a board; its ID. */
    async board(label, yaml = SMALL) {
      const made = await api(admin, "POST", "/api/v1/documents", {
        folderId,
        title: label,
        kind: "whiteboard",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      });
      check(
        `Setup: the board "${label}" is stored`,
        made.status === 201 && typeof made.body?.id === "string",
        `${made.status} ${made.body?.code ?? ""}`,
      );
      return made.body.id;
    },
    /** Saves `yaml` as the next revision of `id`, as the folder's owner; the revision's ID. */
    async save(id, yaml) {
      const now = await api(admin, "GET", documentPath(id));
      const saved = await api(
        admin,
        "POST",
        `${documentPath(id)}/revisions`,
        {
          expectedRevisionId: now.body?.headRevisionId,
          yaml,
          schemaVersion: "1",
          summary: "Next version",
          dependencySelections: [],
        },
        { "If-Match": now.etag, "Idempotency-Key": randomUUID() },
      );
      check(
        `Setup: a further version of the board is stored`,
        saved.status === 201,
        `${saved.status} ${saved.body?.code ?? ""}`,
      );
      const after = await api(admin, "GET", documentPath(id));
      return after.body?.headRevisionId;
    },
    /** Every revision of `id`, newest first. */
    async revisionsOf(id) {
      const items = [];
      let cursor = null;
      do {
        const answer = await api(
          admin,
          "GET",
          `${documentPath(id)}/revisions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
        );
        if (answer.status !== 200)
          throw new Error(`revisions of ${id}: ${answer.status}`);
        items.push(...(answer.body?.items ?? []));
        cursor = answer.body?.nextCursor ?? null;
      } while (cursor);
      return items;
    },
  };
}

/** Opens board `id` for reading and waits until it is drawn. `scope`: e.g. `&frame=f1`. */
export async function openBoard(page, origin, id, scope = "") {
  await page.goto(`${origin}/#m/doc/${id}${scope}`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.locator(VIEW)).toHaveAttribute("data-state", "ready", {
    timeout: 60000,
  });
}

/** Opens board `id` and switches to its editor. */
export async function openBoardEditor(page, origin, id) {
  await page.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  const edit = page.locator('[data-slot="managed-document-edit"]');
  await expect(edit).toHaveAccessibleName("Edit", { timeout: 60000 });
  await edit.click();
  await expect(page.locator(EDITOR)).toBeVisible({ timeout: 30000 });
  await expect(page.locator(`${EDITOR} [data-object]`).first()).toBeVisible();
}

/**
 * A browser profile of its own for the person signed in on `page`: their session and settings,
 * and a device storage that no other step has written to.
 */
export async function ownProfile(page, options = {}) {
  return page
    .context()
    .browser()
    .newContext({
      viewport: page.viewportSize(),
      storageState: await page.context().storageState(),
      ...options,
    });
}
