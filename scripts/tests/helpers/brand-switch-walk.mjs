/**
 * DG-610: the switch in Properties › Design that takes a diagram off brand, and the header chip.
 * Off brand saves one `brand: off` line and shows the chip after a reload; a custom fill keeps the
 * diagram off brand and is listed; at 390 px the state is words and there is no switch; with the
 * fill removed the switch goes back and the text is the one the diagram started with.
 *
 * Then an off-brand diagram with a custom fill on a zone and on a node: the canvas draws those
 * fills in the light and in the dark theme, and so does its published version. That diagram is
 * drawn with a published design system of the starter content, and the switch and the header chip
 * carry its name.
 *
 * Then a story: off brand, a text colour and a background written on a shown and a hidden slide,
 * drawn at rest in the editor and in the presentation in both themes; the switch back lists them;
 * a save that removes the `brand: off` line while they are there is refused; without them the
 * story goes back on brand.
 *
 * Off brand, a box of that story takes a text colour and a background from the Slide tab's Colours;
 * one undo takes back the last one alone; the presentation draws both in both themes.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const COLOUR = "#b4232a";
const YAML = [
  'diagram: "1"',
  "title: Brand switch",
  "# kept by the switch",
  "nodes:",
  "  - { id: a, title: A } # this one too",
  "",
].join("\n");
const OFF_LINE = /^brand: off$/m;
const ZONE_FILL = { written: "#0b1f4d", drawn: "rgb(11, 31, 77)" };
const NODE_FILL = { written: "#f5f0dc", drawn: "rgb(245, 240, 220)" };
const FILLS_YAML = [
  'diagram: "1"',
  "title: Brand fills",
  "brand: off",
  "zones:",
  "  - id: z",
  "    title: Vendor",
  "    owner: saas",
  `    fill: "${ZONE_FILL.written}"`,
  "    children:",
  "      - id: card",
  "        title: Card",
  "        variant: card",
  `        fill: "${NODE_FILL.written}"`,
  "",
].join("\n");
const ALLOW = /^Allow colours outside /;
const TYPED = { written: "#1f5f32", drawn: "rgb(31, 95, 50)" };
const TEXT_COLOUR = { written: "#1f5f32", drawn: "rgb(31, 95, 50)" };
const GROUND = { written: "#f5f0dc", drawn: "rgb(245, 240, 220)" };
const HIDDEN_COLOUR = { written: "#b4232a", drawn: "rgb(180, 35, 42)" };
const SLIDE_WORDS = "A tinted sentence.";
const HIDDEN_WORDS = "A held-back sentence.";
const MOVED_WORDS = "A sentence that slides in.";
const BOXED_WORDS = "A boxed sentence.";
const BOX_LINE = ":::box{#b-walk x=10 y=20 w=60 h=30}";
// A block that a step reveals with an entrance, in the shown slide. Its id is written out, so that
// a save adds none.
const MOVED_BLOCK = [
  ":::callout{#p-moved tone=info reveal=1- animate=slide-up}",
  MOVED_WORDS,
  ":::",
].join("\n");

export async function brandSwitchWalk(origin, people, deps) {
  const theme = await deps.keepTheme(people.admin);
  try {
    await switchPart(origin, people, deps);
    await fillPart(origin, people, deps);
    await storyPart(origin, people, deps);
  } finally {
    if (
      (await people.admin
        .locator('[data-slot="document-properties"]')
        .count()) > 0
    )
      await people.admin.keyboard.press("Escape");
    await people.admin.setViewportSize(deps.VIEWPORT);
    await deps.restoreTheme(people.admin, theme);
    // The page keeps the drawn theme until it loads again.
    await people.admin.goto(`${origin}/#home`, {
      waitUntil: "domcontentloaded",
    });
    await people.admin.reload({ waitUntil: "domcontentloaded" });
  }
}

async function switchPart(
  origin,
  { admin, adminName },
  { api, check, verify, shot, personalRootId, headOf, fileMenu, VIEWPORT },
) {
  const who = `${adminName}: the brand switch`;
  const made = await api(admin, "POST", "/api/v1/documents", {
    folderId: await personalRootId(admin),
    title: "Brand switch",
    kind: "diagram",
    yaml: YAML,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} has a diagram`,
    made.status === 201,
    `${made.status} ${made.body?.code ?? ""}`,
  );
  if (made.status !== 201) return;
  const id = made.body.id;
  const path = `/api/v1/documents/${id}`;
  const stored = async () => (await headOf(admin, id)).yaml;
  /** A text change made the way another client makes it: a new revision on the head. */
  const write = async (yaml) => {
    const now = await api(admin, "GET", path);
    const saved = await api(
      admin,
      "POST",
      `${path}/revisions`,
      {
        expectedRevisionId: now.body.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Brand switch walk",
      },
      { "If-Match": now.etag },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  };

  const chip = admin.locator('[data-slot="off-brand-badge"]');
  const window_ = admin.locator('[data-slot="document-properties"]');
  const toggle = window_.getByRole("switch", { name: ALLOW });
  const status = window_.locator('[data-slot="brand-switch-status"]');
  const open = async () => {
    await admin.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    await expect(
      admin.locator('[data-slot="managed-document-edit"]'),
    ).toBeVisible({ timeout: 60000 });
  };
  const edit = async () => {
    await open();
    await admin.locator('[data-slot="managed-document-edit"]').click();
    await expect(
      admin.getByRole("button", { name: "Done", exact: true }),
    ).toBeVisible({ timeout: 30000 });
  };
  const properties = async () => {
    await fileMenu(admin, "Properties…");
    await expect(window_).toBeVisible({ timeout: 30000 });
  };
  const close = async () => {
    await admin.keyboard.press("Escape");
    await expect(window_).toHaveCount(0);
  };

  await admin.setViewportSize(VIEWPORT);
  await edit();
  await properties();
  await toggle.focus();
  await admin.keyboard.press("Space");
  await verify(`${who}: Space takes the diagram off brand`, async () => {
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeFocused();
    await expect(status).toHaveText("Saved.", { timeout: 30000 });
    const yaml = await stored();
    expect(yaml).toMatch(OFF_LINE);
    expect(yaml.replace("brand: off\n", "")).toBe(YAML);
  });
  await close();
  await verify(`${who}: one chip says off brand at once`, async () => {
    await expect(chip).toHaveCount(1);
    await expect(chip).toHaveText(/off brand$/i);
  });
  await open();
  await verify(`${who}: after a reload one chip says off brand`, async () => {
    await expect(chip).toHaveCount(1);
    await expect(chip).toHaveText(/off brand$/i);
    await expect(
      admin.locator('[data-slot="design-chosen-badge"]'),
    ).toHaveCount(0);
  });
  await shot(admin, "brand-switch-off-chip");

  const offYaml = await stored();
  const coloured = offYaml.replace(
    "title: A }",
    `title: A, fill: "${COLOUR}" }`,
  );
  await write(coloured);

  await admin.setViewportSize(PHONE);
  await open();
  await verify(`${who}: at 390 px the chip shows`, () =>
    expect(chip).toBeInViewport(),
  );
  await properties();
  await verify(`${who}: at 390 px words, and no switch`, async () => {
    await expect(window_.locator('[data-slot="brand-state"]')).toContainText(
      "is off brand",
    );
    await expect(toggle).toHaveCount(0);
    await expect(
      window_.getByText("Change this on a wider screen.", { exact: true }),
    ).toBeVisible();
  });
  await shot(admin, "brand-switch-phone");
  await close();

  await admin.setViewportSize(VIEWPORT);
  await edit();
  await properties();
  await toggle.click();
  await verify(
    `${who}: a custom colour keeps it off brand and is listed`,
    async () => {
      await expect(status).toContainText(COLOUR);
      await expect(status).toContainText("Nothing was changed.");
      await expect(toggle).toBeChecked();
      expect(await stored()).toBe(coloured);
    },
  );
  await shot(admin, "brand-switch-colours-left");
  await close();

  await write(offYaml);
  await edit();
  await properties();
  await toggle.click();
  await verify(
    `${who}: with the colour gone the switch goes back on brand`,
    async () => {
      await expect(toggle).not.toBeChecked();
      await expect(status).toHaveText("Saved.", { timeout: 30000 });
      expect(await stored()).toBe(YAML);
    },
  );
  await close();
  await verify(`${who}: the off brand chip is gone`, () =>
    expect(chip).toHaveCount(0),
  );
}

/**
 * A published design system a diagram can choose by name (`theme: <name>`): one whose theme is
 * named like it, the default one first. The step runs with the starter content added.
 */
async function publishedSystem(admin, api) {
  const list = await api(admin, "GET", "/api/v1/design-systems");
  const systems = (list.body?.systems ?? [])
    .filter((system) => system.id !== "base" && system.publicationId)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  for (const system of systems) {
    const full = await api(admin, "GET", `/api/v1/design-systems/${system.id}`);
    const named = (full.body?.members ?? []).some(
      (member) => member.kind === "theme" && member.name === system.name,
    );
    if (named) return system;
  }
  return null;
}

async function fillPart(
  origin,
  { admin, adminName },
  {
    api,
    check,
    verify,
    shot,
    personalRootId,
    preferTheme,
    appliedTheme,
    headOf,
    fileMenu,
    VIEWPORT,
    LIGHT,
    DARK,
  },
) {
  const who = `${adminName}: custom fills off brand`;
  const system = await publishedSystem(admin, api);
  check(
    `Setup: ${who} has a published design system`,
    system !== null,
    "none after the starter content",
  );
  if (system === null) return;
  const source = FILLS_YAML.replace(
    "brand: off\n",
    `brand: off\ntheme: ${system.name}\n`,
  );
  const made = await api(admin, "POST", "/api/v1/documents", {
    folderId: await personalRootId(admin),
    title: "Brand fills",
    kind: "diagram",
    yaml: source,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} has a diagram`,
    made.status === 201,
    `${made.status} ${made.body?.code ?? ""}`,
  );
  if (made.status !== 201) return;
  const id = made.body.id;

  /** The fills as the page computes them, in both themes. */
  const drawnAt = async (address, where) => {
    for (const scheme of [LIGHT, DARK]) {
      await preferTheme(admin, scheme);
      await admin.goto(address, { waitUntil: "domcontentloaded" });
      await admin.reload({ waitUntil: "domcontentloaded" });
      const box = (node, slot) =>
        admin
          .locator(
            `.react-flow__node[data-id="${node}"] [data-slot="${slot}"]:visible`,
          )
          .first();
      await verify(`${who}: ${where} in ${scheme}`, async () => {
        const zone = box("z", "arch-zone");
        const card = box("card", "arch-service");
        await expect(zone).toBeVisible({ timeout: 60000 });
        expect(await appliedTheme(admin)).toBe(scheme);
        await expect(zone).toHaveCSS("background-color", ZONE_FILL.drawn);
        await expect(card).toHaveCSS("background-color", NODE_FILL.drawn);
      });
      await shot(admin, `brand-fills-${where.replaceAll(" ", "-")}-${scheme}`);
    }
  };

  await admin.setViewportSize(VIEWPORT);
  await drawnAt(`${origin}/#m/doc/${id}`, "the canvas");
  await verify(`${who}: the header chip names ${system.label}`, () =>
    expect(admin.locator('[data-slot="off-brand-badge"]')).toHaveText(
      `${system.label} · off brand`,
      { timeout: 30000 },
    ),
  );
  await admin.locator('[data-slot="managed-document-edit"]').click();
  await expect(
    admin.getByRole("button", { name: "Done", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await fileMenu(admin, "Properties…");
  const window_ = admin.locator('[data-slot="document-properties"]');
  await verify(`${who}: the switch names ${system.label}`, () =>
    expect(
      window_.getByRole("switch", {
        name: `Allow colours outside ${system.label}`,
        exact: true,
      }),
    ).toBeVisible({ timeout: 30000 }),
  );
  await shot(admin, "brand-switch-system-named");
  await admin.keyboard.press("Escape");
  await expect(window_).toHaveCount(0);

  // Published from the Personal folder: Public refuses off-brand assets unless a setting says so.
  const proposal = await api(admin, "POST", "/api/v1/proposals", {
    targetDocumentId: id,
    submittedDocumentId: id,
    submittedRevisionId: made.body.headRevisionId,
    expectedPublicationId: null,
    summary: "Brand fills walk",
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
      submittedRevisionId: made.body.headRevisionId,
      comment: "Approved by its author (brand fills walk).",
    },
    { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
  );
  const publicationId = (await api(admin, "GET", `/api/v1/documents/${id}`))
    .body?.publicationId;
  check(
    `Setup: ${who} is published`,
    approval.status < 300 && typeof publicationId === "string",
    `${proposal.status}/${approval.status} ${approval.body?.code ?? ""}`,
  );
  if (typeof publicationId !== "string") return;
  await drawnAt(`${origin}/#m/pub/${publicationId}`, "the published version");

  // The design system's Usage page names this off-brand diagram (DG-610).
  await admin.goto(`${origin}/#m/design/${system.id}/usage`, {
    waitUntil: "domcontentloaded",
  });
  await admin.reload({ waitUntil: "domcontentloaded" });
  await verify(`${who}: the Usage page names it off brand`, async () => {
    const part = admin.locator("[data-usage-off-brand]");
    await expect(part).toContainText(/\d+ off brand/, { timeout: 60000 });
    // Earlier runs of this step leave diagrams behind, so this one may be past the first ten.
    const all = part.locator("[data-usage-off-brand-all]");
    if ((await all.count()) > 0) await all.click();
    await expect(part.locator(`[data-usage-asset="${id}"]`)).toHaveText(
      "Brand fills",
    );
  });

  // The element dialog's fill colour control, by keyboard (DG-610 B6).
  const modal = admin.locator('[data-slot="element-edit"]');
  const fill = modal.locator('[data-slot="element-edit-field-fill"]');
  const list = fill.getByRole("combobox");
  const hex = fill.locator("[data-colour-custom] input");
  const card = admin
    .locator('.react-flow__node[data-id="card"] [data-slot="arch-service"]')
    .filter({ visible: true })
    .first();
  const openDialog = async () => {
    await card.click({ button: "right" });
    await admin.locator('[data-menu-entry="edit-element"]').click();
    await expect(modal).toBeVisible({ timeout: 30000 });
    await modal.getByRole("tab", { name: "Appearance" }).click();
  };
  // A list that fades out is still the top layer and still takes the next key.
  const listGone = async () => {
    await expect(admin.getByRole("listbox")).toHaveCount(0);
    await expect(list).toBeFocused();
  };
  /** Open the list and take its first ("Home") or last ("End") entry. */
  const take = async (end) => {
    await list.focus();
    await admin.keyboard.press("Enter");
    await expect(admin.getByRole("listbox")).toBeVisible();
    await admin.keyboard.press(end);
    const options = admin.getByRole("option");
    await expect(
      end === "Home" ? options.first() : options.last(),
    ).toBeFocused();
    await admin.keyboard.press("Enter");
    await listGone();
  };
  const save = async () => {
    await modal.locator('[data-slot="element-edit-save"]').click();
    await expect(modal).toHaveCount(0);
  };
  const stored = async () => (await headOf(admin, id)).yaml;
  for (const scheme of [LIGHT, DARK]) {
    // A theme preference applies on the next load.
    await preferTheme(admin, scheme);
    await admin.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    await admin.locator('[data-slot="managed-document-edit"]').click();
    await expect(card).toBeVisible({ timeout: 60000 });
    await verify(`${who}: the editor is in ${scheme}`, async () =>
      expect(await appliedTheme(admin)).toBe(scheme),
    );
    await openDialog();
    await list.click();
    await verify(`${who}: the list shows swatches in ${scheme}`, async () => {
      await expect(
        admin.getByRole("option", { name: "Accent", exact: true }),
      ).toBeVisible();
      await expect(
        admin.getByRole("option").locator("[data-colour-swatch]").first(),
      ).toBeVisible();
    });
    await shot(admin, `brand-fill-control-${scheme}`);
    await admin.keyboard.press("Escape");
    await listGone();
    await expect(modal).toBeVisible();
    await admin.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
  }
  await openDialog();
  await take("Home");
  await take("End");
  await verify(`${who}: Custom colour brings the colour back`, () =>
    expect(hex).toHaveValue(NODE_FILL.written),
  );
  await hex.fill(TYPED.written);
  await save();
  await verify(`${who}: a typed colour is drawn and stored`, async () => {
    await expect(card).toHaveCSS("background-color", TYPED.drawn);
    await expect.poll(stored, { timeout: 30000 }).toContain(TYPED.written);
  });
  // The canvas is its own tab at 390 px, and the dialog closes when the window gets that narrow.
  await admin.setViewportSize(PHONE);
  await admin.getByRole("tab", { name: "Canvas" }).click();
  await expect(card).toBeVisible({ timeout: 30000 });
  await openDialog();
  await verify(`${who}: at 390 px no colour list`, async () => {
    await expect(modal).toBeVisible();
    await expect(fill).toHaveCount(0);
  });
  await shot(admin, "brand-fill-control-phone");
  await modal.locator('[data-slot="element-edit-cancel"]').click();
  await expect(modal).toHaveCount(0);
  await admin.setViewportSize(VIEWPORT);
  await expect(card).toBeVisible({ timeout: 30000 });
  await openDialog();
  // Back to the colour the diagram had.
  await hex.fill(NODE_FILL.written);
  await save();
  await verify(`${who}: the colour it had is written back`, () =>
    expect.poll(stored, { timeout: 30000 }).toBe(source),
  );
}

/**
 * A story of three slides, the second hidden; `first` and `second` are their sentences, the third
 * holds one box.
 */
const storyText = (title, first, second) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: ${JSON.stringify(title)}`,
    'customer: "Example customer"',
    "---",
    "",
    "--- {#s-first layout=title-content}",
    "# The first slide",
    "",
    first,
    "",
    "--- {#s-held layout=title-content hidden=true}",
    "# The held slide",
    "",
    second,
    "",
    "--- {#s-box layout=freeform}",
    "# The boxed slide",
    "",
    BOX_LINE,
    BOXED_WORDS,
    ":::",
    "",
  ].join("\n");

async function storyPart(
  origin,
  { admin, adminName },
  {
    api,
    check,
    verify,
    shot,
    personalRootId,
    headOf,
    fileMenu,
    openDocumentEditor,
    preferTheme,
    appliedTheme,
    VIEWPORT,
    LIGHT,
    DARK,
  },
) {
  const who = `${adminName}: a story off brand`;
  const title = `Brand story ${Date.now()}`;
  const plain = storyText(
    title,
    `${SLIDE_WORDS}\n\n${MOVED_BLOCK}`,
    HIDDEN_WORDS,
  );
  const coloredSpan = (words) =>
    `<span style="color: ${TEXT_COLOUR.written}; background-color: ${GROUND.written}">${words}</span>`;
  const tinted = (yaml) =>
    yaml
      .replace(SLIDE_WORDS, coloredSpan(SLIDE_WORDS))
      .replace(MOVED_WORDS, coloredSpan(MOVED_WORDS))
      .replace(
        HIDDEN_WORDS,
        `<span style="color: ${HIDDEN_COLOUR.written}">${HIDDEN_WORDS}</span>`,
      );
  const made = await api(admin, "POST", "/api/v1/stories", {
    folderId: await personalRootId(admin),
    title,
    yaml: plain,
  });
  const id = made.body?.id ?? made.body?.document?.id;
  check(
    `Setup: ${who} has a story`,
    made.status === 201 && Boolean(id),
    `${made.status} ${made.body?.code ?? ""}`,
  );
  if (!id) return;
  const path = `/api/v1/documents/${id}`;
  const stored = async () => (await headOf(admin, id)).yaml;
  const write = async (yaml) => {
    const now = await api(admin, "GET", path);
    const saved = await api(
      admin,
      "POST",
      `${path}/revisions`,
      {
        expectedRevisionId: now.body.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Brand switch walk",
      },
      { "If-Match": now.etag },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  };

  const window_ = admin.locator('[data-slot="document-properties"]');
  const toggle = window_.getByRole("switch", { name: ALLOW });
  const status = window_.locator('[data-slot="brand-switch-status"]');
  const saveStatus = admin.locator('[data-slot="managed-save-status"]');
  const edit = async () => {
    await admin.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    await openDocumentEditor(admin);
  };
  const view = (name) =>
    admin
      .locator(`[data-slot="story-view-controls"] [data-story-view="${name}"]`)
      .click();
  const switchIt = async () => {
    await fileMenu(admin, "Properties…");
    await expect(window_).toBeVisible({ timeout: 30000 });
    await toggle.click();
  };
  const close = async () => {
    await admin.keyboard.press("Escape");
    await expect(window_).toHaveCount(0);
  };
  const sentence = (scope, words) =>
    scope.locator("span[style]", { hasText: words }).first();
  const drawn = async (scope, words = SLIDE_WORDS) => {
    const span = sentence(scope, words);
    await expect(span).toBeVisible({ timeout: 60000 });
    await expect(span).toHaveCSS("color", TEXT_COLOUR.drawn);
    await expect(span).toHaveCSS("background-color", GROUND.drawn);
  };

  /** Box `b-walk` selected in the slide editor, the panel on its Slide tab. */
  const selectBox = async () => {
    await edit();
    await view("slides");
    await admin
      .locator(
        '[data-slot="story-filmstrip-entry"][data-slide-id="s-box"] [data-slot="story-filmstrip-slide"]',
      )
      .click();
    const frame = admin.locator('[data-box-frame="b-walk"]');
    await expect(frame).toBeVisible({ timeout: 60000 });
    const panel = admin.locator('[data-slot="story-panel"]');
    await expect(panel).toBeAttached();
    if ((await panel.getAttribute("data-state")) === "closed")
      await admin.locator('[data-slot="story-panel-toggle"]').click();
    await frame.click();
    await expect(frame).toHaveAttribute("aria-pressed", "true");
    await admin.locator('[data-story-panel-tab="slide"]').click();
  };

  /** The Slide tab's Colours, used on the box of the third slide. */
  const boxColours = async (off) => {
    const section = admin.locator('[data-slot="story-slide-tab-colours"]');
    const field = (key) =>
      section.locator(`[data-slot="story-element-${key}"]`);
    const hex = (key) => field(key).locator("[data-colour-custom] input");
    const set = async (key, colour) => {
      const list = field(key).getByRole("combobox");
      await list.focus();
      await admin.keyboard.press("Enter");
      await expect(admin.getByRole("listbox")).toBeVisible();
      await admin.keyboard.press("End");
      await expect(admin.getByRole("option").last()).toBeFocused();
      await admin.keyboard.press("Enter");
      await expect(admin.getByRole("listbox")).toHaveCount(0);
      await expect(list).toBeFocused();
      await hex(key).fill(colour);
    };
    const written = (attributes) =>
      off.replace(BOX_LINE, BOX_LINE.replace("}", `${attributes}}`));
    const inked = written(` color="${TEXT_COLOUR.written}"`);
    const both = written(
      ` color="${TEXT_COLOUR.written}" background-color="${GROUND.written}"`,
    );
    const saves = (text) => expect.poll(stored, { timeout: 30000 }).toBe(text);

    await preferTheme(admin, LIGHT);
    await selectBox();
    await verify(`${who}: a box offers its two colours`, async () => {
      for (const name of ["Text colour", "Background"])
        await expect(
          section.getByRole("combobox", { name, exact: true }),
        ).toHaveText("From the design");
    });
    await set("color", TEXT_COLOUR.written);
    await verify(`${who}: the text colour is one attribute`, () =>
      saves(inked),
    );
    await set("background-color", GROUND.written);
    await verify(`${who}: the background is one more`, () => saves(both));
    await admin.locator('[data-slot="story-undo"]').click();
    await verify(`${who}: one undo takes back the background`, async () => {
      await saves(inked);
      await expect(hex("background-color")).toHaveCount(0);
      await expect(hex("color")).toHaveValue(TEXT_COLOUR.written);
    });
    await set("background-color", GROUND.written);
    await verify(`${who}: the background is set again`, () => saves(both));

    for (const scheme of [LIGHT, DARK]) {
      // A theme preference applies on the next load.
      await preferTheme(admin, scheme);
      await selectBox();
      await verify(`${who}: the fields hold both in ${scheme}`, async () => {
        expect(await appliedTheme(admin)).toBe(scheme);
        await expect(
          section.getByRole("textbox", {
            name: "Text colour, colour value",
            exact: true,
          }),
        ).toHaveValue(TEXT_COLOUR.written);
        await expect(
          section.getByRole("textbox", {
            name: "Background, colour value",
            exact: true,
          }),
        ).toHaveValue(GROUND.written);
      });
      await shot(admin, `brand-story-box-control-${scheme}`);
      await admin.goto(`${origin}/#story/${id}/s-box&present`, {
        waitUntil: "domcontentloaded",
      });
      await admin.reload({ waitUntil: "domcontentloaded" });
      await verify(
        `${who}: the presentation draws the box's colours in ${scheme}`,
        async () => {
          const box = admin.locator(
            '[data-slot="present-stage"] [data-box][data-id="b-walk"]',
          );
          await expect(box).toBeVisible({ timeout: 60000 });
          await expect(box).toHaveCSS("background-color", GROUND.drawn);
          await expect(box.getByText(BOXED_WORDS)).toHaveCSS(
            "color",
            TEXT_COLOUR.drawn,
          );
        },
      );
      await shot(admin, `brand-story-box-present-${scheme}`);
    }
  };

  try {
    await admin.setViewportSize(VIEWPORT);
    await edit();
    await switchIt();
    await verify(`${who}: the switch adds only the brand line`, async () => {
      await expect(toggle).toBeChecked();
      await expect(status).toHaveText("Saved.", { timeout: 30000 });
      const yaml = await stored();
      expect(yaml).toMatch(OFF_LINE);
      expect(yaml.replace("brand: off\n", "")).toBe(plain);
    });
    await close();
    const off = await stored();
    await boxColours(off);
    await write(off);
    const coloured = tinted(off);
    await write(coloured);

    for (const scheme of [LIGHT, DARK]) {
      // A theme preference applies on the next load.
      await preferTheme(admin, scheme);
      await edit();
      await view("slides");
      const stage = admin.locator('[data-slot="story-slide-stage"]');
      await verify(`${who}: the slide draws both in ${scheme}`, async () => {
        expect(await appliedTheme(admin)).toBe(scheme);
        await drawn(stage);
      });
      await shot(admin, `brand-story-slide-${scheme}`);
      await admin
        .locator(
          '[data-slot="story-filmstrip-entry"][data-slide-id="s-held"] [data-slot="story-filmstrip-slide"]',
        )
        .click();
      await verify(
        `${who}: the editor draws the hidden slide's colour in ${scheme}`,
        () =>
          expect(sentence(stage, HIDDEN_WORDS)).toHaveCSS(
            "color",
            HIDDEN_COLOUR.drawn,
            { timeout: 30000 },
          ),
      );
      await admin.goto(`${origin}/#story/${id}/s-first&present`, {
        waitUntil: "domcontentloaded",
      });
      await admin.reload({ waitUntil: "domcontentloaded" });
      await verify(`${who}: the presentation draws both in ${scheme}`, () =>
        drawn(admin.locator('[data-slot="present-stage"]')),
      );
      await shot(admin, `brand-story-present-${scheme}`);
      // Slide motion over a fixed colour. It cannot repaint this text: an entrance or an exit
      // animates opacity and transform only, and the one motion rule that sets a colour
      // (slide-motion.ts) takes a stepping story embed's target, never an author's text. Played
      // here to the slide's last step, so that the entrance has run over the colour.
      await admin.emulateMedia({ reducedMotion: "no-preference" });
      const presenterView = admin.locator('[data-slot="presenter-view"]');
      const present = admin.locator('[data-slot="present-stage"]');
      const moved = present.locator('[data-id="p-moved"]');
      await verify(
        `${who}: the slide's colour keeps through its motion in ${scheme}`,
        async () => {
          await expect(presenterView).toHaveAttribute("data-beat", "0");
          await expect(moved).toBeHidden();
          await moved.evaluate((block) => {
            block.addEventListener("animationend", (event) => {
              block.setAttribute("data-walk-ended", event.animationName);
            });
          });
          await admin.locator('[data-present-control="continue"]').click();
          await expect(presenterView).toHaveAttribute("data-beat", "1");
          await expect(moved).toHaveAttribute(
            "data-walk-ended",
            "sv-slide-up",
            {
              timeout: 30000,
            },
          );
          await expect(moved).toHaveCSS("opacity", "1");
          await drawn(present, MOVED_WORDS);
          await drawn(present);
        },
      );
      await shot(admin, `brand-story-present-moved-${scheme}`);
      await admin.emulateMedia({ reducedMotion: null });
    }

    await edit();
    await switchIt();
    await verify(`${who}: the colours left are listed`, async () => {
      await expect(status).toContainText(TEXT_COLOUR.written);
      await expect(status).toContainText(GROUND.written);
      await expect(status).toContainText(HIDDEN_COLOUR.written);
      await expect(status).toContainText("Nothing was changed.");
      await expect(toggle).toBeChecked();
      expect(await stored()).toBe(coloured);
    });
    await shot(admin, "brand-story-colours-left");
    await close();

    // A refused save: the line deleted in Source while the colours are still there.
    await view("source");
    const line = admin
      .locator('[data-slot="managed-document"] .monaco-editor .view-line')
      .filter({ hasText: "brand: off" });
    await expect(line).toBeVisible({ timeout: 30000 });
    await line.click();
    await admin.keyboard.press("End");
    await admin.keyboard.press("Shift+Home");
    await admin.keyboard.press("Backspace");
    await verify(`${who}: the save is refused and says why`, async () => {
      await expect(saveStatus).toContainText("Colours outside", {
        timeout: 30000,
      });
      expect(await stored()).toBe(coloured);
    });
    await shot(admin, "brand-story-save-refused");
    await admin.keyboard.press(
      process.platform === "darwin" ? "Meta+z" : "Control+z",
    );
    await verify(`${who}: with the line back the refusal is gone`, () =>
      // The bar shows no status while it saves and once it has; a status elsewhere reads saved.
      expect(
        admin.locator(
          '[data-slot="managed-save-status"]:not([data-status="saved"])',
        ),
      ).toHaveCount(0, { timeout: 30000 }),
    );

    await write(off);
    await edit();
    await switchIt();
    await verify(`${who}: without colours it goes back on brand`, async () => {
      await expect(toggle).not.toBeChecked();
      await expect(status).toHaveText("Saved.", { timeout: 30000 });
      expect(await stored()).toBe(plain);
    });
    await close();
    await verify(`${who}: the off brand chip is gone`, () =>
      expect(admin.locator('[data-slot="off-brand-badge"]')).toHaveCount(0),
    );
  } finally {
    await admin.emulateMedia({ reducedMotion: null });
    await admin.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
    const current = await api(admin, "GET", path);
    const removed = await api(admin, "DELETE", path, undefined, {
      "If-Match": current.etag ?? "",
    });
    check(`${who}: the walk's story is removed`, removed.status < 300);
  }
}
