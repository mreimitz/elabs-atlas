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
 *
 * Part C: in the editor the author adds a walkthrough step and closes Revenue through the tree's
 * own open/close control; Done saves the step with the items it opens, Revenue not among them.
 * The page shows the whole tree; the walkthrough's step shows Revenue closed, and the reader
 * opens it again. On a phone the tree is an indented list whose open/close buttons close and
 * open a branch.
 *
 * Part D: the same group's other forms, each made from its own starter in the same folder. A flow
 * draws every name it passes through as a node, a network every team, and a plain tree one card
 * per unit with nothing worked out and no operators. On a phone the flow and the network read as
 * a list, one row per link.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { loadChart } from "../../../src/spec/chart-source.mjs";
import { linksOfChart } from "../../../src/spec/chart-links.mjs";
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

  // Part C: a step that closes Revenue, written by closing it in the editor.
  const view = author.locator('[data-slot="chart-asset-view"]');
  const treeOf = (root) => root.locator('[data-part="chart-tree"]');
  const itemOf = (root, name) =>
    treeOf(root).getByRole("treeitem", { name: new RegExp(`^${name}\\b`) });
  const cardsOf = (root) =>
    treeOf(root).locator('[data-part="chart-tree-card"]');
  /** Opens or closes an item through the tree's own control, by keyboard. */
  const flip = async (root, name) => {
    const item = itemOf(root, name);
    await item.focus();
    await item.press(" ");
  };
  const firstRevision = (await api(author, "GET", `/api/v1/documents/${id}`))
    .body?.headRevisionId;
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  const editor = author.locator(
    '[data-slot="chart-asset-view"][data-state="edit"] [data-part="chart-editor"]',
  );
  const steps = editor.locator('[data-part="chart-step-line"]');
  await steps.locator("[data-step-add]").click();
  await expect(cardsOf(editor)).toHaveCount(items.length, { timeout: 30000 });
  await flip(editor, "Revenue");
  let hidden = 0;
  await verify(
    `${who}: closing Revenue at a step hides its drivers and marks it closed`,
    async () => {
      await expect(itemOf(editor, "Revenue")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await expect
        .poll(async () => {
          hidden = items.length - (await cardsOf(editor).count());
          return hidden;
        })
        .toBeGreaterThan(0);
    },
  );
  await shot(author, "chart-tree-step");
  await toggle.click();
  await verify(
    `${who}: Done saves the step with the items it opens, Revenue not among them`,
    () =>
      expect
        .poll(
          async () => {
            const now = await api(author, "GET", `/api/v1/documents/${id}`);
            if (now.body?.headRevisionId === firstRevision) return null;
            const revision = await api(
              author,
              "GET",
              `/api/v1/documents/${id}/revisions/${now.body?.headRevisionId}`,
            );
            const open = loadChart(String(revision.body?.yaml ?? "")).chart
              ?.steps[0]?.state.open;
            return Array.isArray(open)
              ? [open.includes("Revenue"), open.includes("Profit")]
              : open;
          },
          { timeout: 30000 },
        )
        .toEqual([false, true]),
  );
  await verify(`${who}: the page shows the whole tree`, () =>
    expect(cardsOf(view)).toHaveCount(items.length, { timeout: 30000 }),
  );
  await view.locator('[data-walkthrough="start"]').click();
  await verify(
    `${who}: the walkthrough's step shows Revenue closed`,
    async () => {
      await expect(
        view.locator('[data-part="chart-walkthrough-bar"]'),
      ).toContainText("Step 1");
      await expect(cardsOf(view)).toHaveCount(items.length - hidden);
      await expect(itemOf(view, "Revenue")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    },
  );
  await flip(view, "Revenue");
  await verify(`${who}: the reader opens Revenue at the step`, async () => {
    await expect(cardsOf(view)).toHaveCount(items.length);
    await expect(itemOf(view, "Revenue")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
  // The walkthrough's keys work in its bar only; the focus is in the tree, so End ends it.
  await view.locator('[data-walkthrough="end"]').click();
  await expect(view.locator('[data-part="chart-walkthrough-bar"]')).toHaveCount(
    0,
  );

  // On a phone: an indented list with open/close buttons.
  const viewport = author.viewportSize();
  await author.setViewportSize({ width: 390, height: 844 });
  const list = view.locator('[data-part="chart-tree-list"]');
  const rows = list.locator('[data-part="chart-tree-row"]');
  const close = list.getByRole("button", {
    name: "Close Revenue",
    exact: true,
  });
  await verify(
    `${who}: on a phone the tree is an indented list with every item`,
    async () => {
      await expect(rows).toHaveCount(items.length, { timeout: 30000 });
      await expect(treeOf(view).locator('[role="tree"]')).toHaveCount(0);
      await expect(close).toHaveAttribute("aria-expanded", "true");
      const indents = await rows.evaluateAll((nodes) =>
        nodes.map((node) =>
          parseFloat(getComputedStyle(node).paddingInlineStart),
        ),
      );
      expect(
        new Set(indents).size,
        "the rows stand at more than one depth",
      ).toBeGreaterThan(1);
    },
  );
  await close.click();
  await verify(
    `${who}: closing Revenue in the list hides its drivers`,
    async () => {
      await expect(rows).toHaveCount(items.length - hidden);
      await expect(
        list.getByRole("button", { name: "Open Revenue", exact: true }),
      ).toHaveAttribute("aria-expanded", "false");
    },
  );
  await shot(author, "chart-tree-phone");
  if (viewport) await author.setViewportSize(viewport);

  // Part D: flow, network and plain tree, each from its starter.
  /** Creates a chart of `form` from its starter tile and answers the chart the server holds. */
  const made = async (form, words) => {
    const named = `${form} ${stamp}`;
    const home = await homeActions(author, origin, authorName);
    await home.getByRole("button", { name: "New asset", exact: true }).click();
    const again = createWindow(author);
    const dialog = await again.opened();
    await again.type("chart");
    await again.search(words);
    await verify(`${who}: searching "${words}" finds the ${form} starter`, () =>
      again.tile(`chart:${form}`),
    );
    await again.name(named);
    await again.folder(folderName);
    await again.create();
    await expect(dialog).toBeHidden({ timeout: 30000 });
    await expect(page).toBeVisible({ timeout: 60000 });
    const madeId = await page.getAttribute("data-managed-document-id");
    const held = await api(author, "GET", `/api/v1/documents/${madeId}`);
    const revision = await api(
      author,
      "GET",
      `/api/v1/documents/${madeId}/revisions/${held.body?.headRevisionId}`,
    );
    const loaded = loadChart(String(revision.body?.yaml ?? "")).chart;
    check(
      `${who}: the server holds a ${form} chart in the folder`,
      held.status === 200 &&
        held.body?.folderId === folder.body.id &&
        loaded?.form === form,
      `${held.status} ${loaded?.form}`,
    );
    await expect(view).toHaveAttribute("data-state", "ready", {
      timeout: 60000,
    });
    return loaded;
  };
  const sheet = view.locator('[data-part="chart-sheet"]');
  /** On a phone a flow or network is a list with one row per link. */
  const listed = async (form, count) => {
    const wide = author.viewportSize();
    await author.setViewportSize({ width: 390, height: 844 });
    await verify(
      `${who}: on a phone the ${form} is a list of its ${count} links`,
      () =>
        expect(
          sheet.locator(
            `[data-part="chart-links-list"][data-kind="${form}"] [data-part="chart-links-row"]`,
          ),
        ).toHaveCount(count, { timeout: 30000 }),
    );
    await shot(author, `chart-${form}-phone`);
    if (wide) await author.setViewportSize(wide);
  };

  const flow = await made("flow", "flow");
  const flowLinks = flow ? linksOfChart(flow) : null;
  await verify(
    `${who}: the flow draws a node for every stage it passes through`,
    async () => {
      expect(flowLinks?.names.length ?? 0).toBeGreaterThan(2);
      const names = sheet.locator(
        '[data-part="chart-flow"] [data-slot="sankey-node-name"]',
      );
      await expect(names).toHaveCount(flowLinks?.names.length ?? -1, {
        timeout: 30000,
      });
      const drawn = await names.evaluateAll((nodes) =>
        nodes.map((node) => (node.textContent ?? "").trim()),
      );
      expect([...drawn].sort()).toEqual([...(flowLinks?.names ?? [])].sort());
      // The library fades the nodes in one after another: the picture waits for the last.
      await expect
        .poll(() =>
          names.evaluateAll((nodes) =>
            nodes.every((node) => getComputedStyle(node).opacity === "1"),
          ),
        )
        .toBe(true);
    },
  );
  await shot(author, "chart-flow-sheet");
  await listed("flow", flowLinks?.links.length ?? -1);

  const network = await made("network", "network");
  const networkLinks = network ? linksOfChart(network) : null;
  await verify(`${who}: the network draws a node for every team`, async () => {
    expect(networkLinks?.names.length ?? 0).toBeGreaterThan(2);
    await expect(
      sheet.locator('[data-part="chart-network"] [data-network-node-id]'),
    ).toHaveCount(networkLinks?.names.length ?? -1, { timeout: 30000 });
  });
  await shot(author, "chart-network-sheet");
  await listed("network", networkLinks?.links.length ?? -1);

  const plain = await made("tree", "tree");
  const units = (plain?.data.rows ?? []).map((row) => String(row[0]));
  await verify(
    `${who}: the plain tree draws a card per unit, works out nothing and shows no operators`,
    async () => {
      expect(plain?.tree?.operator ?? null).toBeNull();
      expect(units.length).toBeGreaterThan(2);
      await expect(cardsOf(sheet)).toHaveCount(units.length, {
        timeout: 30000,
      });
      await expect(
        treeOf(sheet).locator(
          '[data-part="chart-tree-card"][data-computed="true"]',
        ),
      ).toHaveCount(0);
      await expect(
        treeOf(sheet).locator('[data-part="chart-tree-operator"]'),
      ).toHaveCount(0);
    },
  );
  await shot(author, "chart-plain-tree-sheet");
}
