/**
 * DG-596 (M6): named values and calculations on a hosted whiteboard, in a real browser.
 *
 * A board has stickies "Team A" (12) and "Team B" (8) and a text `Total :calc[{Team A} + {Team B}]`.
 * Team A is named through "Use as a value" in its menu. The text draws `Total 20`; changing Team A
 * to 15 draws `Total 23` without a reload (fxshots scenario 10). A calculation that needs itself
 * is drawn as "—" and its card says "This calculation uses itself" (scenario 11).
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `whiteboardFormulaWalk`.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const EDITOR = '[data-slot="whiteboard-editor"]';
const OBJECTS = `${EDITOR} g[data-object]`;
const FIELD = '[data-slot="whiteboard-text-field"]';
const MENU = '[data-slot="whiteboard-context-menu"]';
const VALUE_CARD = '[data-slot="whiteboard-value-card"]';
const flat = (text) => String(text ?? "").replace(/[\u00a0\u202f]/g, " ");

const BOARD = `title: Teams
whiteboard: 1
objects:
  - { id: a, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: "12" }
  - { id: b, type: sticky, name: Team B, box: { x: 220, y: 0, w: 160, h: 160 }, text: "8" }
  - { id: t, type: text, box: { x: 0, y: 220, w: 380, h: 60 }, text: "Total :calc[{Team A} + {Team B}]" }
  - { id: g, type: sticky, name: Cost, box: { x: 440, y: 0, w: 160, h: 160 }, text: ":calc[ROUNDUP(5 / 10, 0)]" }
  - { id: h, type: sticky, name: Loop, box: { x: 660, y: 0, w: 160, h: 160 }, text: ":calc[{Loop} + 1]" }
`;

export async function runWhiteboardFormulaWalk(
  origin,
  { admin, adminName },
  deps,
) {
  const { api, check, verify, shot, personalRootId } = deps;
  const who = adminName.split(" ")[0];
  const rootId = await personalRootId(admin);
  const made = await api(admin, "POST", "/api/v1/documents", {
    folderId: rootId,
    title: `Formula board ${randomUUID().slice(0, 8)}`,
    kind: "whiteboard",
    yaml: BOARD,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} stores a board with two teams and a total`,
    made.status === 201 && typeof made.body?.id === "string",
    `${made.status} ${made.body?.code ?? ""}`,
  );
  await admin.goto(`${origin}/#m/doc/${made.body.id}`, {
    waitUntil: "domcontentloaded",
  });
  const edit = admin.locator('[data-slot="managed-document-edit"]');
  await expect(edit).toHaveAccessibleName("Edit", { timeout: 60000 });
  await expect(
    admin.locator("header[data-asset-bar]").filter({ has: edit }),
  ).not.toHaveAttribute("inert", /.*/, { timeout: 60000 });
  await edit.click();
  await expect(admin.locator(EDITOR)).toBeVisible({ timeout: 30000 });
  await expect(admin.locator(OBJECTS).first()).toBeVisible();

  const drawn = (id) => admin.locator(`${OBJECTS}[data-object="${id}"]`);
  const words = async (id) => flat(await drawn(id).textContent());
  const card = admin.locator(VALUE_CARD);
  /** The editor's own surface takes the pointer, so a click goes to the object's centre. */
  const point = async (id) => {
    const box = await drawn(id).boundingBox();
    expect(box).not.toBeNull();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const press = async (id, how, options) => {
    const at = await point(id);
    await admin.mouse[how](at.x, at.y, options);
  };

  await verify(
    `${who}: Team A is named through "Use as a value" and the text draws Total 20`,
    async () => {
      await press("a", "click", { button: "right" });
      const menu = admin.locator(MENU);
      await expect(menu).toBeVisible();
      await menu.getByRole("menuitem", { name: /^Use as a value/ }).click();
      await expect(card).toBeVisible({ timeout: 15000 });
      await card.getByRole("switch", { name: "Use as a value" }).click();
      await card.getByLabel("Name", { exact: true }).fill("Team A");
      await card.getByRole("button", { name: "Done", exact: true }).click();
      await expect(card).toHaveCount(0);
      await expect
        .poll(() => words("t"), { timeout: 15000 })
        .toMatch(/Total 20$/);
      await shot(admin, "whiteboard-formula-total-20");
    },
  );

  await admin.evaluate(() => {
    window.__formulaWalkNoReload = true;
  });
  await verify(
    `${who}: Team A changed to 15 draws Total 23 without a reload`,
    async () => {
      await press("a", "dblclick");
      await expect(admin.locator(FIELD)).toBeFocused();
      await admin.keyboard.press("ControlOrMeta+A");
      await admin.keyboard.type("15");
      await admin.keyboard.press("Escape");
      await expect(admin.locator(FIELD)).toHaveCount(0);
      await expect
        .poll(() => words("t"), { timeout: 15000 })
        .toMatch(/Total 23$/);
      expect(
        await admin.evaluate(() => window.__formulaWalkNoReload === true),
      ).toBe(true);
      await shot(admin, "whiteboard-formula-total-23");
    },
  );

  await verify(
    `${who}: a calculation that needs itself shows — and says so`,
    async () => {
      await press("g", "click");
      await expect(card).toBeVisible({ timeout: 15000 });
      const field = card.locator('[data-slot="formula-editor"]');
      await field.locator(".view-lines").click();
      await admin.keyboard.press("ControlOrMeta+A");
      await admin.keyboard.press("Delete");
      await admin.keyboard.insertText("ROUNDUP({Cost} / 10, 0)");
      await expect(card.locator('[data-slot="formula-result"]')).toContainText(
        "This calculation uses itself",
        { timeout: 15000 },
      );
      await shot(admin, "whiteboard-formula-circle-card");
      // Enter does not save a formula that uses itself: the card stays, and says why.
      await admin.keyboard.press("Enter");
      await admin.waitForTimeout(500);
      await expect(card).toBeVisible();
      await admin.keyboard.press("Escape");
      await expect(card).toHaveCount(0, { timeout: 15000 });
      await expect.poll(() => words("g")).toBe("1");
      // A cycle that is already on the board (written by another tool) is drawn as a dash.
      await expect.poll(() => words("h"), { timeout: 15000 }).toContain("—");
      await shot(admin, "whiteboard-formula-circle");
    },
  );
}
