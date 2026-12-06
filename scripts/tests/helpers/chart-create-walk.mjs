/**
 * DG-554: creating a chart from the Create dialog.
 *
 * An author picks Chart in the Create dialog's kind toggle, names it, chooses an empty Personal
 * folder and creates it. The chart opens on its read-only page with the sheet drawn from the
 * default starter (`chart-only`): its headline is the starter's. The server holds a chart of
 * that name in that folder, and the drawn sheet is the same after a reload. The chart editor is
 * not part of this step; its own item owns it.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const SUBMIT = "Create chart and open";
/** The headline the default starter (`chart-only`) draws. */
const HEADLINE = "2 of 6 regions ended the year below the 90 % target";

export async function runChartCreateWalk(
  origin,
  {
    admin: author,
    adminName: authorName,
    api,
    check,
    verify,
    shot,
    homeActions,
    personalRootId,
  },
) {
  const who = authorName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  check(`Setup: ${who} reads the Personal root`, typeof rootId === "string");
  const folderName = `Chart create ${stamp}`;
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: folderName,
    accessMode: "inherited",
    grants: [],
  });
  check(
    `Setup: ${who} has an empty Personal folder`,
    folder.status === 201 && typeof folder.body?.id === "string",
    `${folder.status} ${folder.body?.code ?? ""}`,
  );
  const title = `Chart ${stamp}`;
  const band = await homeActions(author, origin, authorName);
  await band.getByRole("button", { name: "New asset", exact: true }).click();
  const create = author.getByRole("dialog", { name: "Create", exact: true });
  await expect(create).toBeVisible({ timeout: 30000 });
  const chartKind = create
    .getByRole("radiogroup", { name: "What are you making", exact: true })
    .getByRole("radio", { name: "Chart", exact: true });
  await verify(`${who}: the Create dialog offers Chart as a kind`, () =>
    expect(chartKind).toBeVisible({ timeout: 30000 }),
  );
  await chartKind.click();
  await verify(`${who}: Chart is chosen`, () =>
    expect(chartKind).toHaveAttribute("aria-checked", "true"),
  );
  await create.getByRole("textbox", { name: /^Name/ }).fill(title);
  const picker = create.locator('[data-slot="folder-picker"]');
  await picker.click();
  await author
    .getByRole("tree")
    .getByRole("treeitem", { name: new RegExp(`^${folderName}`) })
    .first()
    .click();
  await verify(`${who}: the empty folder is the destination`, () =>
    expect(picker).toContainText(folderName, { timeout: 30000 }),
  );
  await create.getByRole("button", { name: SUBMIT }).click();
  await expect(create).toBeHidden({ timeout: 30000 });
  const page = author.locator('[data-slot="managed-document"]');
  await expect(page).toBeVisible({ timeout: 60000 });
  const id = await page.getAttribute("data-managed-document-id");
  const stored = await api(author, "GET", `/api/v1/documents/${id}`);
  check(
    `${who}: the server holds a chart named "${title}" in the empty folder`,
    stored.status === 200 &&
      stored.body?.kind === "chart" &&
      stored.body?.title === title &&
      stored.body?.folderId === folder.body.id,
    `${stored.status} ${JSON.stringify({
      kind: stored.body?.kind,
      title: stored.body?.title,
    })}`,
  );
  const drawn = (when) =>
    verify(
      `${who}: ${when} the chart's sheet is drawn with the starter's headline`,
      async () => {
        const view = author.locator('[data-slot="chart-asset-view"]');
        await expect(view).toHaveAttribute("data-state", "ready", {
          timeout: 60000,
        });
        const sheet = view.locator('[data-part="chart-sheet"]');
        await expect(sheet).toBeVisible({ timeout: 60000 });
        await expect(sheet.locator('[data-part="chart-headline"]')).toHaveText(
          HEADLINE,
        );
      },
    );
  // DG-562 owner feedback: the source line is set apart from the chart's own text, smaller
  // than it and below a rule, so a reader sees where the chart ends.
  const footerApart = () =>
    verify(
      `${who}: the source line is set apart from the chart's own text`,
      async () => {
        const view = author.locator('[data-slot="chart-asset-view"]');
        const footer = view.locator('[data-part="chart-source"]');
        await expect(footer).toBeVisible({ timeout: 30000 });
        const look = await footer.evaluate((node) => {
          const own = getComputedStyle(node);
          const headline = node
            .closest('[data-part="chart-sheet"]')
            ?.querySelector('[data-part="chart-headline"]');
          return {
            size: parseFloat(own.fontSize),
            rule: parseFloat(own.borderTopWidth),
            headline: headline
              ? parseFloat(getComputedStyle(headline).fontSize)
              : 0,
          };
        });
        expect(look.rule).toBeGreaterThan(0);
        expect(look.size).toBeLessThan(look.headline);
        expect(look.size).toBeLessThanOrEqual(11);
      },
    );
  await drawn("after Create");
  await footerApart();
  await shot(author, "chart-create-sheet");
  await author.reload({ waitUntil: "domcontentloaded" });
  await drawn("after a reload");
}
