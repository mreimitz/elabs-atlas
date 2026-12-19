/**
 * DG-565: a driver tree, made from the Create window and drawn as metric cards.
 *
 * An author picks Chart, searches "kpi tree" and finds the driver tree, picks it and creates it in
 * an empty Personal folder. The chart opens on its page with the driver tree's own sample: eight
 * items, Profit on top, Revenue and Costs under it, their drivers under those. The server holds the
 * chart with its tree (the parent column named). The sheet draws one card per item; the three
 * parents whose values are worked out from their drivers say so (`data-computed`), and the
 * connectors carry the operators (−, ×). The cards narrow so the whole tree fits the sheet: no
 * card stands outside the tree's box, and no value breaks over two lines. The largest driver,
 * Orders, is set apart: its card alone is emphasised, in a border colour no other card has
 * (part B). After a reload the page draws the same tree.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { loadChart } from "../../../src/spec/chart-source.mjs";
import { createWindow } from "./create-window.mjs";

const COMPUTED = ["Profit", "Revenue", "Costs"];

/** Which cards stand outside the tree's box, the box's edges and the card width it drew. */
function placed(box) {
  const frame = box.getBoundingClientRect();
  const round = (value) => Math.round(value);
  const outside = [
    ...box.querySelectorAll('[data-part="chart-tree-card"]'),
  ].flatMap((card) => {
    const at = card.getBoundingClientRect();
    return at.left < frame.left - 1 || at.right > frame.right + 1
      ? [
          `${card.getAttribute("data-item")} ${round(at.left)}–${round(at.right)}`,
        ]
      : [];
  });
  return {
    outside,
    frame: `${round(frame.left)}–${round(frame.right)}`,
    card: box.getAttribute("data-card-width"),
  };
}

export async function runChartTreeWalk(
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
  const folderName = `Chart tree ${stamp}`;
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
  const title = `Tree ${stamp}`;
  const band = await homeActions(author, origin, authorName);
  await band.getByRole("button", { name: "New asset", exact: true }).click();
  const window = createWindow(author);
  const create = await window.opened();
  await verify(`${who}: Chart is chosen`, () => window.type("chart"));
  await window.search("kpi tree");
  await verify(`${who}: searching "kpi tree" finds the driver tree`, () =>
    expect(window.tileOf("chart:driver-tree")).toBeVisible({ timeout: 30000 }),
  );
  await verify(`${who}: the driver tree can be chosen`, () =>
    window.tile("chart:driver-tree"),
  );
  await window.name(title);
  await verify(`${who}: the empty folder is the destination`, () =>
    window.folder(folderName),
  );
  await window.create();
  await expect(create).toBeHidden({ timeout: 30000 });
  const page = author.locator('[data-slot="managed-document"]');
  await expect(page).toBeVisible({ timeout: 60000 });
  const id = await page.getAttribute("data-managed-document-id");
  const stored = await api(author, "GET", `/api/v1/documents/${id}`);
  const head = await api(
    author,
    "GET",
    `/api/v1/documents/${id}/revisions/${stored.body?.headRevisionId}`,
  );
  const { chart } = loadChart(String(head.body?.yaml ?? ""));
  const items = (chart?.data.rows ?? []).map((row) => String(row[0]));
  check(
    `${who}: the server holds a driver tree named "${title}" with its parent column`,
    stored.status === 200 &&
      stored.body?.kind === "chart" &&
      stored.body?.folderId === folder.body.id &&
      chart?.form === "driver-tree" &&
      chart?.tree?.parent === "parent" &&
      items.length === 8,
    `${stored.status} ${JSON.stringify({
      form: chart?.form,
      tree: chart?.tree,
      rows: items.length,
    })}`,
  );
  const drawn = (when) =>
    verify(
      `${who}: ${when} the tree draws a card per item, works out the parents and shows the operators`,
      async () => {
        const view = author.locator('[data-slot="chart-asset-view"]');
        await expect(view).toHaveAttribute("data-state", "ready", {
          timeout: 60000,
        });
        const sheet = view.locator('[data-part="chart-sheet"]');
        await expect(sheet.locator('[data-part="chart-headline"]')).toHaveText(
          title,
          { timeout: 60000 },
        );
        const tree = sheet.locator('[data-part="chart-tree"]');
        await expect(tree).toHaveAttribute("data-direction", "tb", {
          timeout: 60000,
        });
        const cards = tree.locator('[data-part="chart-tree-card"]');
        await expect(cards).toHaveCount(items.length, { timeout: 30000 });
        const names = await cards.evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute("data-item")),
        );
        expect([...names].sort()).toEqual([...items].sort());
        const computed = await tree
          .locator('[data-part="chart-tree-card"][data-computed="true"]')
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute("data-item")),
          );
        expect([...computed].sort()).toEqual([...COMPUTED].sort());
        // Each worked-out card shows a value, not an empty slot.
        for (const name of COMPUTED) {
          await expect(
            tree
              .locator(`[data-part="chart-tree-card"][data-item="${name}"]`)
              .locator('[data-part="chart-tree-value"]'),
          ).not.toHaveText(/^\s*$/);
        }
        const operators = await tree
          .locator('[data-part="chart-tree-operator"]')
          .evaluateAll((nodes) =>
            nodes.map((node) => (node.textContent ?? "").trim()),
          );
        expect(operators).toContain("×");
        expect(operators).toContain("−");
        // Part B: the starter sets the largest driver apart, in a colour of its own.
        const emphasised = await tree
          .locator('[data-part="chart-tree-card"][data-emphasised="true"]')
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute("data-item")),
          );
        expect(emphasised).toEqual(["Orders"]);
        const borders = await cards.evaluateAll((nodes) =>
          nodes.map((node) => [
            node.getAttribute("data-item"),
            getComputedStyle(node).borderTopColor,
          ]),
        );
        const driverBorder = borders.find(([name]) => name === "Orders")?.[1];
        expect(
          borders.filter(([, color]) => color === driverBorder).map(([n]) => n),
          "only the largest driver's card has its border colour",
        ).toEqual(["Orders"]);
        // The whole tree fits across once laid out: every card inside the tree's box.
        let fit = { outside: [], frame: "", card: null };
        await expect
          .poll(
            async () => {
              fit = await tree.evaluate(placed);
              return fit.outside;
            },
            { timeout: 10000 },
          )
          .toEqual([]);
        expect(
          fit.card,
          "the tree is drawn at a measured card width",
        ).not.toBeNull();
        // Each value stands on one line, however narrow its card.
        const wrapped = await tree
          .locator('[data-part="chart-tree-value"]')
          .evaluateAll((nodes) =>
            nodes
              .filter((node) => {
                const style = getComputedStyle(node);
                return node.offsetHeight > 1.5 * parseFloat(style.lineHeight);
              })
              .map((node) => (node.textContent ?? "").trim()),
          );
        expect(wrapped, `values over two lines: ${wrapped}`).toEqual([]);
      },
    );
  await drawn("after Create");
  await shot(author, "chart-tree-sheet");
  await author.reload({ waitUntil: "domcontentloaded" });
  await drawn("after a reload");
}
