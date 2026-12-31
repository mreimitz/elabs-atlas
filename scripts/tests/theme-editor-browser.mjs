/**
 * DG-327 step 2: the theme editor on a draft's page writes the draft's text.
 *
 * Makes a draft of the published corporate theme, adds comments to its text, and on the draft's
 * document page:
 * - edits a role for both schemes by mouse, one scheme by keyboard, a font by keyboard and a logo
 *   by mouse; after each autosave it reads the saved revision and checks that only the intended
 *   lines changed and that every comment survived;
 * - takes back a field's typing with Escape, resets a role to its parent (Use inherited), and
 *   undoes and redoes that from the keyboard;
 * - edits the text in Source and then a role in the Form: the Source edit is kept; a Source edit
 *   the Form has not drawn yet is refused ("changed"), and a text that does not parse is refused
 *   ("invalid", with Open in Source), each without writing anything;
 * - checks View (the owner's caption), a reader the draft is shared with, a 390 px phone (no
 *   Edit, the larger-screen note), the empty and loading states and reduced motion;
 * - records the time from a keystroke to the next frame (an edit) and from a scheme click to the
 *   next frame (a scheme switch), and screenshots light and dark at 1280 and 390.
 * - New theme (round 3): the button in Design › Themes (owner only, wide screens), its dialog by
 *   keyboard (focus, Escape, a name with no letter, a taken name, a refusal, a lost connection,
 *   the derived id), the landing on the new draft's page (every row inherited from Base; a set
 *   colour reads Overridden), Suggest changes into Themes and its approval (a new theme at
 *   version 1; Corporate keeps its version), light, dark and 390 px; a reader gets no button
 *   and a 404.
 * Evidence goes to ATLAS_EVIDENCE (default `.local/review/DG-327/theme`).
 *
 * Starts its own throwaway hosted server unless ATLAS_TEST_ORIGIN names a running one.
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { parse } from "yaml";
import {
  startDevManagedHarness,
  waitForHarnessEvent,
  stopDevManagedHarness,
} from "./helpers/managed-dev-harness.mjs";
import { phoneControlNames, settledFaults } from "./helpers/phone-controls.mjs";
import { releaseDesignText } from "./helpers/release-design.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;
const LIGHT_THEME = THEME_NAMES.light;
const DARK_THEME = THEME_NAMES.dark;
const THEME_PREFERENCE_KEY = `${ORGANIZATION_PACK.manifest.theme.storagePrefix}-theme-preference`;

const out = process.env.ATLAS_EVIDENCE ?? ".local/review/DG-327/theme";
mkdirSync(out, { recursive: true });
const harness = process.env.ATLAS_TEST_ORIGIN
  ? null
  : startDevManagedHarness([], { logFile: join(out, "server.log") });
const report = { checks: [], latency: {} };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
/** A check the active pack cannot drive: named with its reason, never counted as a pass. */
const skip = (name, reason) => {
  (report.skipped ??= []).push({ name, reason });
  console.log(`SKIP ${name} (${reason})`);
};
// DG-619: the theme editor offers a logo only when the catalog has one, and the neutral pack (the
// only pack in a public checkout) ships none, so the logo checks run only where the pack has one.
const PACK_LOGOS = Object.values(parse(releaseDesignText()) ?? {}).some(
  (piece) => piece?.family === "logo",
);
const NO_LOGO = "the active pack's catalog has no logo piece";
/**
 * One part of the proof that does not need the part before it. A step that throws is a FAIL of its
 * own and the run goes on, so one run names every failure; the exit code still counts it. `after`
 * always runs: what the part changed on the page (a route, the window, the theme) is put back.
 */
async function part(name, run, after = async () => {}) {
  try {
    await run();
  } catch (error) {
    check(`${name}: the step ran to its end`, false, error?.stack ?? error);
  }
  try {
    await after();
  } catch (error) {
    check(`${name}: its page was put back`, false, error?.stack ?? error);
  }
}
let browser;

/** The comments the proof adds to the draft's text; every edit must keep each one. */
const COMMENTS = [
  "# Brand palette: the company colours.",
  "# body text on paper",
  "# Slides follow the brand.",
  "# Fonts: both are OFL families.",
  "# Diagram colours, drawn on the dark ground.",
  "# Illustration palette, per scheme.",
];

function withComments(text) {
  // DG-619: anchored on the text's own lines, not one pack's values: the brand group's ink line
  // whatever its colour, and the fonts group, or the document group where the theme names no
  // fonts (the neutral pack's does not).
  const next = text
    .replace(/^brand:$/m, `${COMMENTS[0]}\nbrand:`)
    .replace(/^(brand:\n(?: {2}.*\n)*? {2}ink: .*)$/m, `$1 ${COMMENTS[1]}`)
    .replace(/^slide:$/m, `${COMMENTS[2]}\nslide:`)
    .replace(
      /^fonts:$/m.test(text) ? /^fonts:$/m : /^document:$/m,
      (line) => `${COMMENTS[3]}\n${line}`,
    )
    .replace(/^diagram:$/m, `${COMMENTS[4]}\ndiagram:`)
    .replace(/^illustration:$/m, `${COMMENTS[5]}\nillustration:`);
  return next;
}

const missingComments = (text) =>
  COMMENTS.filter((comment) => text.split(comment).length !== 2);

/** The lines that differ between two texts: what one splice removed and added. */
function changedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start])
    start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  return { removed: a.slice(start, endA), added: b.slice(start, endB) };
}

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

/** Each theme draft's text as Atlas made it, before a fixture changed it. */
const madeTexts = new Map();
/**
 * A draft of the published corporate theme with `change` applied to its text. DG-619: a person has
 * one draft of a design in a package (DG-547), so a second call answers the first one's draft,
 * changed text and all; every fixture therefore starts from the text the draft was made with.
 */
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
  if (!madeTexts.has(id)) madeTexts.set(id, (await saved(page, id)).yaml);
  const next = change(madeTexts.get(id));
  const stored = await saveText(page, id, next, "DG-327 step 2 proof");
  assert.equal(
    stored.status,
    201,
    `the draft's fixture saves (${stored.status})`,
  );
  return {
    id,
    folderId: made.body?.folderId ?? source.body?.folderId,
    publicationId: source.body?.publicationId,
  };
}

async function setTheme(page, theme) {
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [THEME_PREFERENCE_KEY, theme],
  );
}

const editor = (page) => page.locator('[data-design-draft="theme"]');

async function openDraft(page, origin, id) {
  await page.goto(`${origin}/#m/doc/${id}`, { waitUntil: "domcontentloaded" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.locator('[data-design-draft="theme"][data-design-ready]'),
  ).toBeVisible({ timeout: 30000 });
}

/**
 * DG-619: opens the draft and waits until this load has read the person's Personal area. The
 * Draft marker needs that area, so counting no marker before it is read would prove nothing.
 */
async function openDraftWithPersonal(page, origin, id) {
  await openDraft(page, origin, id);
  let loaded = false;
  const committed = (frame) => {
    if (frame === page.mainFrame()) loaded = true;
  };
  page.on("framenavigated", committed);
  const [answer] = await Promise.all([
    page.waitForResponse(
      (response) =>
        loaded && new URL(response.url()).pathname === "/api/v1/personal",
      { timeout: 30000 },
    ),
    page.reload({ waitUntil: "domcontentloaded" }),
  ]);
  page.off("framenavigated", committed);
  if (!answer.ok()) throw new Error(`Personal area: ${answer.status()}`);
  await expect(
    page.locator('[data-design-draft="theme"][data-design-ready]'),
  ).toBeVisible({ timeout: 30000 });
  // The answer is drawn a moment after it arrives.
  await page.waitForTimeout(500);
}

async function setEdit(page, on) {
  const button = page.locator('button[aria-keyshortcuts="E"]').first();
  if ((await button.count()) === 0) return false;
  const label = await button.getAttribute("aria-label");
  if (on ? label === "Edit" : label === "Done") await button.click();
  await expect(button).toHaveAttribute("aria-label", on ? "Done" : "Edit", {
    timeout: 15000,
  });
  await expect(
    page.locator('[data-design-draft="theme"][data-design-ready]'),
  ).toBeVisible({ timeout: 30000 });
  return true;
}

async function chooseEditor(page, which) {
  await page
    .locator(`[data-slot="profile-editor-toggle"] [data-editor="${which}"]`)
    .first()
    .click();
  if (which === "visual")
    await expect(page.locator("[data-design-draft-editable]")).toBeVisible({
      timeout: 15000,
    });
  else
    await expect(page.locator(".monaco-editor").first()).toBeVisible({
      timeout: 30000,
    });
}

async function chooseTab(page, label) {
  const tab = editor(page).getByRole("tab", { name: label, exact: true });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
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

/**
 * DG-619: the controls a phone's design page may draw. The rule: a control that only filters or
 * switches what is shown may stay on a phone; one that can change the draft may not. Each is
 * named by its role, its exact names and its place.
 */
const PHONE_CONTROLS = {
  search: {
    role: "searchbox",
    place: (page) => editor(page).locator("[data-system-editor]"),
  },
  "Only changed": {
    role: "switch",
    place: (page) => editor(page).locator("[data-only-changed]"),
  },
  "Preview scheme": {
    role: "radio",
    place: (page) =>
      editor(page)
        .getByRole("region", { name: "Preview", exact: true })
        .getByRole("radiogroup", { name: "Preview scheme", exact: true }),
  },
  "Version shown": {
    role: "radio",
    place: (page) =>
      editor(page)
        .getByRole("region", { name: "On real work", exact: true })
        .getByRole("radiogroup", { name: "Version shown", exact: true }),
  },
};

/** The page's buttons that edit (theme-editor.tsx, artwork-editor.tsx, row-checks.tsx). */
const EDIT_BUTTONS = [
  "[data-swatch-trigger]",
  '[data-action="add-artwork"]',
  "[data-undo]",
  "[data-redo]",
  '[data-slot="row-check-confirm"]',
];
/** Those that have a name alone; an artwork's own name follows, for screen readers. */
const EDIT_BUTTON_NAMES =
  /^(Use inherited$|Replace picture of |Retire |Undo retire )/;

/**
 * What is wrong with the controls of a phone's design page: each of `PHONE_CONTROLS` whose place
 * does not hold exactly the names in `expected`, once each, and every other control that can take
 * an edit, buttons included. A kind that is not as expected is not excepted at all. A control in a
 * tab that is not chosen counts: a tap on its tab reaches it. So does a disabled one: a phone shows
 * no editing control.
 */
async function phoneControlFaults(page, expected) {
  const faults = [];
  const excepted = [];
  for (const [kind, { role, place }] of Object.entries(PHONE_CONTROLS)) {
    const names = expected[kind];
    const all = place(page).getByRole(role, { includeHidden: true });
    const named = names.map((name) =>
      place(page).getByRole(role, { name, exact: true }),
    );
    const counts = await Promise.all(named.map((control) => control.count()));
    const total = await all.count();
    if (total === names.length && counts.every((count) => count === 1))
      for (const control of named) excepted.push(await control.elementHandle());
    else
      faults.push(
        `${kind}: expected ${names.length} (${names.join(", ")}), found ${total}, by name ${JSON.stringify(counts)}; none excepted`,
      );
  }
  const roles =
    "textbox searchbox combobox spinbutton slider switch checkbox radio";
  const others = await editor(page)
    .locator(
      [
        "input",
        "textarea",
        "select",
        '[contenteditable]:not([contenteditable="false"])',
        "[data-hex-input]",
        ...EDIT_BUTTONS,
        ...roles.split(" ").map((role) => `[role="${role}"]`),
      ].join(", "),
    )
    .or(
      editor(page).getByRole("button", {
        name: EDIT_BUTTON_NAMES,
        includeHidden: true,
      }),
    )
    .evaluateAll(
      (els, except) =>
        els
          .filter((el) => !except.includes(el))
          .map((el) =>
            `${el.cloneNode(false).outerHTML.replace(/ class="[^"]*"/, "")} ${el.textContent.trim()}`.slice(
              0,
              200,
            ),
          ),
      excepted,
    );
  return [...faults, ...others];
}

/**
 * The controls `phoneControlFaults` misses when they are put into the page one at a time: a field
 * of each sort, an editing button by its mark and one by its name, and a switch and a radio that
 * bear an allowed control's name, elsewhere on the page and in the allowed control's own place.
 * Each is taken out again.
 */
async function phoneControlsMissed(page, expected) {
  const area = PHONE_CONTROLS.search.place(page);
  const only = {
    tag: "button",
    set: { role: "switch" },
    text: "Only changed (1)",
  };
  const light = { tag: "button", set: { role: "radio" }, text: "Light" };
  const cases = [
    ["a text field", area, { tag: "input" }],
    ["a colour field", area, { tag: "input", set: { type: "color" } }],
    ["a disabled field", area, { tag: "input", set: { disabled: "" } }],
    ["editable text", area, { tag: "p", set: { contenteditable: "true" } }],
    ["Undo", area, { tag: "button", set: { "data-undo": "" } }],
    ["Use inherited", area, { tag: "button", text: "Use inherited" }],
    ["a switch", area, only],
    ["a radio", area, light],
  ];
  for (const [kind, control] of [
    ["Only changed", only],
    ["Preview scheme", light],
  ])
    if (expected[kind].length)
      cases.push([
        `another one in ${kind}`,
        PHONE_CONTROLS[kind].place(page),
        control,
      ]);
  const missed = [];
  for (const [name, place, control] of cases) {
    if ((await place.count()) !== 1) {
      missed.push(`${name}: its place is not there once`);
      continue;
    }
    await place.evaluate((el, { tag, set = {}, text = "" }) => {
      const added = document.createElement(tag);
      added.dataset.selfCheck = "";
      for (const [key, value] of Object.entries(set))
        added.setAttribute(key, value);
      added.textContent = text;
      el.append(added);
    }, control);
    try {
      const faults = await phoneControlFaults(page, expected);
      if (!faults.some((fault) => fault.includes("data-self-check")))
        missed.push(name);
    } finally {
      await page.evaluate(() =>
        document
          .querySelectorAll("[data-self-check]")
          .forEach((added) => added.remove()),
      );
    }
  }
  return missed;
}

/**
 * Opens a role's row (its button) by mouse, unless it is open. DG-619: a draft's page lists every
 * colour under its group's heading on the Colours tab (DG-608), so the row is found there.
 */
async function openRole(page, roleId) {
  await chooseTab(page, "Colours");
  const row = editor(page).locator(`li[data-role="${roleId}"] > button`);
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
}

/** Replaces the Source text by pasting it (Monaco keeps a paste as written). */
async function pasteSource(page, text) {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  const area = page.locator(".monaco-editor textarea").first();
  await area.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ControlOrMeta+V");
}

/** Types into a field and records, per keystroke, the time to the frame after it. */
async function typeTimed(page, locator, text) {
  await page.evaluate(() => {
    window.__latency = window.__latency ?? [];
    if (window.__latencyHooked) return;
    window.__latencyHooked = true;
    document.addEventListener(
      "keydown",
      (event) => {
        if (!(event.target instanceof HTMLInputElement)) return;
        const start = performance.now();
        requestAnimationFrame(() =>
          window.__latency.push(performance.now() - start),
        );
      },
      true,
    );
  });
  await locator.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text, { delay: 40 });
}

const p95 = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)
  ];
};

/** Asserts one edit's span and the comments, from the text before to the saved text after. */
function spanCheck(name, before, after, allowed) {
  if (after === null) {
    check(`${name}: autosave stored the edit`, false, "not saved in 30 s");
    return;
  }
  const { removed, added } = changedLines(before, after);
  const stray = [...removed, ...added].filter(
    (line) => !allowed.some((pattern) => pattern.test(line)),
  );
  check(
    `${name}: only the intended lines changed`,
    stray.length === 0 && removed.length + added.length > 0,
    `-${JSON.stringify(removed)} +${JSON.stringify(added)}`,
  );
  const lost = missingComments(after);
  check(`${name}: every comment survived`, lost.length === 0, lost.join(" | "));
  check(
    `${name}: the saved text parses`,
    (() => {
      try {
        return typeof parse(after)?.theme === "string";
      } catch {
        return false;
      }
    })(),
  );
}

/** DG-327 (critic round 5): the logo-on-dark correction reads as the page's warnings do, at AA. */
async function logoCaptionCheck(page, tone) {
  const name = `${tone}: Logo on dark's correction carries the warning sign and colour, at AA (4.5:1)`;
  if (!PACK_LOGOS) {
    skip(name, NO_LOGO);
    return;
  }
  const caption = editor(page).locator(
    '[data-type-slot="inverse"] [data-logo-caption]',
  );
  if ((await caption.count()) === 0) {
    check(name, false, "no correction is shown");
    return;
  }
  const ratio = await contrastOf(caption);
  const look = await caption.evaluate((el) => ({
    icon: Boolean(
      el.querySelector("svg.lucide-triangle-alert, svg[class*='triangle']"),
    ),
    warning: el.classList.contains("text-warning-text"),
  }));
  check(
    name,
    look.icon && look.warning && ratio >= 4.5,
    `${ratio}:1 ${JSON.stringify(look)}`,
  );
}

// ---- DG-327 round 3: New theme ----
const newThemeDialog = (page) => page.locator('[data-dialog="new-theme"]');
/**
 * DG-327 (critic round 3): the contrast of an element's text on what is drawn behind it, as the
 * browser paints it: every background from the first opaque ancestor inward is laid on a canvas
 * pixel, then the text colour, and the two pixels are compared (WCAG 2 relative luminance).
 */
async function contrastOf(locator) {
  return locator.evaluate((el) => {
    const ctx = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });
    const layers = [];
    for (let at = el; at; at = at.parentElement) {
      const bg = getComputedStyle(at).backgroundColor;
      layers.unshift(bg);
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1, 1);
      if (ctx.getImageData(0, 0, 1, 1).data[3] === 255) break;
    }
    const paint = (colours) => {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 1, 1);
      for (const colour of colours) {
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, 1, 1);
      }
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (rgb) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const back = paint(layers);
    const ink = paint([...layers, getComputedStyle(el).color]);
    const [hi, lo] = [lum(back), lum(ink)].sort((a, b) => b - a);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  });
}

/**
 * In the page: an element's border colour against what is painted behind it (its parents'
 * backgrounds, composited), as a WCAG ratio, for each element given (run by evaluateAll).
 */
const frameContrasts = (els) =>
  els.map((el) => {
    const ctx = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });
    const layers = [];
    for (let at = el.parentElement; at; at = at.parentElement) {
      const bg = getComputedStyle(at).backgroundColor;
      layers.unshift(bg);
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1, 1);
      if (ctx.getImageData(0, 0, 1, 1).data[3] === 255) break;
    }
    const paint = (colours) => {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 1, 1);
      for (const colour of colours) {
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, 1, 1);
      }
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (rgb) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const back = paint(layers);
    const frame = paint([...layers, getComputedStyle(el).borderTopColor]);
    const [hi, lo] = [lum(back), lum(frame)].sort((a, b) => b - a);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  });

const newThemeName = (page) =>
  newThemeDialog(page).locator('[data-slot="new-theme-name"]');
const newThemeStart = (page) =>
  newThemeDialog(page).locator('[data-slot="new-theme-start"]');
const newThemeError = (page) =>
  newThemeDialog(page).locator('[data-slot="new-theme-refused"]');

/**
 * DG-603: the colours page of the design system that holds the corporate theme (its list of
 * themes, with New theme and New draft), or `unfiled` when no system holds it.
 */
async function themesAddress(page, origin) {
  await page.goto(`${origin}/#m/design`, { waitUntil: "domcontentloaded" });
  const systems = await api(page, "GET", "/api/v1/design-systems");
  const items = Array.isArray(systems.body)
    ? systems.body
    : (systems.body?.items ?? systems.body?.systems ?? []);
  for (const system of items) {
    const id = system.documentId ?? system.id;
    const detail = await api(page, "GET", `/api/v1/design-systems/${id}`);
    if (
      (detail.body?.members ?? []).some(
        (member) => member.kind === "theme" && /corporate/i.test(member.name),
      )
    )
      return `#m/design/${id}/colours`;
  }
  return "#m/design/unfiled/colours";
}

async function openThemes(page, origin) {
  await openDesignList(page, origin, await themesAddress(page, origin));
}

/**
 * DG-619: New theme (a theme on its own, not a whole design system) starts on the Themes list of
 * the designs in no system. A system's Colours page offers New design system instead (DG-608 C2,
 * DG-611), which opens another dialog.
 */
async function openThemeList(page, origin) {
  await openDesignList(page, origin, "#m/design/unfiled/colours");
}

async function openDesignList(page, origin, address) {
  await page.goto(`${origin}/${address}`, {
    waitUntil: "domcontentloaded",
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("[data-design-ready]").waitFor({ timeout: 30000 });
  // DG-619: a surface is drawn, so what a check then counts as absent is absent from a page.
  await page
    .locator("[data-design-hosted] [data-surface]")
    .first()
    .waitFor({ timeout: 30000 });
  await page
    .locator(
      '[data-design-hosted] [data-surface="system"]:not([data-system-ready])',
    )
    .waitFor({ state: "detached", timeout: 30000 });
}

/**
 * DG-604: a system's Colours page holds its New design system in the More menu
 * (`[data-colours-more]`); the unfiled list keeps New theme as a button. Opens the menu from the
 * keyboard where there is one; answers whether it did.
 */
async function openColoursMore(page) {
  // The hosted area draws its bar's actions into the shell's toolbar, never a `[data-design-bar]`.
  const more = page.locator("[data-colours-more]");
  if ((await more.count()) === 0) return false;
  await more.first().focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menu").waitFor({ timeout: 10000 });
  return true;
}

/** Opens New theme from the keyboard on the list `openThemeList` shows: focus on the button, Enter. */
async function openNewTheme(page) {
  await page.locator("[data-create-theme]").first().focus();
  await page.keyboard.press("Enter");
  await expect(newThemeDialog(page)).toBeVisible();
  await settled(page);
}

async function typeName(page, name) {
  await newThemeName(page).fill("");
  await newThemeName(page).pressSequentially(name, { delay: 10 });
}

/**
 * The rows of the theme editor, as their status reads: every colour row and every font and logo
 * row. DG-619: a draft's page lists every colour group on the Colours tab and the fonts and logos
 * on the Type tab (DG-608); both panels stay drawn, so one read takes the rows the five role-group
 * tabs gave one at a time. Artwork rows carry no row status.
 */
async function rowStatuses(page) {
  await chooseTab(page, "Colours");
  const all = [];
  for (const panel of ["colours", "type"])
    all.push(
      ...(await editor(page)
        .locator(`[data-system-panel="${panel}"] [data-row-status]`)
        .evaluateAll((els) => els.map((el) => el.textContent ?? ""))),
    );
  return all;
}

/**
 * DG-619: the empty states a person sees on the draft's page: `theme` for the theme's own note,
 * else the words of another. The Artwork tab has one of its own, drawn but hidden with its tab.
 */
async function visibleEmptyStates(page) {
  const all = editor(page).locator("[data-design-empty]");
  await all.first().waitFor({ state: "attached", timeout: 15000 });
  const seen = [];
  for (const one of await all.all())
    if (await one.isVisible())
      seen.push(
        (await one.getAttribute("data-theme-follows")) !== null
          ? "theme"
          : (await one.innerText()).slice(0, 80),
      );
  return seen;
}

async function themesFolderId(page) {
  const area = await api(page, "GET", "/api/v1/design-area?limit=50");
  return (
    (area.body?.children?.items ?? []).find((f) => f.slot === "design-themes")
      ?.id ?? null
  );
}

/** The published Corporate theme's current publication id. */
async function corporatePublication(page) {
  const folder = await themesFolderId(page);
  const library = await api(
    page,
    "GET",
    `/api/v1/library?folderId=${folder}&limit=100`,
  );
  const listed = (library.body?.items ?? []).find(
    (i) => i.kind === "theme" && /corporate/i.test(i.title),
  );
  if (!listed) return null;
  return (
    (await api(page, "GET", `/api/v1/documents/${listed.id}`)).body
      ?.publicationId ?? null
  );
}

async function newThemeChecks(page, origin) {
  // Owner (the administrator): the button, the dialog's states, the landing page.
  await page.setViewportSize({ width: 1280, height: 900 });
  await setTheme(page, LIGHT_THEME);
  await openThemes(page, origin);
  const inMenu = await openColoursMore(page);
  const offers = inMenu
    ? page.getByRole("menu")
    : page.locator('[data-slot="page-toolbar-actions"]');
  check(
    // DG-608: the Themes page offers New design system and no New draft. DG-619: in the hosted
    // app the Design bar draws into the shell toolbar, so the offers are read from its More menu
    // or the toolbar, never from `[data-design-bar]`, which the hosted app does not render.
    "New theme: the Themes page offers New design system, and no New draft (DG-608)",
    (await offers
      .locator("[data-create-theme]", { hasText: "New design system" })
      .count()) === 1 &&
      (await offers.locator("[data-create-theme]").count()) === 1 &&
      (await offers.locator("[data-create-draft]").count()) === 0,
  );
  if (inMenu) {
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached", timeout: 10000 });
  }
  await openThemeList(page, origin);
  await openNewTheme(page);
  check(
    // DG-548: the dialog asks first what to start, so its first field is that choice, on its answer.
    "New theme: the dialog opens by keyboard with its first field focused, A theme on its own",
    await newThemeDialog(page)
      .locator(
        '[data-start-choice="theme"] [role="radio"][aria-checked="true"]',
      )
      .evaluate((el) => el === document.activeElement),
  );
  check(
    "New theme: Start is disabled while the name is empty",
    await newThemeStart(page).isDisabled(),
  );
  await settled(page);
  await page.screenshot({ path: join(out, "new-theme-empty-light-1280.png") });
  await page.keyboard.press("Escape");
  await expect(newThemeDialog(page)).toHaveCount(0);
  const focusBack = await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document.activeElement?.hasAttribute("data-create-theme") ?? false,
        ),
      { timeout: 3000 },
    )
    .toBe(true)
    .then(
      () => "",
      () =>
        page.evaluate(() =>
          (document.activeElement?.outerHTML ?? "none").slice(0, 160),
        ),
    );
  check(
    "New theme: Escape closes it and focus returns to New theme",
    focusBack === "",
    focusBack,
  );
  await openNewTheme(page);
  await typeName(page, "2026");
  check(
    "New theme: a name with no letter gives no id and cannot start",
    (await newThemeDialog(page)
      .locator('[data-slot="new-theme-no-id"]')
      .innerText()) === "Start the name with a letter." &&
      (await newThemeStart(page).isDisabled()),
  );
  // Taken: Corporate is published, so its id is.
  await typeName(page, "Corporate");
  const boxBefore = await newThemeDialog(page).boundingBox();
  await page.keyboard.press("Enter");
  await expect(newThemeError(page)).toBeVisible({ timeout: 15000 });
  await settled(page);
  const boxAfter = await newThemeDialog(page).boundingBox();
  const describedBy =
    (await newThemeName(page).getAttribute("aria-describedby")) ?? "";
  const errorId = (await newThemeError(page).getAttribute("id")) ?? "";
  check(
    "New theme: the taken id is set in code type, and the field is described by the error",
    (await newThemeError(page).locator("code.font-mono").innerText()) ===
      "corporate" &&
      errorId !== "" &&
      describedBy.split(/\s+/).includes(errorId) &&
      (await newThemeName(page).getAttribute("aria-invalid")) === "true",
    `aria-describedby "${describedBy}", error id "${errorId}"`,
  );
  check(
    "New theme: the dialog does not grow or move when the error shows",
    boxBefore !== null &&
      boxAfter !== null &&
      Math.abs(boxAfter.height - boxBefore.height) < 1 &&
      Math.abs(boxAfter.y - boxBefore.y) < 1,
    `${JSON.stringify(boxBefore)} then ${JSON.stringify(boxAfter)}`,
  );
  check(
    "New theme: a taken name says so, and nothing opens",
    (await newThemeError(page).innerText()) ===
      "Another theme already uses the id corporate. Choose another name." &&
      /#m\/design\/[^/]+\/colours/.test(page.url()),
    await newThemeError(page).innerText(),
  );
  await settled(page);
  await page.screenshot({ path: join(out, "new-theme-taken-light-1280.png") });
  // No permission (the server's 404) and a lost connection, answered in place.
  await page.route("**/api/v1/design-drafts", (route) =>
    route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({
        error: "Not found.",
        code: "not-found",
        requestId: "req-proof",
      }),
    }),
  );
  await typeName(page, "Acme Refused");
  await page.keyboard.press("Enter");
  await expect(newThemeError(page)).toHaveText(
    "You can no longer start a theme here. Nothing was created.",
    { timeout: 15000 },
  );
  check("New theme: a refusal (no permission) says nothing was created", true);
  await page.unroute("**/api/v1/design-drafts");
  await page.route("**/api/v1/design-drafts", (route) => route.abort());
  await typeName(page, "Acme Offline");
  check(
    "New theme: typing clears the last error",
    (await newThemeError(page).count()) === 0,
  );
  await page.keyboard.press("Enter");
  await expect(newThemeError(page)).toBeVisible({ timeout: 15000 });
  const offline = await newThemeError(page).innerText();
  check(
    "New theme: a lost connection says so and keeps the dialog open",
    offline.length > 0 &&
      !/already uses|no longer start/.test(offline) &&
      (await newThemeStart(page).isEnabled()),
    offline,
  );
  await page.unroute("**/api/v1/design-drafts");
  await typeName(page, "Acme Brand");
  check(
    "New theme: the id is derived from the name and shown",
    (await newThemeDialog(page)
      .locator('[data-slot="new-theme-id-value"]')
      .innerText()) === "acme-brand",
  );
  await settled(page);
  await page.screenshot({ path: join(out, "new-theme-filled-light-1280.png") });
  await page.keyboard.press("Enter");
  await page.waitForURL(/#m\/doc\//, { timeout: 30000 });
  await expect(
    page.locator('[data-design-draft="theme"][data-design-ready]'),
  ).toBeVisible({ timeout: 30000 });
  const newId = decodeURIComponent(page.url().split("#m/doc/")[1] ?? "");
  const made = await api(page, "GET", `/api/v1/documents/${newId}`);
  const text = (await saved(page, newId)).yaml;
  check(
    "New theme: it lands on the new draft's page, an unlinked theme in Personal",
    made.status === 200 &&
      made.body?.kind === "theme" &&
      made.body?.lineage == null &&
      made.body?.title === "Acme Brand" &&
      text ===
        "theme: acme-brand\nversion: 1.0.0\nextends: base\nlabel: Acme Brand\n",
    `${made.status} ${made.body?.kind} ${JSON.stringify(text)}`,
  );
  await setEdit(page, false);
  const fresh = await rowStatuses(page);
  // What Base itself leaves unset (a logo, a font file) is Atlas's own default, as on any theme.
  const inheritedRow = /^(Inherited from (Base|Atlas)|Follows )/;
  check(
    `New theme: every row is inherited, from Base where Base sets it (${fresh.length} rows)`,
    fresh.length > 20 &&
      fresh.some((s) => s === "Inherited from Base") &&
      fresh.every((s) => inheritedRow.test(s)),
    JSON.stringify(
      fresh.reduce(
        (counts, s) => ({ ...counts, [s]: (counts[s] ?? 0) + 1 }),
        {},
      ),
    ),
  );
  const marker = page.locator('[data-slot="new-design-draft-badge"]');
  check(
    "New theme: its page says Draft and why it is not in Themes yet",
    (await marker.count()) === 1 &&
      // The first line is what shows; the rest is the screen reader's reason.
      (await marker.innerText()).split("\n")[0].trim() === "Draft" &&
      /until a design owner approves it/.test(
        (await marker.getAttribute("title")) ?? "",
      ),
    (await marker.count()) ? await marker.innerText() : "no marker",
  );
  await settled(page);
  await page.screenshot({ path: join(out, "new-theme-landed-light-1280.png") });
  await setEdit(page, true);
  await chooseEditor(page, "visual");
  await openRole(page, "brand.accent");
  // Base may hold Accent per scheme; the first field (both, or light) is the one set here.
  await editor(page)
    .locator('li[data-role="brand.accent"] [data-hex-input^="brand.accent:"]')
    .first()
    .click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("#7A3EF0", { delay: 20 });
  await page.keyboard.press("Tab");
  const set = await savedWhen(page, newId, (yaml) => /#7A3EF0/i.test(yaml));
  check(
    "New theme: a colour set in the draft is saved",
    set !== null,
    set ?? "",
  );
  check(
    "New theme: a role the new theme sets reads Overridden (no published version differs)",
    (await editor(page)
      .locator('li[data-role="brand.accent"] [data-row-status]')
      .innerText()) === "Overridden",
  );
  check(
    "New theme: the rows it does not set still read Inherited from Base",
    (await editor(page)
      .locator('li[data-role="brand.ink"] [data-row-status]')
      .innerText()) === "Inherited from Base",
  );
  await settled(page);
  await page.screenshot({
    path: join(out, "new-theme-overridden-light-1280.png"),
  });
  await setEdit(page, false);
  // A second start with the same name: the draft now holds it.
  const again = await api(page, "POST", "/api/v1/design-drafts", {
    newTheme: { name: "acme-brand", label: "Acme Brand" },
  });
  check(
    "New theme: a drafted name is taken too (409)",
    again.status === 409 && again.body?.code === "conflict",
    `${again.status}`,
  );

  // Suggest changes: the new theme goes to Design › Themes, its one section; approval publishes
  // a new theme at version 1 and leaves Corporate (and Base) as they were.
  const corporateBefore = await corporatePublication(page);
  // DG-619: read on a phone before the approval; an approved design's page says Draft no more.
  for (const theme of [DARK_THEME, LIGHT_THEME]) {
    const tone = theme === LIGHT_THEME ? "light" : "dark";
    await setTheme(page, theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await openDraftWithPersonal(page, origin, newId);
    await settled(page);
    check(
      `New theme phone ${tone}: the page still says Draft`,
      await marker.isVisible(),
    );
    await page.screenshot({
      path: join(out, `new-theme-landed-${tone}-390.png`),
    });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDraft(page, origin, newId);
  await page.locator('[data-slot="document-file-menu"]').click();
  const entries = await page
    .getByRole("menuitem")
    .evaluateAll((els) => els.map((el) => (el.textContent ?? "").trim()));
  check(
    "New theme: its menu offers Suggest changes once and no Publish to Public",
    // (The entries are printed: whether Access is offered decides the marker's words.)
    entries.filter((e) => e === "Suggest changes…").length === 1 &&
      !entries.some((e) => /Publish to Public/.test(e)),
    entries.join(" | "),
  );
  await page.getByRole("menuitem", { name: "Suggest changes…" }).click();
  const publish = page.locator(
    '[role="dialog"][data-slot="managed-publish-public"]',
  );
  await expect(publish).toBeVisible();
  await expect(
    publish.locator('[data-slot="managed-publish-public-path"]'),
  ).toContainText("Themes", { timeout: 30000 });
  await settled(page);
  const pathText = (
    await publish
      .locator('[data-slot="managed-publish-public-path"]')
      .innerText()
  ).replace(/\s+/g, " ");
  check(
    "New theme: Suggest changes goes straight to review, titled Suggest a new theme, into Design › Themes, and never says Public",
    (await publish.getAttribute("data-step")) === "review" &&
      (await publish.getByRole("heading", { level: 2 }).first().innerText()) ===
        "Suggest a new theme" &&
      /Design › Themes/.test(pathText) &&
      /Base stays as it is/.test(await publish.innerText()) &&
      !/Public/.test(await publish.innerText()),
    pathText,
  );
  await settled(page);
  // DG-327 (critic round 4): the New tag is primary text on its tint, so it reads at AA in light
  // too (text-primary on bg-primary/10 measured 4.05:1).
  const proposeTagLight = await contrastOf(
    publish.locator('li[data-tag="new"] > span').last(),
  );
  const proposeFooterLight = await contrastOf(
    publish.getByText(
      "A design owner of Themes approves it before anyone else sees it.",
    ),
  );
  check(
    "New theme light: the propose dialog's New tag and footer read at AA (4.5:1)",
    proposeTagLight >= 4.5 && proposeFooterLight >= 4.5,
    `New ${proposeTagLight}:1, footer ${proposeFooterLight}:1`,
  );
  await page.mouse.move(0, 0);
  await settled(page);
  await page.screenshot({
    path: join(out, "new-theme-propose-light-1280.png"),
  });
  // DG-327 (critic round 3): the same dialog in dark; its New tag and footer read at AA.
  await page.keyboard.press("Escape");
  await expect(publish).toHaveCount(0);
  await setTheme(page, DARK_THEME);
  await openDraft(page, origin, newId);
  await page.locator('[data-slot="document-file-menu"]').click();
  await page.getByRole("menuitem", { name: "Suggest changes…" }).click();
  await expect(publish).toBeVisible();
  await expect(
    publish.locator('[data-slot="managed-publish-public-path"]'),
  ).toContainText("Themes", { timeout: 30000 });
  await settled(page);
  const proposeTag = await contrastOf(
    publish.locator('li[data-tag="new"] > span').last(),
  );
  const proposeFooter = await contrastOf(
    publish.getByText(
      "A design owner of Themes approves it before anyone else sees it.",
    ),
  );
  check(
    "New theme dark: the propose dialog's New tag and footer read at AA (4.5:1)",
    proposeTag >= 4.5 && proposeFooter >= 4.5,
    `New ${proposeTag}:1, footer ${proposeFooter}:1`,
  );
  await page.mouse.move(0, 0);
  await settled(page);
  await page.screenshot({
    path: join(out, "new-theme-propose-dark-1280.png"),
  });
  await publish.getByRole("button", { name: "Send for review" }).click();
  await expect(publish).toHaveCount(0, { timeout: 30000 });
  // A review lists what a proposal goes into and the title of the draft it sends.
  const themesId = await themesFolderId(page);
  let proposal = null;
  let review = null;
  let listed = [];
  let where = "";
  await expect
    .poll(
      async () => {
        // The administrator's own list also holds the starter seed's proposals, which it
        // submitted and approved (more than one 50-item page), ordered by id, so a new proposal
        // lands on any page: read every page, as Reviews does (loadEveryPage), not only the first.
        const items = [];
        const pageOf = new Map();
        const sizes = [];
        let pages = 0;
        for (let cursor = null; ;) {
          const list = await api(
            page,
            "GET",
            `/api/v1/proposals?view=mine${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          );
          pages += 1;
          sizes.push((list.body?.items ?? []).length);
          for (const item of list.body?.items ?? []) pageOf.set(item, pages);
          items.push(...(list.body?.items ?? []));
          cursor = list.body?.nextCursor ?? null;
          if (!cursor || pages >= 20) break;
        }
        listed = items
          .filter((p) => p.status === "submitted")
          .map((p) => ({
            kind: p.kind,
            status: p.status,
            folder: p.targetFolderId,
            doc: p.targetDocumentId,
            title: p.submittedTitle,
          }));
        const sent = items.find(
          (p) =>
            p.kind === "theme" &&
            p.status === "submitted" &&
            p.targetFolderId === themesId,
        );
        if (!sent) return false;
        // Where it was, so a run shows whether a first-page read would have missed it.
        const index = items.indexOf(sent);
        where = `item ${index + 1} of ${items.length} on ${pages} page(s) of ${sizes.join("+")}, found on page ${pageOf.get(sent)}`;
        console.log(`New theme proposal: ${where}`);
        review = await api(page, "GET", `/api/v1/proposals/${sent.id}`);
        proposal = review.body;
        return true;
      },
      { timeout: 30000, intervals: [500] },
    )
    .toBe(true)
    .catch(() => {});
  check(
    "New theme: the proposal sends the draft into the Themes section, not onto a document",
    proposal?.submittedTitle === "Acme Brand" &&
      proposal?.targetDocumentId == null &&
      proposal?.targetFolderId === themesId &&
      proposal?.targetFolderPath?.join(" › ") === "Design › Themes",
    proposal
      ? `${where}; ${JSON.stringify(proposal).slice(0, 600)}`
      : `themes ${themesId}; mine (submitted) ${JSON.stringify(listed).slice(0, 800)}`,
  );
  // DG-327: in Reviews the proposal's document row names where it goes, Design › Themes, never
  // Public; light, dark and a phone.
  if (proposal) {
    for (const [theme, width, name] of [
      [DARK_THEME, 1280, "review-row-dark-1280"],
      [LIGHT_THEME, 1280, "review-row-light-1280"],
      [LIGHT_THEME, 390, "review-row-light-390"],
    ]) {
      await setTheme(page, theme);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(`${origin}/#m/review/${proposal.id}`, {
        waitUntil: "domcontentloaded",
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      const rowTag = page.locator('[data-slot="proposal-item-tag"]').first();
      await expect(rowTag).toBeVisible({ timeout: 30000 });
      const said = (await rowTag.innerText()).trim();
      check(
        `New theme ${name}: the Reviews row says New in Design › Themes, not Public`,
        said === "New in Design › Themes",
        said,
      );
      // DG-327 (critic round 4): Reviews writes the destination one way, its list row, its
      // heading and its group alike: "Design › Themes", never "Design / Themes".
      const reviewsText = await page
        .getByRole("dialog", { name: "Reviews" })
        .innerText();
      check(
        `New theme ${name}: Reviews names the destination Design › Themes everywhere, never with a slash`,
        reviewsText.includes("New document in Design › Themes") &&
          !reviewsText.includes("Design / Themes"),
        reviewsText.slice(0, 400),
      );
      // The shot waits for the comparison to open (critic round 6 notes).
      await expect(page.getByText("Opening the comparison…"))
        .toHaveCount(0, { timeout: 30000 })
        .catch(() => {});
      await page.mouse.move(0, 0);
      await settled(page);
      await page.screenshot({ path: join(out, `${name}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  if (proposal) {
    const approved = await api(
      page,
      "POST",
      `/api/v1/proposals/${proposal.id}/approve`,
      {
        expectedPublicationId: proposal.expectedPublicationId ?? null,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved by the DG-327 proof.",
      },
      { "If-Match": review.etag, "Idempotency-Key": randomUUID() },
    );
    const published = approved.body?.documentId
      ? await api(page, "GET", `/api/v1/documents/${approved.body.documentId}`)
      : null;
    check(
      "New theme: approval publishes a new theme document at version 1 in Themes",
      approved.status === 201 &&
        approved.body?.number === 1 &&
        approved.body?.documentId !== newId &&
        published?.body?.kind === "theme" &&
        published?.body?.title === "Acme Brand" &&
        published?.body?.folderId === (await themesFolderId(page)),
      `${approved.status} ${approved.body?.code ?? ""} ${approved.body?.number} ${published?.body?.folderId}`,
    );
    check(
      "New theme: Corporate keeps its published version",
      (await corporatePublication(page)) === corporateBefore &&
        corporateBefore !== null,
      `${corporateBefore}`,
    );
  }

  // Dark: the dialog empty, filled and refused, and the landing page.
  await setTheme(page, DARK_THEME);
  await openThemeList(page, origin);
  await openNewTheme(page);
  await settled(page);
  await page.screenshot({ path: join(out, "new-theme-empty-dark-1280.png") });
  await typeName(page, "Acme Brand");
  await settled(page);
  await page.screenshot({ path: join(out, "new-theme-filled-dark-1280.png") });
  await page.keyboard.press("Enter");
  await expect(newThemeError(page)).toBeVisible({ timeout: 15000 });
  check(
    "New theme dark: the drafted name is refused in the dialog",
    /already uses the id acme-brand/.test(
      await newThemeError(page).innerText(),
    ),
  );
  const takenDark = await contrastOf(newThemeError(page));
  check(
    "New theme dark: the refusal's text reads at AA (4.5:1) on the dialog",
    takenDark >= 4.5,
    `${takenDark}:1`,
  );
  await settled(page);
  await page.screenshot({ path: join(out, "new-theme-taken-dark-1280.png") });
  await page.keyboard.press("Escape");
  await openDraft(page, origin, newId);
  await settled(page);
  await page.screenshot({ path: join(out, "new-theme-landed-dark-1280.png") });

  // Phone: as with New draft, a phone starts nothing; the draft's page reads.
  for (const theme of [LIGHT_THEME, DARK_THEME]) {
    const tone = theme === LIGHT_THEME ? "light" : "dark";
    await setTheme(page, theme);
    await page.setViewportSize({ width: 390, height: 844 });
    // Neither the system's Colours page nor the Themes list, where a wide screen starts one.
    const offered = [];
    for (const open of [openThemes, openThemeList]) {
      await open(page, origin);
      offered.push(
        await page.locator("[data-create-theme], [data-colours-more]").count(),
      );
    }
    check(
      `New theme phone ${tone}: no New theme on a phone`,
      offered.every((count) => count === 0),
      `${offered.join(" and ")} on the two pages`,
    );
    await settled(page);
    await page.screenshot({
      path: join(out, `new-theme-themes-${tone}-390.png`),
    });
    await openDraftWithPersonal(page, origin, newId);
    await settled(page);
    check(
      `New theme phone ${tone}: once approved, the page says Draft no more`,
      (await marker.count()) === 0,
    );
    await page.screenshot({
      path: join(out, `new-theme-published-${tone}-390.png`),
    });
  }
}

/** A reader (Bea, an employee who owns no Design section): no button; the server says 404. */
async function themeReaderChecks(browser, origin) {
  const other = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const bea = await other.newPage();
  await bea.goto(`${origin}/#home`);
  await bea.getByRole("button", { name: /sign in/i }).click();
  await bea.getByRole("button", { name: /Bea Author/ }).click();
  await expect(bea.getByText("Welcome, Bea Author")).toBeVisible({
    timeout: 120000,
  });
  const readerOffers = [];
  for (const open of [openThemes, openThemeList]) {
    await open(bea, origin);
    readerOffers.push(
      await bea.locator("[data-create-theme], [data-colours-more]").count(),
    );
  }
  check(
    "New theme: a reader of Themes sees no New theme",
    readerOffers.every((count) => count === 0),
    `${readerOffers.join(" and ")} on the two pages`,
  );
  const refused = await api(bea, "POST", "/api/v1/design-drafts", {
    newTheme: { name: "bea-brand", label: "Bea brand" },
  });
  check(
    "New theme: the server refuses a reader (404)",
    refused.status === 404,
    `${refused.status}`,
  );
  // DG-327 (critic round 2): the published theme, read in the Design area, fits the window.
  const library = await api(
    bea,
    "GET",
    `/api/v1/library?folderId=${await themesFolderId(bea)}&limit=100`,
  );
  const corporate = (library.body?.items ?? []).find(
    (i) => i.kind === "theme" && /corporate/i.test(i.title),
  );
  for (const theme of [LIGHT_THEME, DARK_THEME]) {
    const tone = theme === LIGHT_THEME ? "light" : "dark";
    await setTheme(bea, theme);
    await bea.goto(`${origin}/#m/design/themes/${corporate?.id}`, {
      waitUntil: "domcontentloaded",
    });
    await bea.reload({ waitUntil: "domcontentloaded" });
    const surface = bea.locator('[data-surface="theme-editor"]');
    await expect(surface).toBeVisible({ timeout: 30000 });
    await bea.mouse.move(0, 0);
    await settled(bea);
    const fit = await bea.evaluate(() => {
      const root = document.documentElement;
      const right =
        document
          .querySelector('[data-surface="theme-editor"]')
          ?.getBoundingClientRect().right ?? Infinity;
      return {
        // The Design area's main clips what spills, so the surface's own edge is the proof.
        fits:
          root.scrollWidth <= root.clientWidth &&
          right <= window.innerWidth + 1,
        detail: `scrollWidth ${root.scrollWidth}, clientWidth ${root.clientWidth}, surface right ${Math.round(right)}`,
      };
    });
    check(
      `Theme reader ${tone}: the published theme in the Design area fits its window`,
      Boolean(corporate) && fit.fits,
      fit.detail,
    );
    await settled(bea);
    await bea.screenshot({
      path: join(out, `theme-reader-${tone}-1280.png`),
    });
  }
  await other.close();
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
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // DG-619: a file the browser could not load leaves a blank page and no page error; the log names
  // it. A request the page itself gave up (a reload, a closed view) is no fault.
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "unknown";
    if (reason !== "net::ERR_ABORTED")
      console.log(`REQUEST FAILED ${reason} ${request.url()}`);
  });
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

  const draft = await themeDraft(page, withComments);
  const id = draft.id;
  const seeded = (await saved(page, id)).yaml;
  check(
    "the draft's text carries the proof's comments",
    missingComments(seeded).length === 0,
    missingComments(seeded).join(" | "),
  );

  const toLight = async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setTheme(page, LIGHT_THEME);
  };

  // ---- View: the owner's caption, light and dark ----
  await part(
    "View",
    async () => {
      for (const theme of [LIGHT_THEME, DARK_THEME]) {
        const tone = theme === LIGHT_THEME ? "light" : "dark";
        await setTheme(page, theme);
        await openDraft(page, origin, id);
        await setEdit(page, false);
        await openRole(page, "brand.accent");
        check(
          `View ${tone}: an open role says to choose Edit`,
          (await editor(page)
            .locator('li[data-role="brand.accent"] [data-view-note]')
            .innerText()) === "Choose Edit to change colours.",
        );
        check(
          `View ${tone}: no colour field`,
          (await editor(page).locator("[data-hex-input]").count()) === 0,
        );
        // DG-327 (critic round 5): one colour in both schemes is one "Light and dark" line, as Edit
        // draws it, not the same colour twice.
        const viewFields = await editor(page)
          .locator('li[data-role="brand.accent"] [data-scheme-field]')
          .evaluateAll((els) =>
            els.map((el) => el.getAttribute("data-scheme-field")),
          );
        check(
          `View ${tone}: Accent, the same in both schemes, is one Light and dark line`,
          viewFields.join(" ") === "both",
          viewFields.join(" | "),
        );
        // DG-327 (critic round 6): a swatch's frame reads at 3:1 on its row (WCAG 1.4.11), so a
        // swatch the colour of its row still shows that a colour is there.
        const frames = await editor(page)
          .locator('li[data-role="brand.surface"] > button [aria-label]')
          .evaluateAll(frameContrasts)
          .catch(() => []);
        check(
          `View ${tone}: the Surface swatches' frames read at 3:1 on their row`,
          frames.length === 2 && frames.every((ratio) => ratio >= 3),
          frames.join(", "),
        );
        await settled(page);
        await page.screenshot({ path: join(out, `view-${tone}-1280.png`) });
      }
    },
    toLight,
  );

  // Steps 1 to 9 and the latency each edit the text the step before left, so they are one part.
  await part(
    "Edit",
    async () => {
      await openDraft(page, origin, id);
      await setEdit(page, true);
      await chooseEditor(page, "visual");

      // ---- 1. Mouse: Accent for light and dark together ----
      let before = (await saved(page, id)).yaml;
      await openRole(page, "brand.accent");
      const together = editor(page).getByRole("switch", {
        name: "One colour for light and dark",
      });
      check(
        "Accent starts with one colour for light and dark",
        (await together.getAttribute("aria-checked")) === "true",
      );
      const accentBoth = editor(page).locator(
        '[data-hex-input="brand.accent:both"]',
      );
      await accentBoth.click();
      await typeTimed(page, accentBoth, "#7A3EF0");
      await page.keyboard.press("Tab");
      let after = await savedWhen(page, id, (yaml) =>
        /^ {2}accent: "#7A3EF0"$/m.test(yaml),
      );
      spanCheck("Accent, both schemes (mouse)", before, after, [
        /^ {2}accent: /,
      ]);
      check(
        "Accent's row says Changed in this draft",
        (await editor(page)
          .locator('li[data-role="brand.accent"] [data-row-status]')
          .innerText()) === "Changed in this draft",
      );
      const swatches = await editor(page)
        .locator('li[data-role="brand.accent"] > button [aria-label]')
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
      check(
        "Accent's swatches show both schemes' colour",
        swatches.filter((label) => /#7A3EF0/i.test(label ?? "")).length === 2,
        swatches.join(" | "),
      );
      // DG-327 (critic round 2): one colour for both schemes is read on two surfaces; its two
      // chips name their scheme in sight, not only to a screen reader.
      const schemeWords = await editor(page)
        .locator('li[data-role="brand.accent"] [data-contrast-scheme]')
        .evaluateAll((els) =>
          els
            .filter((el) => el.getBoundingClientRect().width > 0)
            .map((el) => (el.textContent ?? "").replace(":", "").trim()),
        );
      // DG-327 (critic round 6): one colour read on one Surface (the same in both schemes) is one
      // ratio, said once with no scheme; two surfaces keep two chips that name their scheme. The
      // last chip and "on Surface" share one line.
      const surfaceValues = await editor(page)
        .locator('li[data-role="brand.surface"] > button [aria-label]')
        .evaluateAll((els) =>
          els.map((el) =>
            (el.getAttribute("aria-label") ?? "")
              .split(": ")
              .pop()
              .toUpperCase(),
          ),
        );
      const oneSurface =
        surfaceValues.length === 2 && surfaceValues[0] === surfaceValues[1];
      const accentChips = await editor(page)
        .locator(
          'li[data-role="brand.accent"] [data-field-contrast] [data-contrast]',
        )
        .count();
      const tailLine = await editor(page)
        .locator('li[data-role="brand.accent"] [data-contrast-tail]')
        .evaluate((el) => {
          const chip = el
            .querySelector("[data-contrast]")
            ?.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return chip ? Math.round(box.height - chip.height) : null;
        })
        .catch(() => null);
      check(
        oneSurface
          ? "one colour on one Surface shows one contrast chip with no scheme, with 'on Surface' on its line"
          : "one colour on two surfaces shows Light and Dark on its two contrast chips, with 'on Surface' on the last one's line",
        (oneSurface
          ? accentChips === 1 && schemeWords.length === 0
          : schemeWords.join(" ") === "Light Dark") &&
          tailLine !== null &&
          tailLine <= 2,
        `surfaces ${surfaceValues.join(" / ")}; chips ${accentChips}; words ${schemeWords.join(" | ")}; tail ${tailLine}`,
      );
      await settled(page);
      await page.screenshot({ path: join(out, "edit-accent-light-1280.png") });

      // More keystrokes for the latency sample: a few more colours on Highlight.
      await openRole(page, "brand.highlight");
      const highlight = editor(page).locator(
        '[data-hex-input="brand.highlight:both"]',
      );
      for (const colour of ["#10CFCA", "#10CFCB", "#10CFC9"])
        await typeTimed(page, highlight, colour);
      await page.keyboard.press("Tab");
      await savedWhen(page, id, (yaml) =>
        /^ {2}highlight: "#10CFC9"$/m.test(yaml),
      );

      // ---- 2. Keyboard: Slide › Title, the dark scheme only ----
      before = (await saved(page, id)).yaml;
      // DG-619: the light colour the split keeps is the one the draft's text holds, in any pack.
      const titleBefore = parse(before)?.slide?.["ink-strong"];
      const titleLightBefore =
        titleBefore && typeof titleBefore === "object"
          ? titleBefore.light
          : titleBefore;
      // DG-619: the arrow keys move between the draft's tabs (DG-608); Slide › Title is on Colours.
      const coloursTab = editor(page).getByRole("tab", {
        name: "Colours",
        exact: true,
      });
      await coloursTab.focus();
      await page.keyboard.press("ArrowRight");
      await expect(
        editor(page).getByRole("tab", { name: "Type", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowLeft");
      await expect(coloursTab).toHaveAttribute("aria-selected", "true");
      const titleRow = editor(page).locator(
        'li[data-role="slide.title"] > button',
      );
      await titleRow.focus();
      await page.keyboard.press("Enter");
      await expect(titleRow).toHaveAttribute("aria-expanded", "true");
      const titleTogether = editor(page)
        .locator('li[data-role="slide.title"]')
        .getByRole("switch");
      await titleTogether.focus();
      await page.keyboard.press("Space");
      await expect(titleTogether).toHaveAttribute("aria-checked", "false");
      const titleDark = editor(page).locator(
        '[data-hex-input="slide.title:dark"]',
      );
      await typeTimed(page, titleDark, "#F4F1E8");
      await page.keyboard.press("Tab");
      after = await savedWhen(page, id, (yaml) => {
        const value = parse(yaml)?.slide?.["ink-strong"];
        return (
          (titleLightBefore === undefined
            ? typeof value?.light === "string"
            : value?.light === titleLightBefore) && value?.dark === "#F4F1E8"
        );
      });
      spanCheck("Slide title, dark only (keyboard)", before, after, [
        /^ {2}ink-strong:/,
        /^ {4}(light|dark): /,
      ]);
      await settled(page);
      await page.screenshot({ path: join(out, "edit-scheme-light-1280.png") });

      // ---- 3. Escape takes back a field's typing ----
      before = after ?? before;
      const titleLight = editor(page).locator(
        '[data-hex-input="slide.title:light"]',
      );
      const titleLightShown = await titleLight.inputValue();
      await titleLight.focus();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("#000000", { delay: 30 });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(2500);
      after = await savedWhen(page, id, (yaml) => yaml === before);
      check(
        "Escape in a field takes its typing back (the saved text is as before)",
        after !== null,
      );
      check(
        "Escape: the field shows the colour again",
        (await titleLight.inputValue()) === titleLightShown,
        await titleLight.inputValue(),
      );

      // ---- 4. Keyboard: the headings' font (fonts and logos are the Type tab, DG-608) ----
      before = (await saved(page, id)).yaml;
      await editor(page)
        .getByRole("tab", { name: "Layouts", exact: true })
        .focus();
      await page.keyboard.press("Home");
      await expect(coloursTab).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowRight");
      await expect(
        editor(page).getByRole("tab", { name: "Type", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      const partTabs = await editor(page).getByRole("tab").allInnerTexts();
      check(
        "four part tabs (Colours, Type, Artwork, Layouts); fonts and logos are the Type tab, once",
        JSON.stringify(partTabs.map((t) => t.trim())) ===
          JSON.stringify(["Colours", "Type", "Artwork", "Layouts"]) &&
          (await editor(page).locator("[data-type-list]").count()) === 1 &&
          (await editor(page)
            .locator('[data-system-panel="type"] [data-type-list]')
            .count()) === 1,
        JSON.stringify(partTabs),
      );
      const display = editor(page).locator('[data-font-select="display"]');
      // DG-619: a family other than the one shown; choosing the current one changes nothing, and
      // Source Sans 3 is the neutral pack's own default.
      const family =
        (await display.innerText()).trim() === "Source Sans 3"
          ? "Inter"
          : "Source Sans 3";
      await display.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("listbox")).toBeVisible();
      await page.getByRole("option", { name: family, exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("listbox")).toHaveCount(0);
      after = await savedWhen(page, id, (yaml) =>
        new RegExp(`^ {2}display: ${family}$`, "m").test(yaml),
      );
      // A theme that names no fonts yet (the neutral pack's) gains its `fonts:` line with the edit.
      spanCheck("Headings font (keyboard)", before, after, [
        /^fonts:$/,
        /^ {2}display: /,
      ]);
      check(
        "the preview's headings take the font",
        await editor(page)
          .locator("[data-theme-preview]")
          .evaluate(
            (el, name) =>
              el.style
                .getPropertyValue("--atlas-theme-font-display")
                .includes(name),
            family,
          ),
      );

      // ---- 5. Mouse: the logo ----
      before = (await saved(page, id)).yaml;
      const logo = editor(page).locator('[data-logo-select="primary"]');
      if (PACK_LOGOS)
        check(
          "the logo slot offers the catalog's logos",
          (await logo.count()) === 1,
        );
      else
        for (const name of [
          "the logo slot offers the catalog's logos",
          "Logo (mouse): only the intended lines changed",
          "Logo (mouse): every comment survived",
          "Logo (mouse): the saved text parses",
          "Logo on dark, set by no theme, says it follows Logo",
          "Logo on dark says the light-surface logo is drawn on dark",
        ])
          skip(name, NO_LOGO);
      if (PACK_LOGOS && (await logo.count()) === 1) {
        // DG-619: the catalog's first logo the slot does not hold, whatever the pack names it.
        await logo.click();
        await page.getByRole("option", { selected: false }).first().click();
        after = await savedWhen(page, id, (yaml) =>
          /^logos:\n {2}primary: [a-z][a-z0-9-]*$/m.test(yaml),
        );
        spanCheck("Logo (mouse)", before, after, [
          /^logos:$/,
          /^ {2}primary: /,
        ]);
        await expect(
          editor(page).locator('[data-logo-sample="primary"] img'),
        ).toBeVisible();
        // No theme names a logo on dark, so it is drawn with the Logo row's (light) artwork, as
        // exports draw it: the row says it follows Logo and why the sample reads poorly.
        const inverse = editor(page).locator('[data-type-slot="inverse"]');
        const inverseStatus = await inverse
          .locator("[data-row-status]")
          .innerText();
        check(
          "Logo on dark, set by no theme, says it follows Logo",
          inverseStatus === "Follows Logo",
          inverseStatus,
        );
        check(
          "Logo on dark says the light-surface logo is drawn on dark",
          /made for light surfaces/.test(
            // Read without waiting: a missing caption is a failed check, not a stopped run.
            (
              await inverse.locator("[data-logo-caption]").allTextContents()
            ).join(" "),
          ),
        );
      }
      await chooseTab(page, "Type");
      await editor(page)
        .locator('[data-system-panel="type"]')
        .scrollIntoViewIfNeeded();
      await logoCaptionCheck(page, "light");
      await settled(page);
      await page.screenshot({ path: join(out, "edit-type-light-1280.png") });

      // ---- 6. Use inherited, then Undo and Redo from the keyboard ----
      await openRole(page, "brand.accent");
      before = (await saved(page, id)).yaml;
      await editor(page)
        .locator('li[data-role="brand.accent"]')
        .getByRole("button", { name: "Use inherited" })
        .click();
      after = await savedWhen(
        page,
        id,
        (yaml) => parse(yaml)?.brand?.accent === undefined,
      );
      spanCheck("Accent reset to the parent", before, after, [/^ {2}accent: /]);
      const reset = after;
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.keyboard.press("ControlOrMeta+Z");
      after = await savedWhen(page, id, (yaml) => yaml === before);
      check(
        "Ctrl/Cmd+Z brings the accent back (the text as before)",
        after !== null,
      );
      await page.keyboard.press("Shift+ControlOrMeta+Z");
      after = await savedWhen(page, id, (yaml) => yaml === reset);
      check("Shift+Ctrl/Cmd+Z resets it again", after !== null);
      // A row says what the text says: a role it no longer sets is inherited, even where the
      // published theme sets it (the badge counts the change; the row names where the colour is from).
      const resetStatus = await editor(page)
        .locator('li[data-role="brand.accent"] [data-row-status]')
        .innerText();
      check(
        "after the reset Accent reads Inherited from its parent",
        /^Inherited from \S/.test(resetStatus),
        resetStatus,
      );

      // ---- 7. A Source edit, then the Form: the Source edit is kept ----
      await chooseEditor(page, "source");
      before = (await saved(page, id)).yaml;
      // DG-619: the brand group's Contrast line, whatever colour the active pack gives it.
      const sourceEdit = before.replace(
        /^(brand:\n(?: {2}.*\n)*?) {2}contrast: .*$/m,
        '$1  contrast: "#A0522D"',
      );
      assert.notEqual(sourceEdit, before, "the Source fixture change applies");
      await pasteSource(page, sourceEdit);
      after = await savedWhen(page, id, (yaml) => yaml === sourceEdit);
      check("the Source edit is saved", after !== null);
      await chooseEditor(page, "visual");
      await openRole(page, "brand.link");
      await typeTimed(
        page,
        editor(page).locator('[data-hex-input="brand.link:both"]'),
        "#123456",
      );
      await page.keyboard.press("Tab");
      after = await savedWhen(page, id, (yaml) =>
        /^ {2}link: "#123456"$/m.test(yaml),
      );
      check(
        "a Form edit after a Source edit keeps the Source edit",
        after !== null && /^ {2}contrast: "#A0522D"$/m.test(after),
      );
      spanCheck("Link after a Source edit", sourceEdit, after, [/^ {2}link: /]);

      // ---- 8. Refused: the Form cannot write it as a splice ("source-only") ----
      // An alias shares one colour between two keys: changing one through the Form would rewrite the
      // other's text, so the Form says so and leaves the text alone. ("changed" and an in-Form
      // "invalid" need the text to move under a drawn Form, which the Form area never does; the splice
      // tests cover them.)
      await chooseEditor(page, "source");
      before = (await saved(page, id)).yaml;
      let aliased = before.replace(
        /^ {2}contrast: "#A0522D"$/m,
        '  contrast: &tone "#A0522D"',
      );
      aliased = /^ {2}link-visited: .*$/m.test(aliased)
        ? aliased.replace(/^ {2}link-visited: .*$/m, "  link-visited: *tone")
        : aliased.replace(
            /^ {2}contrast: &tone "#A0522D"$/m,
            '  contrast: &tone "#A0522D"\n  link-visited: *tone',
          );
      assert.ok(aliased.includes("*tone"), "the alias fixture applies");
      await pasteSource(page, aliased);
      after = await savedWhen(page, id, (yaml) => yaml === aliased);
      check("the aliased Source text is saved", after !== null);
      await chooseEditor(page, "visual");
      await openRole(page, "brand.link-visited");
      // One input event (a paste): the whole colour is refused at once, so the field's value after
      // it is the stored one, not a prefix the next keystroke would extend.
      const visited = editor(page).locator(
        '[data-hex-input="brand.link-visited:both"]',
      );
      const sourceOnly = editor(page).locator('[data-refusal="source-only"]');
      // DG-327 (critic round 2): the note sits in the row just edited, and nothing above it moves.
      // DG-619: the draft's part tabs (DG-608) are the sticky row at the top of the list.
      const roleTabs = editor(page).getByRole("tablist", {
        name: "Design system parts",
      });
      const tabsTop = async () => (await roleTabs.boundingBox())?.y ?? -1;
      let topBefore = await tabsTop();
      await visited.fill("#ABCDEF");
      await expect(sourceOnly).toBeVisible({ timeout: 10000 });
      let topAfter = await tabsTop();
      check(
        "a colour the text shares through an alias is refused (Change it in Source)",
        (await sourceOnly.innerText()).includes("in Source"),
      );
      check(
        "the refusal says it plainly, in the row just edited: alias, Nothing was changed",
        (await editor(page)
          .locator(
            'li[data-role="brand.link-visited"] [data-refusal="source-only"]',
          )
          .count()) === 1 &&
          /is written as an alias in the text, so the Form leaves it alone\. Nothing was changed\. Change it in Source\./.test(
            (await sourceOnly.innerText()).replace(/\s+/g, " "),
          ),
        (await sourceOnly.innerText()).replace(/\s+/g, " "),
      );
      check(
        "the refusal moves nothing at the top of the page (the part tabs stay put)",
        topBefore >= 0 && Math.abs(topAfter - topBefore) < 1,
        `tabs top ${topBefore} then ${topAfter}`,
      );
      check(
        "after the refusal the field shows the stored colour again, still focused",
        (await visited.inputValue()).toUpperCase() === "#A0522D" &&
          (await visited.evaluate((el) => el === document.activeElement)),
        `${await visited.inputValue()}`,
      );
      await settled(page);
      await page.screenshot({
        path: join(out, "refusal-source-only-light-1280.png"),
      });
      check(
        "the refused change wrote nothing",
        (await saved(page, id)).yaml === aliased,
      );
      // The same refusal in dark (a phone has no Form to refuse: it reads only). A reload empties
      // the page's latency samples, so they are kept and put back.
      const keptSamples = await page.evaluate(() => ({
        latency: window.__latency ?? [],
        scheme: window.__scheme ?? [],
      }));
      await setTheme(page, DARK_THEME);
      await openDraft(page, origin, id);
      await setEdit(page, true);
      await chooseEditor(page, "visual");
      await openRole(page, "brand.link-visited");
      topBefore = await tabsTop();
      await visited.fill("#ABCDEF");
      await expect(sourceOnly).toBeVisible({ timeout: 10000 });
      topAfter = await tabsTop();
      check(
        "dark: the refusal shows in the edited row and moves nothing above it",
        (await editor(page)
          .locator(
            'li[data-role="brand.link-visited"] [data-refusal="source-only"]',
          )
          .count()) === 1 && Math.abs(topAfter - topBefore) < 1,
        `tabs top ${topBefore} then ${topAfter}`,
      );
      await page.mouse.move(0, 0);
      await settled(page);
      await page.screenshot({
        path: join(out, "refusal-source-only-dark-1280.png"),
      });
      check(
        "dark: the refused change wrote nothing",
        (await saved(page, id)).yaml === aliased,
      );
      await setTheme(page, LIGHT_THEME);
      await openDraft(page, origin, id);
      await page.evaluate((kept) => {
        window.__latency = kept.latency;
        if (kept.scheme.length) window.__scheme = kept.scheme;
      }, keptSamples);
      await setEdit(page, true);
      await chooseEditor(page, "visual");
      await openRole(page, "brand.link-visited");
      await visited.fill("#ABCDEF");
      await expect(sourceOnly).toBeVisible({ timeout: 10000 });
      // DG-327 (critic round 3): the story editor's "Open in Source", with the cursor on the line.
      const visitedLine =
        aliased
          .split("\n")
          .findIndex((line) => /^ {2}link-visited:/.test(line)) + 1;
      await sourceOnly.getByRole("button", { name: "Open in Source" }).click();
      await expect(page.locator(".monaco-editor").first()).toBeVisible({
        timeout: 15000,
      });
      const activeLine = await expect
        .poll(
          () =>
            page
              .locator(".monaco-editor .line-numbers.active-line-number")
              .first()
              .innerText()
              .catch(() => ""),
          { timeout: 15000 },
        )
        .toBe(String(visitedLine))
        .then(
          () => true,
          () => false,
        );
      check(
        "Open in Source on the refusal puts the cursor on the refused role's line",
        activeLine && visitedLine > 1,
        `line ${visitedLine}`,
      );
      await pasteSource(page, before);
      after = await savedWhen(page, id, (yaml) => yaml === before);
      check("the alias is undone in Source", after !== null);

      // ---- 9. The Form opened on a text it cannot draw: a mistake, then no theme name ----
      const unreadable = editor(page).locator("[data-design-unreadable]");
      const broken = `${before.trimEnd()}\na: b: c\n`;
      await pasteSource(page, broken);
      // The shot waits for the saved text and the bar's Has problems badge (critic round 6 notes).
      await savedWhen(page, id, (yaml) => yaml === broken);
      await chooseEditor(page, "visual");
      await expect(unreadable).toBeVisible({ timeout: 10000 });
      await expect(page.getByText("Has problems", { exact: true }).first())
        .toBeVisible({ timeout: 15000 })
        .catch(() => {});
      check(
        "a text with a mistake opens the Form on a note, never a crash or a load error",
        (await unreadable.innerText()).includes("has a mistake") &&
          (await editor(page).locator("[data-design-error]").count()) === 0,
      );
      await settled(page);
      await page.screenshot({
        path: join(out, "unreadable-invalid-light-1280.png"),
      });
      await unreadable.getByRole("button", { name: "Open Source" }).click();
      await expect(page.locator(".monaco-editor").first()).toBeVisible({
        timeout: 15000,
      });
      check("Open Source on the note switches the page to Source", true);
      const nameless = before.replace(/^theme: .*\n/m, "");
      assert.notEqual(nameless, before, "the nameless fixture applies");
      await pasteSource(page, nameless);
      await savedWhen(page, id, (yaml) => yaml === nameless);
      await chooseEditor(page, "visual");
      await expect(unreadable).toBeVisible({ timeout: 10000 });
      check(
        "a text that names no theme says so",
        (await unreadable.innerText()).includes("names no theme"),
      );
      await settled(page);
      await page.screenshot({
        path: join(out, "unreadable-nameless-light-1280.png"),
      });
      await chooseEditor(page, "source");
      await pasteSource(page, before);
      after = await savedWhen(page, id, (yaml) => yaml === before);
      check("the repaired text saves", after !== null);
      await chooseEditor(page, "visual");
      await expect(
        editor(page).locator('li[data-role="brand.accent"]'),
      ).toBeVisible({ timeout: 10000 });
      check("the Form draws the theme again once the text reads", true);

      // ---- Latency: a scheme switch, then the numbers ----
      await editor(page)
        .locator("[data-theme-preview]")
        .evaluate((preview) => {
          window.__scheme = [];
          document.addEventListener(
            "pointerdown",
            () => {
              window.__schemeStart = performance.now();
            },
            true,
          );
          new MutationObserver(() => {
            const start = window.__schemeStart;
            if (start === undefined) return;
            window.__schemeStart = undefined;
            requestAnimationFrame(() =>
              window.__scheme.push(performance.now() - start),
            );
          }).observe(preview, {
            attributes: true,
            attributeFilter: ["data-scheme"],
          });
        });
      const schemeField = editor(page).getByRole("group", {
        name: "Preview scheme",
      });
      for (let i = 0; i < 10; i += 1) {
        const target = i % 2 === 0 ? "Dark" : "Light";
        const scoped = (await schemeField.count()) ? schemeField : editor(page);
        await scoped.getByText(target, { exact: true }).first().click();
        await expect(
          editor(page).locator("[data-theme-preview]"),
        ).toHaveAttribute("data-scheme", target.toLowerCase());
      }
      const schemeSamples = await page.evaluate(() => window.__scheme ?? []);
      const editSamples = await page.evaluate(() => window.__latency ?? []);
      report.latency = {
        editSamples: editSamples.length,
        editP95: Math.round(p95(editSamples) * 10) / 10,
        schemeSamples: schemeSamples.length,
        schemeP95: Math.round(p95(schemeSamples) * 10) / 10,
      };
      check(
        "an edit reaches the next frame under 100 ms (p95)",
        report.latency.editP95 < 100,
        `${report.latency.editP95} ms over ${editSamples.length}`,
      );
      check(
        "a scheme switch reaches the next frame under 150 ms (p95)",
        report.latency.schemeP95 < 150,
        `${report.latency.schemeP95} ms over ${schemeSamples.length}`,
      );
    },
    toLight,
  );

  // ---- Dark: Edit and the fonts tab ----
  await part(
    "Dark",
    async () => {
      await setTheme(page, DARK_THEME);
      await openDraft(page, origin, id);
      await setEdit(page, true);
      await chooseEditor(page, "visual");
      await openRole(page, "brand.link");
      await settled(page);
      await page.screenshot({ path: join(out, "edit-accent-dark-1280.png") });
      // DG-327 (critic round 3): a colour not yet a colour says so in text that reads at AA in dark
      // (the destructive text colour, not its fill); Escape leaves the field and writes nothing.
      // DG-327 (critic rounds 4 and 5): the message is the line right under its field, Use inherited
      // after it, however wide the field's contrast chips; while the text is not a colour the chips
      // (which measure the stored colour) step aside, and come back with Escape.
      const invalidHex = async (tone, roleId, scheme, shot) => {
        const row = editor(page).locator(`li[data-role="${roleId}"]`);
        const input = row.locator(`[data-hex-input="${roleId}:${scheme}"]`);
        // The run's earlier edits may have split the schemes; one colour for both is a switch away
        // (turning it on writes nothing until a colour is typed).
        const one = row.getByRole("switch", {
          name: "One colour for light and dark",
        });
        if (
          scheme === "both" &&
          (await input.count()) === 0 &&
          (await one.count()) === 1 &&
          (await one.getAttribute("aria-checked")) !== "true"
        )
          await one.click();
        if ((await input.count()) !== 1) {
          check(`${tone} ${roleId}: its ${scheme} field is drawn`, false);
          return;
        }
        const chipsBefore = await row.locator("[data-field-contrast]").count();
        // A one-colour field over two stored colours shows and measures none (critic round 6).
        const apart = (await row.locator("[data-both-apart]").count()) === 1;
        await input.fill("#12");
        const message = row.locator("[data-hex-error]");
        await expect(message).toBeVisible();
        const ratio = await contrastOf(message);
        const field = await input.boundingBox();
        const said = await message.boundingBox();
        const resetButton = row.getByRole("button", { name: "Use inherited" });
        const reset =
          (await resetButton.count()) > 0
            ? await resetButton.first().boundingBox()
            : null;
        const place = {
          gap:
            said && field
              ? Math.round(said.y - (field.y + field.height))
              : null,
          // A colour the draft does not set offers no Use inherited; one that does puts it after.
          resetBelow:
            reset === null
              ? "no Use inherited"
              : said
                ? reset.y >= said.y + said.height - 1
                : null,
          chipsBefore,
          chipsWhileInvalid: await row.locator("[data-field-contrast]").count(),
        };
        check(
          `${tone} ${roleId}:${scheme}: the invalid-colour message reads at AA, sits right under its field (gap under 12 px) with Use inherited after it, and no chip measures a colour the field does not show`,
          ratio >= 4.5 &&
            place.gap !== null &&
            place.gap >= 0 &&
            place.gap < 12 &&
            place.resetBelow !== false &&
            place.resetBelow !== null &&
            (apart ? place.chipsBefore === 0 : place.chipsBefore > 0) &&
            place.chipsWhileInvalid === 0,
          `${ratio}:1 ${JSON.stringify(place)}`,
        );
        if (shot) {
          await settled(page);
          await page.screenshot({ path: join(out, shot) });
        }
        await input.press("Escape");
        await expect(message).toHaveCount(0);
        check(
          `${tone} ${roleId}:${scheme}: Escape brings the contrast chips back`,
          (await row.locator("[data-field-contrast]").count()) === chipsBefore,
        );
      };
      // DG-327 (critic round 6): Accent inherits two colours here (light and dark differ). The
      // switch writes nothing: on, the one field is empty, names both colours and measures none;
      // off again, the two fields are as they were. A colour typed there sets both, and one
      // Ctrl/Cmd+Z takes it back.
      const apartCheck = async (tone) => {
        const row = editor(page).locator('li[data-role="brand.accent"]');
        const one = row.getByRole("switch", {
          name: "One colour for light and dark",
        });
        const values = async () =>
          row
            .locator("[data-hex-input]")
            .evaluateAll((els) =>
              els.map(
                (el) => `${el.getAttribute("data-hex-input")}=${el.value}`,
              ),
            );
        const textBefore = (await saved(page, id)).yaml;
        const split = await values();
        if (
          (await one.getAttribute("aria-checked")) === "true" ||
          split.length !== 2
        ) {
          check(
            `${tone}: Accent starts as two fields, the switch off`,
            false,
            split.join(" "),
          );
          return;
        }
        const [lightValue, darkValue] = split.map(
          (entry) => entry.split("=")[1],
        );
        await one.click();
        const both = row.locator('[data-hex-input="brand.accent:both"]');
        await expect(both).toHaveCount(1);
        await settled(page);
        const caption = await row
          .locator("[data-both-apart]")
          .innerText()
          .catch(() => "");
        const state = {
          value: await both.inputValue(),
          placeholder: await both.getAttribute("placeholder"),
          // Every chip in the open row's panel (the folded row's own chip is not drawn while open).
          chips: await row
            .locator("#role-brand-accent [data-contrast]")
            .count(),
          caption,
          captionRatio: caption
            ? await contrastOf(row.locator("[data-both-apart]"))
            : null,
        };
        // Autosave has had its chance to write anything (it writes within about a second).
        await page.waitForTimeout(2500);
        const textOn = (await saved(page, id)).yaml;
        check(
          `${tone}: turning One colour on over two colours writes nothing; the field is empty, names both, and no chip measures a colour it does not show`,
          textOn === textBefore &&
            state.value === "" &&
            state.placeholder === "Type one colour for both" &&
            state.chips === 0 &&
            caption.toUpperCase().includes(lightValue.toUpperCase()) &&
            caption.toUpperCase().includes(darkValue.toUpperCase()) &&
            state.captionRatio >= 4.5,
          JSON.stringify({
            ...state,
            lightValue,
            darkValue,
            unchanged: textOn === textBefore,
          }),
        );
        if (tone === "light") {
          await settled(page);
          await page.screenshot({
            path: join(out, "edit-one-colour-apart-light-1280.png"),
          });
        }
        await one.click();
        await expect(
          row.locator('[data-hex-input="brand.accent:light"]'),
        ).toHaveCount(1);
        await page.waitForTimeout(2500);
        const after = await values();
        check(
          `${tone}: turning One colour off with nothing typed leaves both colours and the text as they were`,
          after.join(" ") === split.join(" ") &&
            (await saved(page, id)).yaml === textBefore,
          after.join(" "),
        );
        // A colour typed in the one field sets both schemes, as one undoable edit.
        await one.click();
        await both.fill("#3366CC");
        await page.keyboard.press("Tab");
        const typed = await savedWhen(page, id, (yaml) => {
          const accent = parse(yaml)?.brand?.accent;
          return typeof accent === "string"
            ? accent.toUpperCase() === "#3366CC"
            : accent?.light?.toUpperCase() === "#3366CC" &&
                accent?.dark?.toUpperCase() === "#3366CC";
        });
        const chipsTyped = await row
          .locator("[data-field-contrast] [data-contrast]")
          .count();
        await page.evaluate(() => document.activeElement?.blur?.());
        await page.keyboard.press("ControlOrMeta+Z");
        const undone = await savedWhen(page, id, (yaml) => yaml === textBefore);
        check(
          `${tone}: a colour typed in the one field sets both schemes and is measured; one Ctrl/Cmd+Z takes it back`,
          typed !== null && chipsTyped > 0 && undone !== null,
          `typed ${typed !== null}; chips ${chipsTyped}; undone ${undone !== null}`,
        );
      };
      for (const tone of ["dark", "light"]) {
        if (tone === "light") {
          await setTheme(page, LIGHT_THEME);
          await openDraft(page, origin, id);
          await setEdit(page, true);
          await chooseEditor(page, "visual");
        }
        await openRole(page, "brand.link");
        await invalidHex(tone, "brand.link", "both", null);
        // Accent, one colour for both schemes, is the widest: its two chips wrap at 1280.
        await openRole(page, "brand.accent");
        await apartCheck(tone);
        await invalidHex(
          tone,
          "brand.accent",
          "both",
          `edit-invalid-hex-${tone}-1280.png`,
        );
      }
      await setTheme(page, DARK_THEME);
      await openDraft(page, origin, id);
      await setEdit(page, true);
      await chooseEditor(page, "visual");
      await openRole(page, "slide.title");
      // DG-327 (critic round 3): split by scheme, each line says its own scheme's status: the dark
      // title this draft changed says so; the light one, overridden as published, says that.
      const titleStatus = async (which) =>
        (
          await editor(page)
            .locator(
              `li[data-role="slide.title"] [data-scheme-field="${which}"] [data-field-provenance]`,
            )
            .allInnerTexts()
        ).join(" ");
      const saidLight = await titleStatus("light");
      const saidDark = await titleStatus("dark");
      check(
        "split by scheme, the scheme this draft changed says Changed in this draft",
        saidDark === "Changed in this draft" && saidLight === "Overridden",
        `light "${saidLight}", dark "${saidDark}"`,
      );
      await settled(page);
      await page.screenshot({ path: join(out, "edit-scheme-dark-1280.png") });
      await chooseTab(page, "Type");
      await editor(page)
        .locator('[data-system-panel="type"]')
        .scrollIntoViewIfNeeded();
      await logoCaptionCheck(page, "dark");
      await settled(page);
      await page.screenshot({ path: join(out, "edit-type-dark-1280.png") });
    },
    toLight,
  );

  // ---- Phone: View for the owner, no Edit ----
  await part(
    "Phone",
    async () => {
      await setEdit(page, false);
      for (const theme of [LIGHT_THEME, DARK_THEME]) {
        const tone = theme === LIGHT_THEME ? "light" : "dark";
        await setTheme(page, theme);
        await page.setViewportSize({ width: 390, height: 844 });
        await openDraft(page, origin, id);
        check(
          `phone ${tone}: the bar offers no Edit`,
          (await page.locator('button[aria-keyshortcuts="E"]').count()) === 0,
        );
        check(
          `phone ${tone}: the larger-screen note names the theme`,
          await editor(page)
            .getByText("Change this theme on a larger screen.", {
              exact: false,
            })
            .isVisible(),
        );
        if (tone === "light") {
          // E is Edit's key: with no Edit in the bar it does nothing. The mode shows once the
          // screen is wide again, where the bar names it (Edit while viewing, Done while editing).
          await page.evaluate(() => document.activeElement?.blur?.());
          await page.keyboard.press("e");
          await page.waitForTimeout(400);
          await page.setViewportSize({ width: 1280, height: 900 });
          const toggle = page.locator('button[aria-keyshortcuts="E"]').first();
          await toggle.waitFor({ timeout: 15000 });
          check(
            "phone: E does not enter Edit on a design draft",
            (await toggle.getAttribute("aria-label")) === "Edit",
            `${await toggle.getAttribute("aria-label")}`,
          );
          await page.setViewportSize({ width: 390, height: 844 });
          await expect(
            page.locator('button[aria-keyshortcuts="E"]'),
          ).toHaveCount(0, { timeout: 15000 });
        }
        // DG-619: a phone reads (DG-327), so no control on the page may change the draft; those
        // that only filter or switch what is shown are there exactly as this draft has them.
        const names = await phoneControlNames(
          (path) => api(page, "GET", path),
          draft,
        );
        if (names["Preview scheme"].includes("Side by side"))
          check(
            `phone ${tone}: the draft's samples have loaded`,
            await editor(page)
              .locator("[data-theme-samples][data-head]:not([data-refreshing])")
              .waitFor({ timeout: 30000 })
              .then(() => true)
              .catch(() => false),
          );
        // The published samples' own read ends after the panel is there.
        const faults = await settledFaults(() =>
          phoneControlFaults(page, names),
        );
        check(
          `phone ${tone}: nothing takes an edit; the search and the view controls are as this draft has them`,
          faults.length === 0,
          faults.join(" | "),
        );
        const missed = await phoneControlsMissed(page, names);
        check(
          `phone ${tone}: a control put into the page is caught (self-check)`,
          missed.length === 0,
          missed.join(" | "),
        );
        // DG-327 (critic round 5): a phone row still says what the draft does with it, on the line
        // it shares with the chip, and the page does not scroll sideways.
        const phoneRows = await editor(page)
          .locator("li[data-role]")
          .evaluateAll((rows) =>
            rows.map((row) => {
              const status = row.querySelector("[data-row-status]");
              const box = status?.getBoundingClientRect();
              const edge = row.getBoundingClientRect().right;
              return {
                text: (status?.textContent ?? "").trim(),
                shown: Boolean(box && box.width > 0 && box.height > 0),
                out: box ? Math.round(box.right - edge) : 0,
              };
            }),
          );
        const page390 = await page.evaluate(() => ({
          scroll: document.scrollingElement.scrollWidth,
          width: document.scrollingElement.clientWidth,
        }));
        check(
          `phone ${tone}: every row shows its status (one says Changed in this draft), none past its row, no sideways scroll`,
          phoneRows.length > 5 &&
            phoneRows.every((row) => row.shown && row.text && row.out <= 1) &&
            phoneRows.some((row) => row.text === "Changed in this draft") &&
            page390.scroll <= page390.width,
          `${JSON.stringify(phoneRows.filter((row) => !row.shown || row.out > 1).slice(0, 4))} ${JSON.stringify(page390)}`,
        );
        await settled(page);
        await page.screenshot({
          path: join(out, `phone-view-${tone}-390.png`),
        });
      }
    },
    toLight,
  );

  // ---- Empty and loading ----
  await part(
    "Empty",
    async () => {
      const empty = await themeDraft(page, (text) =>
        text
          .split("\n")
          .filter((line) =>
            /^(# Generated|theme:|version:|extends:|label:)/.test(line),
          )
          .join("\n")
          .concat("\n"),
      );
      await openDraft(page, origin, empty.id);
      await setEdit(page, true);
      await chooseEditor(page, "visual");
      check(
        "a draft that sets nothing shows the empty state",
        (await visibleEmptyStates(page)).join(" | ") === "theme",
        (await visibleEmptyStates(page)).join(" | "),
      );
      await settled(page);
      await page.screenshot({ path: join(out, "empty-light-1280.png") });
      // The note belongs to Colours: Artwork says what it lacks itself, one empty state on a tab.
      await chooseTab(page, "Artwork");
      const onArtwork = await visibleEmptyStates(page);
      check(
        "a draft that sets nothing: the Artwork tab shows its own empty state alone",
        onArtwork.length === 1 && onArtwork[0].includes("No artwork"),
        onArtwork.join(" | "),
      );
      await chooseTab(page, "Colours");
      // DG-327 (critic round 5): the empty state in dark too.
      await setTheme(page, DARK_THEME);
      await openDraft(page, origin, empty.id);
      await setEdit(page, true);
      await chooseEditor(page, "visual");
      check(
        "dark: a draft that sets nothing shows the empty state",
        (await visibleEmptyStates(page)).join(" | ") === "theme",
        (await visibleEmptyStates(page)).join(" | "),
      );
      await settled(page);
      await page.screenshot({ path: join(out, "empty-dark-1280.png") });
      await setTheme(page, LIGHT_THEME);
      await openDraft(page, origin, empty.id);
      await setEdit(page, true);
      await chooseEditor(page, "visual");
      // The note says the theme follows its parent for everything; every row agrees (none reads
      // Changed or Overridden, though the published theme sets most of them).
      const emptyStatus = await rowStatuses(page);
      const contradicting = emptyStatus.filter(
        (text) => !/^(Inherited from |Follows )\S/.test(text),
      );
      check(
        `the empty draft's rows all read inherited (${emptyStatus.length} rows)`,
        emptyStatus.length > 20 && contradicting.length === 0,
        contradicting.join(" | "),
      );
      // DG-619: the note's button lists every colour again, so the row it opens is there to see.
      const onlyChanged = editor(page).getByRole("switch", {
        name: /^Only changed/,
      });
      await onlyChanged.click();
      await expect(onlyChanged).toBeChecked();
      await editor(page)
        .getByRole("button", { name: "Override the accent" })
        .click();
      const accent = editor(page).locator(
        'li[data-role="brand.accent"] > button',
      );
      const accentOpen = await expect(accent)
        .toHaveAttribute("aria-expanded", "true", { timeout: 5000 })
        .then(() => accent.isVisible())
        .catch(() => false);
      const stillFiltered = await onlyChanged.isChecked();
      check(
        "Override the accent, with Only changed on, opens the accent's row in the full list",
        accentOpen && !stillFiltered,
        JSON.stringify({ accentOpen, stillFiltered }),
      );
      await setEdit(page, false);
    },
    toLight,
  );

  await part(
    "Loading",
    async () => {
      await page.route("**/api/v1/design-area**", async (route) => {
        await new Promise((done) => setTimeout(done, 4000));
        await route.continue().catch(() => {});
      });
      // DG-327 (critic round 5): the skeleton in light and dark.
      for (const tone of ["light", "dark"]) {
        await setTheme(page, THEME_NAMES[tone]);
        await page.goto(`${origin}/#m/doc/${id}`, {
          waitUntil: "domcontentloaded",
        });
        await page.reload({ waitUntil: "domcontentloaded" });
        const loading = page.locator(
          '[data-design-draft="theme"]:not([data-design-ready])',
        );
        check(
          `${tone === "light" ? "" : "dark: "}loading draws the skeleton`,
          await loading
            .waitFor({ timeout: 15000 })
            .then(() => true)
            .catch(() => false),
        );
        await settled(page);
        await page.screenshot({ path: join(out, `loading-${tone}-1280.png`) });
      }
    },
    async () => {
      await page.unroute("**/api/v1/design-area**");
      await toLight();
    },
  );

  // DG-327 (critic round 5): both unreadable states in dark as well, and their words measured
  // on the tinted panel (the eyebrow and the description at AA) in both themes.
  await part(
    "Unreadable",
    async () => {
      const unreadableFixtures = [
        ["invalid", (text) => `${text.trimEnd()}\na: b: c\n`],
        ["nameless", (text) => text.replace(/^theme: .*\n/m, "")],
      ];
      for (const [which, change] of unreadableFixtures) {
        const fixture = await themeDraft(page, change).catch((error) => {
          check(`unreadable ${which}: its fixture saves`, false, String(error));
          return null;
        });
        if (!fixture) continue;
        for (const tone of ["light", "dark"]) {
          await setTheme(page, THEME_NAMES[tone]);
          await openDraft(page, origin, fixture.id).catch(() => {});
          await setEdit(page, true);
          await chooseEditor(page, "visual").catch(() => {});
          const note = editor(page).locator("[data-design-unreadable]");
          const shown = await note
            .waitFor({ timeout: 15000 })
            .then(() => true)
            .catch(() => false);
          const panel = note.locator('[data-kind="error"]');
          const eyebrow = panel.locator(":scope > span.uppercase").first();
          const body = panel.getByText(
            which === "invalid" ? /has a mistake/ : /names no theme/,
          );
          const ratios = shown
            ? {
                eyebrow: await contrastOf(eyebrow),
                body: await contrastOf(body),
              }
            : null;
          check(
            `${tone}: the unreadable (${which}) note's eyebrow and words read at AA (4.5:1) on its panel`,
            ratios !== null && ratios.eyebrow >= 4.5 && ratios.body >= 4.5,
            JSON.stringify(ratios),
          );
          if (tone === "dark") {
            await settled(page);
            await page.screenshot({
              path: join(out, `unreadable-${which}-dark-1280.png`),
            });
          }
        }
      }
    },
    async () => {
      // The fixtures are this proof's own draft: the parts below need it to read again.
      try {
        await themeDraft(page, withComments);
      } finally {
        await toLight();
      }
    },
  );

  // ---- Reduced motion ----
  await part(
    "Reduced motion",
    async () => {
      const reduced = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        reducedMotion: "reduce",
        storageState: await context.storageState(),
      });
      const calm = await reduced.newPage();
      await calm.goto(`${origin}/#m/doc/${id}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(
        calm.locator('[data-design-draft="theme"][data-design-ready]'),
      ).toBeVisible({ timeout: 30000 });
      const motion = await calm
        .locator('[data-design-draft] li[data-role="brand.link"] > button')
        .evaluate((el) => getComputedStyle(el).transitionDuration);
      check(
        "reduced motion: a row's transition is removed",
        // The tokens shorten every transition to 0.01 ms under reduced motion.
        motion.split(",").every((value) => parseFloat(value) < 0.001),
        motion,
      );
      await reduced.close();
    },
    async () => {},
  );

  // ---- Readers: a draft is a private copy, so nobody else can be given it ----
  await part("Readers", async () => {
    // (So the reader's caption, "Only this draft’s editors change colours.", has no hosted path to
    // show it; it stays unproven in the browser.)
    const access = await api(page, "GET", `/api/v1/documents/${id}/access`);
    report.readerShare = { status: access.status, code: access.body?.code };
    check(
      "a draft is private: sharing it with a reader is refused",
      access.status === 409 &&
        /private copy cannot be shared/.test(access.body?.error ?? ""),
      `${access.status} ${JSON.stringify(access.body).slice(0, 200)}`,
    );
  });

  // ---- New theme (round 3): start one, land on its page, propose it into Themes ----
  await part(
    "New theme",
    () => newThemeChecks(page, origin),
    async () => {
      await page.unroute("**/api/v1/design-drafts");
      await toLight();
    },
  );
  await part("Theme reader", () => themeReaderChecks(browser, origin));

  check("no page error", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("run", false, error?.stack ?? error);
} finally {
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
const failed = report.checks.filter((c) => !c.ok);
console.log(
  `${report.checks.length - failed.length} pass, ${failed.length} fail; latency ${JSON.stringify(report.latency)}`,
);
process.exitCode = failed.length ? 1 : 0;
