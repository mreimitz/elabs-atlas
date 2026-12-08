/**
 * DG-580: operating the Create window in a browser walk.
 *
 * One window creates all five types: the types on the left, the gallery of pictures in the middle,
 * the sheet (picture, name, choices) with the folder and Create on the right. These are the moves a
 * person makes there; what a walk proves stays in the walk.
 */
import { expect } from "@playwright/test";

/** The choices of the title block, by the label the person reads. */
const CELLS = {
  start: "Start from",
  description: "Description",
  design: "Design",
  slides: "Slides for",
  data: "Data",
  arrangement: "Arrangement",
};
const READY = { timeout: 60000 };
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function createWindow(page) {
  const dialog = page.locator('[role="dialog"][data-dialog-size="create"]');
  const types = dialog.getByRole("radiogroup", { name: "Type", exact: true });
  const typeButton = (type) => types.locator(`[data-type="${type}"]`);
  const gallery = dialog.locator('[data-slot="create-gallery"]');
  const tiles = gallery.locator("[data-tile]");
  // A chart form can stand in two groups; both are the same choice.
  const tileOf = (key) => gallery.locator(`[data-tile="${key}"]`).first();
  const searchField = dialog.getByRole("searchbox", {
    name: "Search all types",
    exact: true,
  });
  const nameField = dialog.locator('[data-slot="create-name"]');
  const cellOf = (name) =>
    dialog.locator(`[data-slot="create-cell"][data-cell="${name}"]`);
  /** The open menu of a choice: it stands outside the window's own node. */
  const menuOf = (name) =>
    page.getByRole("listbox", { name: CELLS[name], exact: true });
  const optionsOf = (name) => menuOf(name).getByRole("option");
  const picker = dialog.locator('[data-slot="folder-picker"]');
  const submit = dialog.locator('[data-slot="dialog-shell-primary"]');
  const close = dialog.locator('[data-slot="dialog-close"]');

  /** Opens a choice's menu; a choice with one option is plain text and has none. */
  const openMenu = async (name) => {
    const trigger = cellOf(name).and(
      dialog.locator('button[aria-haspopup="listbox"]'),
    );
    await expect(trigger).toBeVisible(READY);
    await trigger.click();
    await expect(menuOf(name)).toBeVisible();
    return menuOf(name);
  };
  /** Leaves a menu without choosing; the window stays. */
  const closeMenu = async (name) => {
    await page.keyboard.press("Escape");
    await expect(menuOf(name)).toHaveCount(0);
    await expect(dialog).toBeVisible();
  };
  const optionOf = (name, option) =>
    optionsOf(name).filter({
      has: page.locator("[data-option-label]").filter({
        hasText:
          typeof option === "string"
            ? new RegExp(`^\\s*${escaped(option)}\\s*$`)
            : option,
      }),
    });

  return {
    dialog,
    types,
    typeButton,
    gallery,
    tiles,
    tileOf,
    searchField,
    nameField,
    cellOf,
    menuOf,
    optionsOf,
    optionOf,
    openMenu,
    closeMenu,
    picker,
    submit,
    closeButton: close,
    /** Resolves when the window is open and its types can be chosen. */
    async opened() {
      await expect(dialog).toBeVisible(READY);
      await expect(types.getByRole("radio").first()).toBeVisible(READY);
      return dialog;
    },
    async type(type) {
      await typeButton(type).click(READY);
      await expect(typeButton(type)).toHaveAttribute("aria-checked", "true");
    },
    async tile(key) {
      await tileOf(key).click(READY);
      await expect(tileOf(key)).toHaveAttribute("data-chosen", "true");
    },
    async search(words) {
      await searchField.fill(words);
    },
    /** Chooses `option` (its exact label, or a pattern) in the menu of `name`. */
    async cell(name, option) {
      await openMenu(name);
      const chosen = optionOf(name, option).first();
      const label = (
        await chosen.locator("[data-option-label]").innerText(READY)
      ).trim();
      await chosen.click();
      await expect(menuOf(name)).toHaveCount(0);
      await expect(cellOf(name)).toContainText(label);
    },
    async name(text) {
      await nameField.fill(text);
      await expect(nameField).toHaveValue(text);
    },
    /** Chooses a folder by its trail: the names from the outermost folder inward. */
    async folder(...trail) {
      await picker.click();
      await page
        .getByRole("tree")
        .getByRole("treeitem", {
          name: new RegExp(`^${escaped(trail.at(-1))}`),
        })
        .first()
        .click(READY);
      await expect(picker).toContainText(trail.at(-1), READY);
    },
    async create() {
      await expect(submit).not.toHaveAttribute("aria-disabled", "true", READY);
      await submit.click();
    },
    /** Resolves when the sheet's picture shows the draft as it stands; a failed picture throws. */
    async drawn(type) {
      const picture = dialog.locator(
        `[data-slot="create-preview-picture"][data-type="${type}"]`,
      );
      // The picture follows the typing after a pause, so a settled one may still be the old one.
      await page.waitForTimeout(400);
      await expect(picture).toHaveAttribute("data-settled", "", READY);
      await expect(picture).not.toHaveAttribute("data-failed", "");
      return picture;
    },
    /** Closes the window with its own close button. */
    async leave() {
      await close.click();
      await expect(dialog).toHaveCount(0);
    },
  };
}
