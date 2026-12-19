/**
 * DG-566: a filled map, made from the Create window and drawn on the borders Atlas serves.
 *
 * An author picks Chart, searches "choropleth" and finds the filled map, picks it and creates it
 * in an empty Personal folder. The chart opens on its page with the map's own sample: twelve
 * European countries on the world layer, coloured in steps, its name as headline. The map
 * draws the world's regions from the served layer (no "not available" note) and names its
 * borders under it: "Borders: Natural Earth (de facto lines)" (owner decision 2026-12-18). The
 * server holds the chart with its map key, and after a reload the page draws the same map.
 * The map names only the countries with data (no stray Anguilla or Aruba), and those names stand
 * inside the plot, because the frame fits Europe, not France's overseas regions.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { loadChart } from "../../../src/spec/chart-source.mjs";
import { createWindow } from "./create-window.mjs";

const BORDERS = "Borders: Natural Earth (de facto lines)";

export async function runChartMapWalk(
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
  const folderName = `Chart map ${stamp}`;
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
  const title = `Map ${stamp}`;
  const band = await homeActions(author, origin, authorName);
  await band.getByRole("button", { name: "New asset", exact: true }).click();
  const window = createWindow(author);
  const create = await window.opened();
  await verify(`${who}: Chart is chosen`, () => window.type("chart"));
  await window.search("choropleth");
  await verify(`${who}: searching "choropleth" finds the filled map`, () =>
    expect(window.tileOf("chart:filled-map")).toBeVisible({ timeout: 30000 }),
  );
  await verify(`${who}: the filled map can be chosen`, () =>
    window.tile("chart:filled-map"),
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
  check(
    `${who}: the server holds a filled map named "${title}" on the world layer`,
    stored.status === 200 &&
      stored.body?.kind === "chart" &&
      stored.body?.folderId === folder.body.id &&
      chart?.form === "filled-map" &&
      chart?.map?.layer === "world" &&
      chart?.data.rows.length === 12,
    `${stored.status} ${JSON.stringify({
      form: chart?.form,
      map: chart?.map,
      rows: chart?.data.rows.length,
    })}`,
  );
  const places = new Set((chart?.data.rows ?? []).map((row) => String(row[0])));
  const drawn = (when) =>
    verify(
      `${who}: ${when} the map draws the world's regions and names its borders`,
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
        const map = sheet.locator('[data-part="chart-map"]');
        await expect(map).toHaveAttribute("data-layer", "world", {
          timeout: 60000,
        });
        // The world layer has 258 regions; each is a path.
        await expect
          .poll(() => map.locator("svg path").count(), { timeout: 30000 })
          .toBeGreaterThan(200);
        await expect(
          sheet.locator('[data-part="chart-map-unavailable"]'),
        ).toHaveCount(0);
        await expect(
          sheet.locator('[data-part="chart-map-loading"]'),
        ).toHaveCount(0);
        await expect(map.locator('[data-part="chart-map-borders"]')).toHaveText(
          BORDERS,
        );
        // Only regions with data are named, and with the frame on Europe most of the twelve fit.
        const labels = map.locator('[data-slot="choropleth-place-label"]');
        await expect
          .poll(() => labels.count(), { timeout: 30000 })
          .toBeGreaterThanOrEqual(6);
        const named = await labels.evaluateAll((nodes) =>
          nodes.map((node) => (node.textContent ?? "").trim()),
        );
        const stray = [...new Set(named)].filter((name) => !places.has(name));
        expect(stray, `names of regions without data: ${stray}`).toEqual([]);
      },
    );
  await drawn("after Create");
  await shot(author, "chart-map-sheet");
  await author.reload({ waitUntil: "domcontentloaded" });
  await drawn("after a reload");
}
