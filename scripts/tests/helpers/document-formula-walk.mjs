/**
 * DG-596 (M5, M2b): values and calculations in a hosted document, in a real browser.
 *
 * The administrator writes a document in the visual editor with Insert > Value (Net = 1000,
 * VAT = 19 %) and Insert > Calculation (`{Net} * (1 + {VAT})`, currency CHF): the editor shows
 * `CHF 1,190`, the Markdown source and the stored text hold the directives. Escape closes an open
 * completion list first and the card second. A formula holding `"a]b"` survives a save and a
 * reload byte for byte. A second value with a taken name is refused in words. The document is
 * published; after the head changes Net to 2000 the editor shows `CHF 2,380` and the publication
 * still shows `CHF 1,190`.
 *
 * The formula editor's scenarios of planning/Research/RS-45-user-tables/outputs/prototype/checks/
 * fxshots.mjs (1 to 9) run in the document's calculation card, with the document's values standing
 * in for table columns (Status, Due, Days, Risk, Supplier): names after `{` and Tab, functions
 * while typing, parameter help, a misspelt name fixed with Ctrl+., hover on a function, VLOOKUP and
 * RUNNING refused, the function list, an error in words, a document following a changed value.
 *
 * Registered in `scripts/tests/managed-e2e-browser.mjs` as `documentFormulaWalk`.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const CARD = '[data-slot="atlas-formula-card"]';
const ATOM = "[data-atlas-formula]";
const HOST = "[data-formula-widget-host]";
const RESULT = '[data-slot="formula-result"]';
const flat = (text) => String(text ?? "").replace(/[\u00a0\u202f]/g, " ");
/** Monaco's view lines wrap: innerText breaks them, the source does not. */
const joined = (text) => flat(text).replace(/\n/g, "");

export async function runDocumentFormulaWalk(
  origin,
  { admin, adminName },
  deps,
) {
  const {
    api,
    check,
    verify,
    shot,
    headOf,
    personalRootId,
    openDocumentEditor,
    toolShown,
    chooseSourceEditor,
    saveSettles,
  } = deps;
  const who = adminName.split(" ")[0];
  const title = `Formula doc ${randomUUID().slice(0, 8)}`;
  const rootId = await personalRootId(admin);
  const made = await api(admin, "POST", "/api/v1/documents", {
    folderId: rootId,
    title,
    kind: "doc",
    yaml: `# ${title}\n\nTotals:\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} stores a document for the formula walk`,
    made.status === 201 && typeof made.body?.id === "string",
    `${made.status} ${made.body?.code ?? ""}`,
  );
  const docId = made.body.id;

  const visual = admin.locator('[data-slot="markdown-visual"]');
  const prose = visual.locator(".ProseMirror");
  const card = admin.locator(CARD);
  const formulaField = card.locator('[data-slot="formula-editor"]');
  const result = card.locator(RESULT);
  const saved = async () => (await headOf(admin, docId)).yaml ?? "";
  const savedHas = (text) =>
    expect
      .poll(async () => (await saved()).includes(text), { timeout: 30000 })
      .toBe(true);

  const openVisual = async () => {
    await admin.goto(`${origin}/#m/doc/${docId}`, {
      waitUntil: "domcontentloaded",
    });
    await openDocumentEditor(admin);
    const choice = admin
      .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
      .first();
    await expect(choice).toBeVisible({ timeout: 60000 });
    if ((await choice.getAttribute("aria-checked")) !== "true")
      await choice.click();
    await expect(prose).toBeVisible({ timeout: 60000 });
  };

  /** Puts the caret at the end of the last line and opens Insert > `choice` (a tool-choice id). */
  const insert = async (choice) => {
    await prose.click();
    await admin.keyboard.press("ControlOrMeta+End");
    await admin.keyboard.type(" ");
    if (await toolShown(admin, "insert"))
      await admin.locator('[data-tool="insert"]:visible').first().click();
    else {
      await admin.locator('[data-tool="more"]').click();
      await admin.getByRole("menuitem", { name: "Insert" }).first().hover();
    }
    await admin.locator(`[data-tool-choice="${choice}"]`).first().click();
    await expect(card).toBeVisible({ timeout: 30000 });
  };
  const addValue = async (name, text) => {
    await insert("formula-value");
    await card.getByLabel("Name", { exact: true }).fill(name);
    await card.getByLabel("Value", { exact: true }).fill(text);
    await card.getByRole("button", { name: "Done", exact: true }).click();
    await expect(card).toHaveCount(0);
  };

  /** Replaces the formula field's text without key handling (no auto-closing brackets). */
  const setFormula = async (text) => {
    // The editor loads when the field first opens: wait for it before touching it.
    await expect(formulaField.locator(".monaco-editor textarea")).toBeAttached({
      timeout: 30000,
    });
    await formulaField.locator(".view-lines").click();
    await admin.keyboard.press("ControlOrMeta+A");
    await admin.keyboard.press("Delete");
    await admin.keyboard.insertText(text);
    await expect.poll(formulaText, { timeout: 10000 }).toBe(text);
    await admin.waitForTimeout(900);
  };
  const typeFormula = async (text) => {
    await formulaField.locator(".view-lines").click();
    await admin.keyboard.press("ControlOrMeta+A");
    await admin.keyboard.press("Delete");
    await admin.keyboard.type(text, { delay: 50 });
    await admin.waitForTimeout(900);
  };
  const formulaText = async () =>
    flat(await formulaField.locator(".view-lines").innerText());
  const suggestText = async () =>
    flat(
      await admin
        .locator(`${HOST} .suggest-widget.visible`)
        .innerText()
        .catch(() => ""),
    );
  const calcAtom = (pattern) =>
    visual.locator(ATOM).filter({ hasText: pattern });
  const openCalc = async (pattern) => {
    await calcAtom(pattern).first().click();
    await expect(card).toBeVisible({ timeout: 30000 });
    await expect(formulaField).toBeVisible({ timeout: 30000 });
  };

  await openVisual();

  // 1. Values and the calculation.
  await verify(
    `${who}: Insert > Value adds Net (1000) and VAT (19 %) and Insert > Calculation adds the total in CHF`,
    async () => {
      await addValue("Net", "1000");
      await addValue("VAT", "19 %");
      await insert("formula-calc");
      await card.getByRole("combobox", { name: "Format" }).click();
      await admin
        .getByRole("option", { name: "Currency", exact: true })
        .click();
      await setFormula("{Net} * (1 + {VAT})");
      await admin.keyboard.press("Enter");
      await expect(card).toHaveCount(0);
      await expect(calcAtom(/CHF\s?1,190/).first()).toBeVisible({
        timeout: 30000,
      });
    },
  );
  await shot(admin, "document-formula-total");

  await verify(
    `${who}: the stored text and the Markdown source show the directives`,
    async () => {
      await savedHas(":calc[{Net} * (1 + {VAT})]{format=currency:CHF}");
      const text = await saved();
      expect(text).toContain(':value[1000]{name="Net"}');
      expect(text).toContain(':value[19 %]{name="VAT"}');
      await chooseSourceEditor(admin);
      const lines = admin.locator(".monaco-editor .view-lines").first();
      await expect
        .poll(async () => joined(await lines.innerText()), { timeout: 30000 })
        .toContain(':value[1000]{name="Net"}');
      expect(joined(await lines.innerText())).toContain(
        ":calc[{Net} * (1 + {VAT})]{format=currency:CHF}",
      );
      await admin
        .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
        .first()
        .click();
      await expect(prose).toBeVisible({ timeout: 60000 });
      await expect(calcAtom(/CHF\s?1,190/).first()).toBeVisible();
    },
  );

  // 2. Escape closes the list first, the card second.
  await verify(
    `${who}: Escape closes an open completion list first; the card stays until the second Escape`,
    async () => {
      await openCalc(/CHF\s?1,190/);
      await formulaField.locator(".view-lines").click();
      await admin.keyboard.press("ControlOrMeta+End");
      await admin.keyboard.type(" + {", { delay: 60 });
      await expect(
        admin.locator(`${HOST} .suggest-widget.visible`),
      ).toBeVisible({
        timeout: 15000,
      });
      await admin.keyboard.press("Escape");
      await expect(
        admin.locator(`${HOST} .suggest-widget.visible`),
      ).toHaveCount(0);
      await expect(card).toBeVisible();
      await admin.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      await expect(calcAtom(/CHF\s?1,190/).first()).toBeVisible();
    },
  );

  // 3. A bracket inside a string.
  await verify(
    `${who}: a formula with "a]b" is saved, and after a reload its source and result are unchanged`,
    async () => {
      await insert("formula-calc");
      await setFormula('"a]b"');
      await admin.keyboard.press("Enter");
      await expect(card).toHaveCount(0);
      await expect(calcAtom(/a\]b/).first()).toBeVisible({ timeout: 30000 });
      await savedHas("a\\]b");
      const before = await saved();
      await admin.reload({ waitUntil: "domcontentloaded" });
      await openDocumentEditor(admin);
      await expect(prose).toBeVisible({ timeout: 60000 });
      await expect(calcAtom(/a\]b/).first()).toBeVisible({ timeout: 30000 });
      await expect(calcAtom(/CHF\s?1,190/).first()).toBeVisible();
      await admin.waitForTimeout(1500);
      expect(await saved()).toBe(before);
    },
  );

  // 4. A taken name.
  await verify(
    `${who}: a second value named Net is refused in words`,
    async () => {
      await insert("formula-value");
      await card.getByLabel("Name", { exact: true }).fill("Net");
      await card.getByRole("button", { name: "Done", exact: true }).click();
      await expect(card.getByRole("alert")).toHaveText(
        "Another value in this document is already called {Net}.",
      );
      await shot(admin, "document-formula-duplicate-name");
      await card.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(card).toHaveCount(0);
    },
  );

  // The names standing in for the columns of a table (DG-583 is not built yet).
  await addValue("Status", "In progress");
  await addValue("Due", "2026-12-22");
  await addValue("Days", "5");
  await addValue("Risk", "5");
  await addValue("Supplier", "Acme");
  await expect(card).toHaveCount(0);

  // 5. Publish, then the head moves on.
  const head = (await headOf(admin, docId)).document?.headRevisionId;
  await savedHas('{name="Supplier"}');
  const submitted = (await headOf(admin, docId)).document?.headRevisionId;
  const proposal = await api(admin, "POST", "/api/v1/proposals", {
    targetDocumentId: docId,
    submittedDocumentId: docId,
    submittedRevisionId: submitted,
    expectedPublicationId: null,
    summary: "Formula walk.",
  });
  const review = await api(
    admin,
    "GET",
    `/api/v1/proposals/${proposal.body?.id}`,
  );
  const approval = await api(
    admin,
    "POST",
    `/api/v1/proposals/${proposal.body?.id}/approve`,
    {
      expectedPublicationId: null,
      submittedRevisionId: submitted,
      comment: "Approved by its author (formula walk).",
    },
    { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
  );
  check(
    `Setup: ${who} publishes the document`,
    approval.status < 300 && typeof approval.body?.id === "string",
    `${head} ${proposal.status}/${approval.status} ${approval.body?.code ?? ""}`,
  );
  const publicationId = approval.body?.id;

  // 6. The formula editor's scenarios 1 to 8.
  await openCalc(/CHF\s?1,190/);
  await verify(
    `${who}: typing { lists the names, Du narrows to {Due}, Tab takes it`,
    async () => {
      await typeFormula("IF({");
      await expect.poll(suggestText, { timeout: 15000 }).toMatch(/\{Due\}/);
      expect(await suggestText()).toMatch(/\{Status\}/);
      await shot(admin, "document-formula-names");
      await admin.keyboard.type("Du", { delay: 60 });
      await expect.poll(suggestText, { timeout: 15000 }).toMatch(/\{Due\}/);
      await admin.keyboard.press("Tab");
      await expect.poll(formulaText).toMatch(/IF\(\{Due\}/);
    },
  );
  await verify(
    `${who}: functions are offered with what they do while typing`,
    async () => {
      await typeFormula("IF({Due} < TO");
      await expect.poll(suggestText, { timeout: 15000 }).toMatch(/TODAY/);
      await shot(admin, "document-formula-functions");
    },
  );
  await verify(
    `${who}: inside IF the parameter help shows the arguments, the current one marked`,
    async () => {
      await typeFormula("IF({Due} < TODAY() + 7, ");
      const hints = admin.locator(`${HOST} .parameter-hints-widget.visible`);
      await expect(hints).toBeVisible({ timeout: 15000 });
      expect(flat(await hints.innerText())).toMatch(
        /IF\(condition, value_if_true/,
      );
      await expect(hints.locator(".parameter.active")).toBeVisible();
      await shot(admin, "document-formula-signature");
    },
  );
  await verify(
    `${who}: a misspelt name says what is wrong, and Ctrl+. fixes it`,
    async () => {
      await setFormula('IF({Statu} <> "Done", "Open", "")');
      await expect(result).toContainText(
        "Nothing here is called {Statu}. Did you mean {Status}?",
        { timeout: 15000 },
      );
      await expect(card.locator('[data-slot="formula-fix"]')).toBeVisible();
      await shot(admin, "document-formula-misspelt");
      await formulaField.locator(".view-lines").click();
      await admin.keyboard.press("Control+Period");
      await expect.poll(formulaText).toMatch(/\{Status\}/);
    },
  );
  await verify(
    `${who}: hovering DAYS says "Whole days from the start to the end"`,
    async () => {
      await setFormula("DAYS({Due}, TODAY())");
      const word = formulaField
        .locator(".view-line span", { hasText: "DAYS" })
        .first();
      await word.hover({ position: { x: 6, y: 6 } });
      await expect(
        admin.locator(".monaco-hover:visible").first(),
      ).toContainText("Whole days from the start to the end", {
        timeout: 15000,
      });
      await admin.mouse.move(5, 5);
    },
  );
  await verify(
    `${who}: VLOOKUP points to connecting tables and RUNNING says charts only`,
    async () => {
      await setFormula("VLOOKUP({Supplier}, 2)");
      await expect(result).toContainText("Connect the two tables instead", {
        timeout: 15000,
      });
      await setFormula("RUNNING({Days})");
      await expect(result).toContainText("charts only", { timeout: 15000 });
    },
  );
  await verify(
    `${who}: the function list searched for "date" shows EDATE`,
    async () => {
      await formulaField.locator('[data-slot="formula-functions"]').click();
      const list = admin.locator('[data-slot="formula-function-list"]');
      await list.getByLabel("Search functions").fill("date");
      await expect(list).toContainText("EDATE");
      await shot(admin, "document-formula-function-list");
      await formulaField.locator('[data-slot="formula-functions"]').click();
      await expect(list).toHaveCount(0);
    },
  );
  await verify(`${who}: an error is shown in words`, async () => {
    await setFormula("{Days} / ({Risk} - 5)");
    await expect(result).toContainText("#DIV/0!", { timeout: 15000 });
    await expect(result).toContainText("Divided by zero");
    await shot(admin, "document-formula-error");
  });
  // Nothing of this was saved: Escape twice leaves the total as it was.
  await admin.keyboard.press("Escape");
  if (await card.isVisible()) await admin.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(calcAtom(/CHF\s?1,190/).first()).toBeVisible();

  // 7. The document follows a changed value; the publication does not.
  await verify(
    `${who}: Net changed to 2000 shows CHF 2,380 in the editor`,
    async () => {
      await visual.locator(ATOM).first().click();
      await expect(card).toBeVisible({ timeout: 30000 });
      await card.getByLabel("Value", { exact: true }).fill("2000");
      await card.getByRole("button", { name: "Done", exact: true }).click();
      await expect(card).toHaveCount(0);
      await expect(calcAtom(/CHF\s?2,380/).first()).toBeVisible({
        timeout: 30000,
      });
      await shot(admin, "document-formula-net-2000");
    },
  );
  await savedHas(':value[2000]{name="Net"}');
  await saveSettles(admin);
  await verify(
    `${who}: the publication still shows CHF 1,190 after the head changed`,
    async () => {
      await admin.goto(`${origin}/#m/pub/${publicationId}`, {
        waitUntil: "domcontentloaded",
      });
      await admin.reload({ waitUntil: "domcontentloaded" });
      await expect(admin.getByText(/CHF\s?1,190/).first()).toBeVisible({
        timeout: 60000,
      });
      expect(flat(await admin.locator("body").innerText())).not.toMatch(
        /CHF 2,380/,
      );
      await shot(admin, "document-formula-published");
    },
  );
}
