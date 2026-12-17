/**
 * DG-328 (B2): artwork is added, replaced and retired inside a theme draft.
 *
 * Makes a draft of the published theme and, on its document page (Edit, Form, Brand tab):
 * - the empty artwork state, then an add by dialog: a wrong file type and an oversize file are
 *   refused before sending, an unsafe SVG is refused by the server (422) with its reason and the
 *   draft's text is unchanged; a good SVG uploads and, after autosave, the saved text holds
 *   exactly one new `artwork.<slug>` block with the returned `sha256:` image;
 * - replace swaps only that piece's image; retire (after confirming) writes `null`; Undo retire
 *   puts the piece back; Escape cancels the dialogs; a taken name is refused;
 * - a text whose artwork the Form cannot write into (`artwork: [wave]`) is refused with Open in
 *   Source, without writing; View (no Edit) and a 390 px phone draw no editing control;
 * - screenshots light, dark and 390 px (empty, filled, error, refusal, read-only) to ATLAS_EVIDENCE
 *   (default /tmp/dg328-shots, prefix b2-).
 *
 * Starts its own throwaway hosted server unless ATLAS_TEST_ORIGIN names a running one.
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { parse } from "yaml";
import {
  startDevManagedHarness,
  waitForHarnessEvent,
  stopDevManagedHarness,
} from "./helpers/managed-dev-harness.mjs";

const PACK = loadOrganizationPack();
const LIGHT_THEME = PACK.manifest.theme.schemes.light;
const DARK_THEME = PACK.manifest.theme.schemes.dark;
const THEME_PREFERENCE_KEY = `${PACK.manifest.theme.storagePrefix}-theme-preference`;

const out = process.env.ATLAS_EVIDENCE ?? "/tmp/dg328-shots";
mkdirSync(out, { recursive: true });
const harness = process.env.ATLAS_TEST_ORIGIN
  ? null
  : startDevManagedHarness([], { logFile: join(out, "b2-server.log") });
const report = { checks: [] };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
let browser;

async function api(page, method, path, body, headers = {}) {
  // The app may still be navigating after sign-in; a read it cuts off runs again (a write never).
  for (let attempt = 0; ; attempt += 1)
    try {
      return await apiOnce(page, method, path, body, headers);
    } catch (error) {
      if (
        method !== "GET" ||
        attempt > 2 ||
        !/Execution context was destroyed/.test(String(error))
      )
        throw error;
      await page.waitForLoadState("load");
    }
}

async function apiOnce(page, method, path, body, headers) {
  return page.evaluate(
    async ({ method, path, body, headers }) => {
      const csrf =
        method === "GET"
          ? null
          : (
              await (
                await fetch("/api/auth/csrf", { cache: "no-store" })
              ).json()
            ).token;
      const response = await fetch(path, {
        method,
        cache: "no-store",
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(csrf ? { "X-CSRF-Token": csrf } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      return {
        status: response.status,
        etag: response.headers.get("etag"),
        body: parsed,
      };
    },
    { method, path, body, headers },
  );
}

/** The draft's saved text (its head revision). */
async function saved(page, id) {
  const current = await api(page, "GET", `/api/v1/documents/${id}`);
  const revision = await api(
    page,
    "GET",
    `/api/v1/documents/${id}/revisions/${current.body?.headRevisionId}`,
  );
  return {
    yaml: revision.body?.yaml ?? "",
    revisionId: current.body?.headRevisionId,
    etag: current.etag,
  };
}

/** Waits for autosave to store a text `accept` takes; answers it, or null after 30 s. */
async function savedWhen(page, id, accept) {
  let text = null;
  await expect
    .poll(
      async () => {
        const { yaml } = await saved(page, id);
        text = yaml;
        return accept(yaml);
      },
      { timeout: 30000, intervals: [250, 500, 1000] },
    )
    .toBe(true)
    .catch(() => {});
  return text !== null && accept(text) ? text : null;
}

/** Saves `text` as the draft's next revision through the API (the fixture, not the editor). */
async function saveText(page, id, text, summary) {
  const current = await api(page, "GET", `/api/v1/documents/${id}`);
  return api(
    page,
    "POST",
    `/api/v1/documents/${id}/revisions`,
    {
      expectedRevisionId: current.body?.headRevisionId,
      yaml: text,
      schemaVersion: "1",
      summary,
    },
    { "If-Match": current.etag },
  );
}

/** A draft of the published corporate theme with `change` applied to its text. */
async function themeDraft(page, change) {
  const area = await api(page, "GET", "/api/v1/design-area?limit=50");
  const folder = (area.body?.children?.items ?? []).find(
    (f) => f.slot === "design-themes",
  );
  let items = [];
  await expect
    .poll(
      async () => {
        const library = await api(
          page,
          "GET",
          `/api/v1/library?folderId=${folder?.id}&limit=100`,
        );
        items = (library.body?.items ?? []).filter((i) => i.kind === "theme");
        return items.length;
      },
      { timeout: 120000, intervals: [1000] },
    )
    .toBeGreaterThan(0)
    .catch(() => {});
  const listed = items.find((i) => /corporate/i.test(i.title)) ?? items[0];
  assert.ok(listed, "Design › Themes lists a published theme");
  const source = await api(page, "GET", `/api/v1/documents/${listed.id}`);
  const made = await api(page, "POST", "/api/v1/design-drafts", {
    sourcePublicationId: source.body?.publicationId,
  });
  assert.equal(made.status, 201, `a theme draft is made (${made.status})`);
  const id = made.body?.documentId ?? made.body?.id;
  const { yaml } = await saved(page, id);
  const next = change(yaml);
  const stored = await saveText(page, id, next, "DG-327 step 2 proof");
  assert.equal(
    stored.status,
    201,
    `the draft's fixture saves (${stored.status})`,
  );
  return { id, folderId: made.body?.folderId ?? source.body?.folderId };
}

/** Waits until every running animation (a panel's entrance) has finished, for a true screenshot. */
async function settled(page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        // A looping animation (a spinner) never finishes; only entrances are waited for.
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  );
}

async function setTheme(page, theme) {
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [THEME_PREFERENCE_KEY, theme],
  );
}

const editor = (page) => page.locator('[data-design-draft="theme"]');
const section = (page) => page.locator("[data-artwork-section]");

async function openDraft(page, origin, id) {
  await page.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.locator('[data-design-draft="theme"][data-design-ready]'),
  ).toBeVisible({ timeout: 30000 });
}

async function setEdit(page, on) {
  const button = page.locator('button[aria-keyshortcuts="E"]').first();
  if ((await button.count()) === 0) return false;
  const label = await button.getAttribute("aria-label");
  if (on ? label === "Edit" : label === "Done") await button.click();
  await expect(button).toHaveAttribute("aria-label", on ? "Done" : "Edit", {
    timeout: 15000,
  });
  return true;
}

async function chooseForm(page) {
  await page
    .locator('[data-slot="profile-editor-toggle"] [data-editor="visual"]')
    .first()
    .click();
  await expect(page.locator("[data-design-draft-editable]")).toBeVisible({
    timeout: 15000,
  });
}

async function chooseBrand(page) {
  const tab = editor(page).getByRole("tab", { name: "Brand", exact: true });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
}

/** Scrolls the artwork section into view and shoots the page. */
async function shoot(page, name) {
  await section(page).scrollIntoViewIfNeeded();
  await settled(page);
  await page.screenshot({ path: join(out, `b2-${name}.png`) });
}

const SVG = (colour) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><rect width="100" height="60" fill="${colour}"/><circle cx="50" cy="30" r="18" fill="#fff"/></svg>`,
  );
const UNSAFE = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
);
const file = (name, buffer, mimeType = "image/svg+xml") => ({
  name,
  mimeType,
  buffer,
});

/** The artwork of the draft's saved text once `accept` takes the text. */
async function savedArtwork(page, id, accept) {
  const text = await savedWhen(page, id, accept);
  return { text, artwork: text ? (parse(text).artwork ?? {}) : null };
}

try {
  const origin =
    process.env.ATLAS_TEST_ORIGIN ??
    (
      await waitForHarnessEvent(
        harness,
        (e) => e.event === "dev-managed-ready",
        "ready",
      )
    ).origin;
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/#home`);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.getByRole("button", { name: /Alex Admin/ }).click();
  await expect(page.getByText("Welcome, Alex Admin")).toBeVisible({
    timeout: 120000,
  });
  await expect
    .poll(
      async () => {
        const status = await api(page, "GET", "/api/v1/admin/starter-content");
        const state = status.body?.state;
        if (state !== "complete" && status.body?.canAdd)
          await api(page, "POST", "/api/v1/admin/starter-content");
        return state;
      },
      { timeout: 240000, intervals: [2000] },
    )
    .toBe("complete");
  await api(page, "GET", "/api/v1/public");

  // The draft starts with no artwork of its own.
  const draft = await themeDraft(page, (yaml) => {
    const doc = parse(yaml);
    return doc.artwork
      ? yaml.replace(/^artwork:\n(?: {2}.*\n|\s*\n)*/m, "")
      : yaml;
  });
  const id = draft.id;
  const TONES = [
    [LIGHT_THEME, "light"],
    [DARK_THEME, "dark"],
  ];
  /** The draft's page in `theme`, Edit on with the Form's Brand tab (or View with `edit` false). */
  const openEditing = async (target, theme, edit = true) => {
    await setTheme(target, theme);
    await openDraft(target, origin, id);
    if (edit) {
      await setEdit(target, true);
      await chooseForm(target);
    }
    await chooseBrand(target);
  };
  /** A 390 px phone on the draft's page in light and dark: shots and no-control assertions. */
  const phoneShots = async (kind) => {
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: await context.storageState(),
    });
    const pp = await phone.newPage();
    for (const [theme, tone] of TONES) {
      await pp.goto(origin);
      await openEditing(pp, theme, false);
      check(
        `phone ${kind} ${tone}: no editing control, and says where to change`,
        (await section(pp).getByRole("button").count()) === 0 &&
          /larger screen/.test((await section(pp).textContent()) ?? ""),
      );
      await shoot(pp, `${kind}-${tone}-390`);
    }
    await phone.close();
  };
  const seeded = (await saved(page, id)).yaml;
  check("the draft starts with no artwork", !/^artwork:/m.test(seeded));

  // ---- Empty: light, dark ----
  for (const theme of [LIGHT_THEME, DARK_THEME]) {
    const tone = theme === LIGHT_THEME ? "light" : "dark";
    await setTheme(page, theme);
    await openDraft(page, origin, id);
    await setEdit(page, true);
    await chooseForm(page);
    await chooseBrand(page);
    check(
      `empty ${tone}: the empty state offers Add artwork`,
      (await section(page).locator("[data-design-empty]").count()) === 1 &&
        (await section(page)
          .getByRole("button", { name: "Add artwork" })
          .count()) === 1,
    );
    await shoot(page, `empty-${tone}-1280`);
  }
  await phoneShots("empty");

  // ---- Add: refusals first ----
  await setTheme(page, LIGHT_THEME);
  await openDraft(page, origin, id);
  await setEdit(page, true);
  await chooseForm(page);
  await chooseBrand(page);
  const dialog = page.locator('[data-dialog="artwork-piece"]');
  const input = dialog.locator("input[type=file]");
  const addButton = () =>
    section(page).getByRole("button", { name: "Add artwork" }).first();
  await addButton().click();
  await expect(dialog).toBeVisible();
  check(
    "the add dialog takes focus",
    await dialog.evaluate((el) => el.contains(document.activeElement)),
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  check(
    "Escape cancels the add dialog and focus returns to Add artwork",
    await page.evaluate(() =>
      Boolean(document.activeElement?.textContent?.includes("Add artwork")),
    ),
  );
  await addButton().click();
  await input.setInputFiles(
    file("note.gif", Buffer.from("GIF89a"), "image/gif"),
  );
  await dialog.getByLabel("Name").fill("Wave");
  check(
    "a wrong file type is refused before sending",
    /Only SVG, PNG, JPEG and WebP/.test((await dialog.textContent()) ?? ""),
  );
  await input.setInputFiles(file("big.svg", Buffer.alloc(600 * 1024, 32)));
  check(
    "an SVG over 512 KB is refused before sending",
    /512 KB/.test((await dialog.textContent()) ?? ""),
  );
  await input.setInputFiles(file("unsafe.svg", UNSAFE));
  await dialog.getByRole("button", { name: "Add to draft" }).click();
  await expect(dialog.locator("[data-upload-error]")).toBeVisible({
    timeout: 15000,
  });
  const refusalText =
    (await dialog.locator("[data-upload-error]").textContent()) ?? "";
  check(
    "an unsafe SVG is refused by the server with its reason, as two sentences",
    /cannot use this picture\. [A-Z]/.test(refusalText),
    refusalText,
  );
  check(
    "after a server refusal focus stays inside the dialog",
    await dialog.evaluate((el) => el.contains(document.activeElement)),
    await page.evaluate(
      () => document.activeElement?.outerHTML.slice(0, 80) ?? "none",
    ),
  );
  check(
    "the server's answer sits under the file row, before the Name field",
    await dialog.evaluate((el) => {
      const note = el.querySelector("[data-upload-error]");
      const name = el.querySelector("#artwork-name");
      return Boolean(
        note &&
        name &&
        note.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }),
  );
  await page.screenshot({ path: join(out, "b2-error-light-1280.png") });
  await input.setInputFiles(file("calm.svg", SVG("#2244aa")));
  check(
    "choosing another file clears the old server refusal",
    (await dialog.locator("[data-upload-error]").count()) === 0,
  );
  check(
    "the draft's text did not change after the refusals",
    (await saved(page, id)).yaml === seeded,
  );
  // The same refusal in dark, then back to light with the dialog open for the add below.
  await openEditing(page, DARK_THEME);
  await addButton().click();
  await input.setInputFiles(file("unsafe.svg", UNSAFE));
  await dialog.getByLabel("Name").fill("Wave");
  await dialog.getByRole("button", { name: "Add to draft" }).click();
  await expect(dialog.locator("[data-upload-error]")).toBeVisible({
    timeout: 15000,
  });
  check(
    "after a server refusal in dark focus stays inside the dialog",
    await dialog.evaluate((el) => el.contains(document.activeElement)),
  );
  await page.screenshot({ path: join(out, "b2-error-dark-1280.png") });
  await openEditing(page, LIGHT_THEME);
  await addButton().click();
  await dialog.getByLabel("Name").fill("Wave");

  // ---- Add: success ----
  await input.setInputFiles(file("wave.svg", SVG("#00aa66")));
  await dialog.getByRole("button", { name: "Add to draft" }).click();
  await expect(dialog).toBeHidden({ timeout: 15000 });
  const added = await savedArtwork(page, id, (t) => /^artwork:/m.test(t));
  const hashA = added.artwork?.wave?.image;
  check(
    "an add writes one artwork.wave block with a sha256 image",
    Object.keys(added.artwork ?? {}).length === 1 &&
      /^sha256:[a-f0-9]{64}$/.test(hashA ?? ""),
    JSON.stringify(added.artwork),
  );
  check(
    "the new piece is drawn in the section",
    (await section(page).locator('[data-artwork="wave"]').count()) === 1,
  );
  const got = await api(
    page,
    "GET",
    `/api/v1/theme-artwork?image=${encodeURIComponent(hashA)}`,
  );
  check(
    "the stored picture is readable by its hash",
    got.status === 200,
    got.status,
  );
  await addButton().click();
  await input.setInputFiles(file("wave2.svg", SVG("#0066aa")));
  await dialog.getByLabel("Name").fill("wave");
  await dialog.getByRole("button", { name: "Add to draft" }).click();
  check(
    "a taken name is refused",
    /already has this name/.test((await dialog.textContent()) ?? ""),
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // ---- Replace ----
  await section(page)
    .getByRole("button", { name: /Replace picture of/ })
    .click();
  await input.setInputFiles(file("wave-b.svg", SVG("#aa0066")));
  await dialog.getByRole("button", { name: "Replace picture" }).click();
  await expect(dialog).toBeHidden({ timeout: 15000 });
  const replaced = await savedArtwork(
    page,
    id,
    (t) => /^artwork:/m.test(t) && !t.includes(hashA ?? "x"),
  );
  const hashB = replaced.artwork?.wave?.image;
  check(
    "a replace changes only the image",
    Boolean(hashB) &&
      hashB !== hashA &&
      JSON.stringify({ ...replaced.artwork.wave, image: 0 }) ===
        JSON.stringify({ ...added.artwork.wave, image: 0 }),
    JSON.stringify(replaced.artwork),
  );

  // ---- Filled screenshots ----
  for (const theme of [LIGHT_THEME, DARK_THEME]) {
    await setTheme(page, theme);
    await openDraft(page, origin, id);
    await setEdit(page, true);
    await chooseForm(page);
    await chooseBrand(page);
    await shoot(
      page,
      `filled-${theme === LIGHT_THEME ? "light" : "dark"}-1280`,
    );
  }
  await setTheme(page, LIGHT_THEME);
  await openDraft(page, origin, id);
  await setEdit(page, true);
  await chooseForm(page);
  await chooseBrand(page);

  check(
    "a filled card names the picture's format, not a family code",
    /SVG picture/.test(
      (await section(page).locator('[data-artwork="wave"]').textContent()) ??
        "",
    ) &&
      !/background/.test(
        (await section(page).locator('[data-artwork="wave"]').textContent()) ??
          "",
      ),
  );
  // The replace dialog, in light, for the evidence set.
  await section(page)
    .getByRole("button", { name: /^Replace picture/ })
    .first()
    .click();
  await expect(dialog).toBeVisible();
  await settled(page);
  await page.screenshot({
    path: join(out, "b2-replace-dialog-light-1280.png"),
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // ---- Retire (Escape cancels first), Undo retire ----
  const retire = section(page).getByRole("button", { name: /^Retire/ });
  await retire.focus();
  await page.keyboard.press("Enter");
  const confirm = page.locator('[data-dialog="retire"]');
  await expect(confirm).toBeVisible();
  await settled(page);
  check(
    "the retire confirmation promises an undo until you reload the page and never says flagged",
    /until you reload the page/.test((await confirm.textContent()) ?? "") &&
      /whose design places it/.test((await confirm.textContent()) ?? "") &&
      !/flagged/.test((await confirm.textContent()) ?? ""),
  );
  await page.screenshot({ path: join(out, "b2-retire-dialog-light-1280.png") });
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  check(
    "Escape cancels Retire and nothing is written",
    (await saved(page, id)).yaml.includes(hashB),
  );
  const retireOnce = async () => {
    await retire.click();
    await confirm.getByRole("button", { name: "Retire piece" }).click();
    return savedArtwork(page, id, (t) => /wave: null/.test(t));
  };
  const retired = await retireOnce();
  check(
    "a retire writes artwork.wave: null",
    retired.artwork?.wave === null,
    JSON.stringify(retired.artwork),
  );
  await section(page)
    .getByRole("button", { name: /Undo retire/ })
    .click();
  const back = await savedArtwork(
    page,
    id,
    (t) => !/wave: null/.test(t) && t.includes(hashB),
  );
  check(
    "Undo retire puts the piece back with its image",
    back.artwork?.wave?.image === hashB,
    JSON.stringify(back.artwork),
  );
  const beforeRetire = (await saved(page, id)).yaml;
  await retireOnce();
  await shoot(page, "retired-light-1280");
  await openEditing(page, LIGHT_THEME);
  {
    const card = section(page).locator('[data-artwork="wave"][data-retired]');
    const words = (await card.textContent()) ?? "";
    check(
      "after a reload the retired card shows a name in words, never the slug, and says to restore it in Source",
      /Wave/.test(words) &&
        !/>wave</.test(await card.innerHTML()) &&
        /Restore it in Source/.test(words) &&
        (await card.locator("[data-open-source]").count()) === 1,
      words,
    );
    await shoot(page, "retired-reload-light-1280");
  }
  await openEditing(page, DARK_THEME);
  check(
    "after a reload the piece stays Retired and offers no Undo (its mapping is gone from the text)",
    (await section(page)
      .locator('[data-artwork="wave"][data-retired]')
      .count()) === 1 &&
      (await section(page)
        .getByRole("button", { name: /Undo retire/ })
        .count()) === 0,
  );
  await shoot(page, "retired-dark-1280");
  await shoot(page, "retired-reload-dark-1280");
  const restored = await saveText(page, id, beforeRetire, "DG-328 proof");
  check(
    "the pre-retire text is restored",
    restored.status === 201,
    restored.status,
  );
  await openEditing(page, LIGHT_THEME);

  // ---- Undo retire survives a tab switch and a trip to Source (the memory outlives the section) ----
  await openEditing(page, DARK_THEME);
  await retireOnce();
  await section(page)
    .locator('[data-artwork="wave"][data-retired]')
    .waitFor({ timeout: 15000 });
  await shoot(page, "retired-session-dark-1280");
  const undoButton = () =>
    section(page).getByRole("button", { name: /Undo retire/ });
  check(
    "Undo retire is offered right after the retirement",
    (await undoButton().count()) === 1,
  );
  const tabs = editor(page).getByRole("tab");
  for (let i = 0; i < (await tabs.count()); i += 1) {
    if ((await tabs.nth(i).getAttribute("aria-selected")) !== "true") {
      await tabs.nth(i).click();
      break;
    }
  }
  await chooseBrand(page);
  check(
    "Undo retire survives a switch to another tab and back",
    (await undoButton().count()) === 1,
  );
  await page
    .locator('[data-slot="profile-editor-toggle"] [data-editor="source"]')
    .first()
    .click();
  await expect(page.locator(".monaco-editor").first()).toBeVisible({
    timeout: 30000,
  });
  await chooseForm(page);
  await chooseBrand(page);
  check(
    "Undo retire survives Form to Source to Form",
    (await undoButton().count()) === 1,
  );
  await undoButton().click();
  const afterTrips = await savedArtwork(
    page,
    id,
    (t) => !/wave: null/.test(t) && t.includes(hashB),
  );
  check(
    "Undo after those trips restores the piece with its image",
    afterTrips.artwork?.wave?.image === hashB,
    JSON.stringify(afterTrips.artwork),
  );

  // ---- A slow upload: one request for a double submit, Cancel writes nothing, busy dialog ----
  await openEditing(page, LIGHT_THEME);
  const slowBefore = (await saved(page, id)).yaml;
  let posts = 0;
  let release = () => {};
  const held = new Promise((resolve) => (release = resolve));
  await page.route("**/theme-artwork", async (route) => {
    if (route.request().method() === "POST") {
      posts += 1;
      await held;
    }
    await route.continue();
  });
  await addButton().click();
  await input.setInputFiles(file("slow.svg", SVG("#aa3366")));
  await dialog.getByLabel("Name").fill("Slow");
  await dialog.locator("form").evaluate((form) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(
    dialog.getByRole("button", { name: "Storing picture…" }),
  ).toBeVisible();
  await settled(page);
  await page.screenshot({ path: join(out, "b2-busy-light-1280.png") });
  await page.waitForTimeout(800);
  check("a double submit sends one upload", posts === 1, String(posts));
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  release();
  await page.waitForTimeout(2000);
  await page.unroute("**/theme-artwork");
  check(
    "Cancel while a picture is storing writes nothing into the draft",
    (await saved(page, id)).yaml === slowBefore &&
      (await section(page).locator('[data-artwork="slow"]').count()) === 0,
  );

  // ---- A cancelled upload does not leak into the next opening ----
  {
    await openEditing(page, LIGHT_THEME);
    let n = 0;
    let letGo = () => {};
    const firstHeld = new Promise((resolve) => (letGo = resolve));
    await page.route("**/theme-artwork", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      n += 1;
      if (n === 1) {
        await firstHeld;
        return route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({ error: "the SVG may not hold scripts" }),
        });
      }
      return route.continue();
    });
    await addButton().click();
    await input.setInputFiles(file("ghost.svg", SVG("#aa3366")));
    await dialog.getByLabel("Name").fill("Ghost");
    await dialog.getByRole("button", { name: "Add to draft" }).click();
    await expect.poll(() => n).toBe(1);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await addButton().click();
    check(
      "a reopened dialog starts clean while the cancelled upload is still held",
      (await dialog.locator("[data-upload-error]").count()) === 0 &&
        (await dialog.getByLabel("Name").inputValue()) === "",
    );
    await input.setInputFiles(file("second.svg", SVG("#226688")));
    await dialog.getByLabel("Name").fill("Second");
    await dialog.getByRole("button", { name: "Add to draft" }).click();
    await expect(section(page).locator('[data-artwork="second"]')).toBeVisible({
      timeout: 15000,
    });
    check(
      "the reopened dialog's submit works while the old upload is held",
      n === 2,
      String(n),
    );
    letGo();
    await page.waitForTimeout(1500);
    await addButton().click();
    check(
      "the cancelled upload's later refusal shows nowhere, not even in the next opening",
      (await page.locator("[data-upload-error]").count()) === 0 &&
        (await page.locator("[data-artwork-refusal]").count()) === 0,
    );
    await page.keyboard.press("Escape");
    await page.unroute("**/theme-artwork");
    const undone = await saveText(page, id, slowBefore, "DG-328 proof");
    check(
      "the pre-cancel text is restored",
      undone.status === 201,
      undone.status,
    );
  }

  // ---- A stored oklch colour is shown in full ----
  await openEditing(page, LIGHT_THEME);
  {
    const rows = editor(page).locator("[data-role]");
    if ((await rows.count()) > 0)
      await rows.first().locator("button").first().click();
    const fields = editor(page).locator("[data-hex-input]");
    await fields
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => {});
    const measured = await fields.evaluateAll((els) =>
      els.map((el) => ({
        value: el.value,
        clipped: el.scrollWidth > el.clientWidth + 1,
      })),
    );
    check(
      "a colour field holding an oklch value shows it in full",
      measured.some((m) => m.value.includes("oklch")) &&
        measured.every((m) => !m.clipped),
      JSON.stringify(measured),
    );
    await fields.first().scrollIntoViewIfNeeded();
    await settled(page);
    await page.screenshot({
      path: join(out, "b2-colour-oklch-light-1280.png"),
    });
  }
  await openEditing(page, LIGHT_THEME);

  // ---- Keyboard only: Tab order, visible focus, dialog containment, Escape ----
  const where = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      const style = getComputedStyle(el);
      return {
        name: (el.getAttribute("aria-label") || el.textContent || "")
          .trim()
          .replace(/\s+/g, " "),
        inDialog: Boolean(el.closest("[role=dialog]")),
        ring:
          style.boxShadow !== "none" ||
          (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0),
      };
    });
  await addButton().focus();
  await page.keyboard.press("Tab");
  const toReplace = await where();
  await page.keyboard.press("Tab");
  const toRetire = await where();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  const toAdd = await where();
  check(
    "keyboard: Tab goes Add artwork, then the card's Replace, then its Retire, each with a visible focus ring",
    /Add artwork/.test(toAdd.name) &&
      /^Replace picture of Wave/.test(toReplace.name) &&
      /^Retire Wave/.test(toRetire.name) &&
      toAdd.ring &&
      toReplace.ring &&
      toRetire.ring,
    JSON.stringify({ toAdd, toReplace, toRetire }),
  );
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  const stops = [];
  for (let step = 0; step < 6; step += 1) {
    stops.push(await where());
    await page.keyboard.press("Tab");
  }
  const names = stops.map((stop) => stop.name);
  check(
    "keyboard: focus stays in the dialog through its file button, Cancel and submit, each with a visible ring",
    stops.every((stop) => stop.inDialog && stop.ring) &&
      names.some((n) => /Choose (a|another) file/.test(n)) &&
      names.some((n) => n === "Cancel") &&
      names.some((n) => n === "Replace picture"),
    JSON.stringify(names),
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page
    .waitForFunction(
      () =>
        /^Replace picture of Wave/.test(
          (document.activeElement?.textContent ?? "").trim(),
        ),
      null,
      { timeout: 3000 },
    )
    .catch(() => {});
  const returned = await where();
  check(
    "keyboard: Escape closes the dialog and focus returns to the card's Replace",
    /^Replace picture of Wave/.test(returned.name),
    returned.name,
  );

  // ---- Reduced motion: the dialog opens with no transition ----
  const motion = (target) =>
    target.locator('[data-dialog="artwork-piece"]').evaluate((el) => {
      const style = getComputedStyle(el);
      const ms = (list) =>
        list
          .split(",")
          .map((v) => parseFloat(v) * (v.trim().endsWith("ms") ? 1 : 1000));
      return {
        animation: ms(style.animationDuration),
        transition: ms(style.transitionDuration),
      };
    });
  await addButton().click();
  await expect(dialog).toBeVisible();
  const normal = await motion(page);
  await page.keyboard.press("Escape");
  const calm = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
    storageState: await context.storageState(),
  });
  const cp = await calm.newPage();
  await cp.goto(origin);
  await openEditing(cp, LIGHT_THEME);
  await cp
    .locator("[data-artwork-section]")
    .getByRole("button", { name: "Add artwork" })
    .first()
    .click();
  await expect(cp.locator('[data-dialog="artwork-piece"]')).toBeVisible();
  const reduced = await motion(cp);
  check(
    "reduced motion: the dialog's animation and transition are removed",
    [...reduced.animation, ...reduced.transition].every((v) => v < 1) &&
      [...normal.animation, ...normal.transition].some((v) => v > 1),
    JSON.stringify({ normal, reduced }),
  );
  await calm.close();

  // ---- View (both tones) and phone (filled) draw no editing control ----
  for (const [theme, tone] of TONES) {
    await openEditing(page, theme, false);
    check(
      `View ${tone} draws no artwork control`,
      (await section(page)
        .getByRole("button", { name: /Add artwork|Replace|Retire/ })
        .count()) === 0,
    );
    await shoot(page, `readonly-${tone}-1280`);
  }
  await phoneShots("filled");

  // ---- A text the Form cannot write into: refusal with Open in Source ----
  const current = await saved(page, id);
  const stored = await saveText(
    page,
    id,
    current.yaml.replace(
      /^artwork:\n(?: {2}.*\n|\s*\n)*/m,
      "artwork: [wave]\n",
    ),
    "DG-328 proof",
  );
  check("the source-only fixture saves", stored.status === 201, stored.status);
  await setTheme(page, LIGHT_THEME);
  await openDraft(page, origin, id);
  await setEdit(page, true);
  await chooseForm(page);
  await chooseBrand(page);
  const beforeText = (await saved(page, id)).yaml;
  await section(page).scrollIntoViewIfNeeded();
  // The Source-only state in dark, then in light (which also opens Source).
  for (const [theme, tone] of [
    [DARK_THEME, "dark"],
    [LIGHT_THEME, "light"],
  ]) {
    await openEditing(page, theme);
    check(
      `a text with a list for artwork shows the Source-only state in ${tone}, with no Add and no empty state`,
      (await page.locator("[data-artwork-source-only]").count()) === 1 &&
        (await section(page)
          .getByRole("button", { name: "Add artwork" })
          .count()) === 0 &&
        (await section(page).locator("[data-design-empty]").count()) === 0 &&
        (await page
          .locator("[data-artwork-source-only] [data-open-source]")
          .count()) === 1,
    );
    await shoot(page, `refusal-${tone}-1280`);
  }
  check(
    "nothing was uploaded or written",
    (await saved(page, id)).yaml === beforeText,
  );
  // A reader (View) gets one neutral sentence and no Source button; a phone gets neither.
  await openEditing(page, LIGHT_THEME, false);
  check(
    "a reader sees a neutral sentence, with no Open in Source",
    (await page.locator("[data-artwork-source-only]").count()) === 1 &&
      (await page.locator("[data-artwork-source-only] button").count()) === 0 &&
      !/Change it in Source/.test(
        (await page.locator("[data-artwork-source-only]").textContent()) ?? "",
      ),
  );
  await shoot(page, "refusal-view-light-1280");
  // The unreadable-text alert for an editor at 1280 and a phone at 390 (the text, then restored).
  {
    const good = (await saved(page, id)).yaml;
    const broken = await saveText(
      page,
      id,
      "theme: [unclosed\n  x: 1\n",
      "DG-328 proof",
    );
    check("the unreadable fixture saves", broken.status === 201, broken.status);
    // Text that does not parse is met by the page itself before the Form's tabs exist.
    await setTheme(page, LIGHT_THEME);
    await openDraft(page, origin, id);
    await page.waitForTimeout(3000);
    await page.screenshot({ path: join(out, "b2-unreadable-light-1280.png") });
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: await context.storageState(),
    });
    const pp = await phone.newPage();
    await pp.goto(origin);
    await setTheme(pp, LIGHT_THEME);
    await openDraft(pp, origin, id);
    await pp.waitForTimeout(3000);
    await pp.screenshot({ path: join(out, "b2-unreadable-light-390.png") });
    await phone.close();
    const mended = await saveText(page, id, good, "DG-328 proof");
    check(
      "the text is restored after the unreadable fixture",
      mended.status === 201,
      mended.status,
    );
  }
  {
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: await context.storageState(),
    });
    const pp = await phone.newPage();
    for (const [theme, tone] of TONES) {
      await pp.goto(origin);
      await openEditing(pp, theme, false);
      check(
        `phone ${tone}: the Source-only text shows no alert and no button, only where to change`,
        (await pp.locator("[data-artwork-source-only]").count()) === 0 &&
          (await section(pp).getByRole("button").count()) === 0 &&
          /larger screen/.test((await section(pp).textContent()) ?? ""),
      );
      await shoot(pp, `refusal-${tone}-390`);
    }
    await phone.close();
  }
  await openEditing(page, LIGHT_THEME);
  await page.locator("[data-artwork-source-only] [data-open-source]").click();
  await expect(page.locator(".monaco-editor").first()).toBeVisible({
    timeout: 30000,
  });
  check("Open in Source shows the page's Source", true);

  check("no page error", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("run", false, error?.stack ?? error);
} finally {
  writeFileSync(join(out, "b2-report.json"), JSON.stringify(report, null, 2));
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
const failed = report.checks.filter((c) => !c.ok);
console.log(
  `${report.checks.length - failed.length} pass, ${failed.length} fail`,
);
process.exitCode = failed.length ? 1 : 0;
