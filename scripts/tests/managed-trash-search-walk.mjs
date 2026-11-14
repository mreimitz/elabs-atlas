/**
 * Enterprise recovery proof: a real tombstone outside the first authorized page is found and
 * restored. All writes stay in this actor's new Personal fixture folder. The test does not
 * assume tombstone ordering or bypass permissions, and leaves cleanup to the disposable DB.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

/** The active organization pack's stored theme names (`ATLAS_PACK`; the default pack when unset). */
const PACK = loadOrganizationPack({ log: null });
const LIGHT = PACK.manifest.theme.schemes.light;
const DARK = PACK.manifest.theme.schemes.dark;

export async function runTrashSearchWalk(
  origin,
  { admin, api, check, shot, preferTheme },
) {
  const stamp = randomUUID().slice(0, 8);
  const label = `Trash search ${stamp}`;
  const requireSetup = (name, condition, detail = "") => {
    check(name, condition, detail);
    if (!condition) throw new Error(`${name}: ${detail}`);
  };
  const area = await api(admin, "GET", "/api/v1/personal?limit=1");
  requireSetup(
    `${label}: the actor reads their own Personal root`,
    area.status === 200 && typeof area.body?.root?.id === "string",
    `${area.status}`,
  );
  const folder = await api(admin, "POST", "/api/v1/folders", {
    parentId: area.body.root.id,
    name: label,
    accessMode: "inherited",
    grants: [],
  });
  requireSetup(
    `${label}: the actor creates their own isolated fixture folder`,
    folder.status === 201 && typeof folder.body?.id === "string",
    `${folder.status} ${folder.body?.code ?? ""}`,
  );
  const seeded = [];
  // 51 known seeds guarantee at least one is outside any page of at most50, even if this
  // authorized Trash already contains unrelated fixtures. No assumed ID/date ordering.
  for (let n = 0; n < 51; n += 1) {
    const title = `${label} target ${String(n).padStart(2, "0")}`;
    const created = await api(admin, "POST", "/api/v1/documents", {
      folderId: folder.body.id,
      title,
      kind: "doc",
      yaml: `# ${title}\n\nRecovery fixture ${stamp}.\n`,
      schemaVersion: "1",
      dependencySelections: [],
    });
    requireSetup(
      `${label}: fixture ${n + 1} is created under ordinary ownership`,
      created.status === 201 && typeof created.body?.id === "string",
      `${created.status} ${created.body?.code ?? ""}`,
    );
    const current = await api(
      admin,
      "GET",
      `/api/v1/documents/${created.body.id}`,
    );
    requireSetup(
      `${label}: fixture ${n + 1} has a current ETag`,
      current.status === 200 && typeof current.etag === "string",
      `${current.status}`,
    );
    const removed = await api(
      admin,
      "DELETE",
      `/api/v1/documents/${created.body.id}`,
      undefined,
      { "If-Match": current.etag },
    );
    requireSetup(
      `${label}: fixture ${n + 1} is soft deleted`,
      removed.status === 204,
      `${removed.status} ${removed.body?.code ?? ""}`,
    );
    seeded.push({ id: created.body.id, title });
  }
  const first = await api(admin, "GET", "/api/v1/deleted-documents?limit=50");
  const firstIds = new Set((first.body?.items ?? []).map((item) => item.id));
  const target = seeded.find((item) => !firstIds.has(item.id));
  requireSetup(
    `${label}: a known authorized seed is outside the actual first page`,
    first.status === 200 && Boolean(first.body?.nextCursor) && Boolean(target),
    `${first.status}, first page ${firstIds.size}, next cursor ${Boolean(first.body?.nextCursor)}`,
  );

  for (const theme of [LIGHT, DARK]) {
    await preferTheme(admin, theme);
    await admin.goto(`${origin}/#m/trash`, { waitUntil: "domcontentloaded" });
    await admin.reload({ waitUntil: "domcontentloaded" });
    const trash = admin.locator('[data-slot="managed-trash"]');
    const search = trash.getByRole("textbox", {
      name: "Search deleted assets and original locations",
    });
    await expect(search).toBeVisible({ timeout: 60000 });
    await expect
      .poll(
        async () => {
          const text = await trash.innerText();
          return text.includes(
            "Showing loaded items, sorted within each list.",
          );
        },
        { timeout: 30000 },
      )
      .toBe(true);
    await expect(
      trash
        .locator('[data-slot="managed-trash-item"]')
        .filter({ hasText: target.title }),
    ).toHaveCount(0);

    let held = false;
    let release;
    const latch = new Promise((resolve) => {
      release = resolve;
    });
    const nextPage = (url) =>
      url.pathname === "/api/v1/deleted-documents" &&
      url.searchParams.has("cursor");
    const holdOnePage = async (route) => {
      if (!held) {
        held = true;
        await latch;
      }
      await route.continue();
    };
    await admin.route(nextPage, holdOnePage);
    try {
      await search.fill(target.title);
      await expect.poll(() => held, { timeout: 30000 }).toBe(true);
      await expect(
        trash.getByText(
          "Searching all authorized Trash pages… Results are still arriving.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(
        trash.getByText("No deleted items match these filters.", {
          exact: true,
        }),
      ).toHaveCount(0);
      check(
        `${label}: ${theme} does not claim no results while a later page is pending`,
        true,
      );
      release();
      const row = trash
        .locator('[data-slot="managed-trash-item"]')
        .filter({ hasText: target.title });
      await expect(row).toHaveCount(1, { timeout: 60000 });
      await expect(row).toBeVisible();
      await expect(row).toContainText("Document");
      await expect(
        row.getByRole("button", {
          name: `Restore ${target.title}`,
          exact: true,
        }),
      ).toBeEnabled();
      check(
        `${label}: ${theme} finds the actual seed beyond the first page`,
        true,
      );
      await shot(admin, `trash-search-beyond50-${theme}`);
    } finally {
      release();
      await admin.unroute(nextPage, holdOnePage);
    }
  }

  const trash = admin.locator('[data-slot="managed-trash"]');
  const targetRow = trash
    .locator('[data-slot="managed-trash-item"]')
    .filter({ hasText: target.title });
  const [restored] = await Promise.all([
    admin.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname ===
          `/api/v1/documents/${target.id}/restore-deleted`,
      { timeout: 30000 },
    ),
    targetRow
      .getByRole("button", { name: `Restore ${target.title}`, exact: true })
      .click(),
  ]);
  requireSetup(
    `${label}: the authorized UI restore succeeds`,
    restored.status() === 200,
    `${restored.status()}`,
  );
  await expect(targetRow).toHaveCount(0, { timeout: 30000 });
  const readable = await api(admin, "GET", `/api/v1/documents/${target.id}`);
  requireSetup(
    `${label}: restored content is readable in its original fixture folder`,
    readable.status === 200 &&
      readable.body?.folderId === folder.body.id &&
      readable.body?.title === target.title,
    `${readable.status} ${readable.body?.folderId ?? "no folder"}`,
  );
  await preferTheme(admin, LIGHT);
}
