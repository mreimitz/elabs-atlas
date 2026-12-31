/**
 * Browser regression for the Settings dialog (fixed size, one scroll container, phone tab bar,
 * Personal / MCP connection / Access / Shortcuts / About Atlas / Administration), personal API keys, the
 * Administration flows, the "Access…" entries and the managed Home (owner requirements of
 * 2026-10-04; DG-56, DG-73, DG-82, DG-88). It also pins the review fixes of the first round:
 * a pending create cannot be dismissed and a late answer is dropped with a warning, "Manage API
 * keys" lands on the keys (1440x700 and phone), the handover picker never offers the signed-in
 * administrator, and the Move dialog's groups read like the sidebar's areas.
 *
 * Wave-2 review (DG-56/DG-72/DG-73/DG-82): the sign-in screen after `#signin-refused` and
 * `#signin-unavailable` (and a failed session probe ignoring them); a colleague's shared Personal subfolder
 * read by its own name; Users in name order with suspended people marked; Roles not counting a
 * suspended administrator; the handover explanation; command dialogs that cannot be dismissed
 * while in flight and their precise 409/412 sentences; one-line reasons with a visible limit;
 * the hosted MCP JSON and Claude Desktop configurations; and `managedLayout`, the layout guarantees on every
 * section (Administration included) at 1440x900 and 390x844 in Light and Dark.
 *
 * The managed Home has the landing parts' design (owner decision of 2026-10-06): the welcome with the
 * sign-in screen's drawing faded on the sheet, never a document (owner request 2026-10-17), the
 * search in the hero, then Continue's cover cards, Needs you and Since your last visit (DG-489:
 * no library links and no folders); recents survive a reload, kept by the server (`managedHomeLanding`, and the Home step of
 * `managedEmployee`).
 *
 * Owner report of 2026-10-04 (DG-56/DG-82): the Share dialog finds colleagues by name (debounced,
 * from 2 characters; a server without search hides the box and keeps the directory-ID field;
 * 429 and no match say so); owned folders offer New folder… (a team folder's request names the
 * person as owner) and Delete folder… (204, 409 with the server's sentence, 412 reload, a server without the
 * route), never for a Personal root; the API key list re-reads on open, on the Personal tab,
 * after create and revoke and on window focus; and every Settings section keeps its content
 * clear of the scrollbar (`managedLayout`).
 *
 * DG-113 slice 7b removed the local-mode step (the app refuses a local session). Managed mode mocks `/api/session`, `/api/auth/csrf` and `/api/v1/*` with bodies
 * built by the test fixtures and validated against schema/managed-api.v1.json or the agreed
 * shapes (helpers/settings-ui-shapes.mjs); it fails if a managed page calls a local
 * `/api/workspace|catalog|components` route. Not part of `pnpm test` (it needs a browser and
 * a running server). `sessionlessPreview` opens `#dev/settings-preview`, which a development
 * server (`vite`, `pnpm dev`) serves; a production build has no such page:
 *
 * Run it against plain `vite`. On `pnpm dev` the requests the mocks do not answer reach the real
 * server, whose 401 ends the mocked session: Settings then gives way to the sign-in screen.
 *
 *   pnpm exec vite --port <any free port> --strictPort &
 *   ATLAS_URL=http://localhost:5261 ATLAS_EVIDENCE=.local/evidence/settings node scripts/tests/settings-browser.mjs
 *
 * ONLY=managedEmployee,signInNotices,… runs a subset; report.json lands beside the screenshots.
 */
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { chromium, expect } from "@playwright/test";
import {
  CSRF,
  OTHER,
  SUBJECT,
  TENANT,
  documentBody,
  folder,
  managedSession,
  managedValidator,
  page as pageOf,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { createWindow } from "./helpers/create-window.mjs";
import { grant, personalArea } from "./helpers/managed-ui-collab-fixtures.mjs";
import {
  SECRET,
  adminUser,
  apiKey,
  orphanedFolder,
  recovery,
  shapeValidator,
} from "./helpers/settings-ui-shapes.mjs";
// The active organization pack's values (docs/organization-pack.md): its theme names, storage
// key and files, so the scenario runs against whichever pack the server serves.
const ORGANIZATION_PACK = loadOrganizationPack();
const THEME_NAMES = ORGANIZATION_PACK.manifest.theme.schemes;
const LIGHT_THEME = THEME_NAMES.light;
const DARK_THEME = THEME_NAMES.dark;
const THEME_PREFERENCE_KEY = `${ORGANIZATION_PACK.manifest.theme.storagePrefix}-theme-preference`;
/** `text` as a literal inside a regular expression. */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The account row when the session probe failed (DG-113 slice 10; `accountUser(null)`). */
const NO_SESSION_ROW = /Atlas workspace Account details unavailable/;
/** What Personal says about API keys with no session (`SESSION_UNAVAILABLE_LABELS.apiKeys`). */
const NO_SESSION_KEYS =
  "Atlas couldn’t load your session, so your API keys aren’t shown. Reload the page or sign in again.";
/** The account row of the signed-in test user ("<name> <organization> workspace"). */
const ACCOUNT_ROW = new RegExp(
  `Dana Example ${escapeRegExp(ORGANIZATION_PACK.manifest.organization.name)} workspace`,
);

// The dev server to read (the header's `pnpm exec vite --port`); DG-113 removed the local mode's
// port this defaulted to, so there is no default to guess.
const base = process.env.ATLAS_URL;
if (!base)
  throw new Error(
    "Set ATLAS_URL to a running dev server, e.g. ATLAS_URL=http://localhost:5261.",
  );
const out = process.env.ATLAS_EVIDENCE ?? ".local/evidence/settings";
mkdirSync(out, { recursive: true });
const report = { measurements: [], checks: [], screenshots: [], requests: {} };
const check = (name, ok, detail = "") => {
  report.checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) process.exitCode = 1;
};
const shot = async (page, name) => {
  const path = `${out}/${name}.png`;
  // Let open/close and tab-switch animations finish first.
  await page.waitForTimeout(500);
  await page.screenshot({ path });
  report.screenshots.push(path);
};

const SIZES = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
  // Where the hero's copy column is narrowest beside the drawing.
  tablet: { width: 900, height: 1000 },
};

async function newPage(browser, size, theme = LIGHT_THEME) {
  const context = await browser.newContext({
    viewport: SIZES[size],
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await context.addInitScript(
    ([key, value]) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* storage unavailable */
      }
    },
    [THEME_PREFERENCE_KEY, theme],
  );
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  return page;
}

async function openSettings(page, account) {
  // A phone reaches the account row through the sidebar sheet ("Menu", DG-422).
  if ((page.viewportSize()?.width ?? 1440) < 768) await openSidebar(page);
  await page.getByRole("button", { name: account }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(400);
  return dialog;
}

/** A person's row in the Users list. */
const personRow = (dialog, name) =>
  dialog.locator('[data-slot="admin-user"]', { hasText: name });

/** Opens a person's details beside the Users list (DG-507); returns the panel. */
async function openPerson(dialog, name) {
  await personRow(dialog, name).locator("[data-user-open]").click();
  const panel = dialog.getByRole("region", { name: `Details for ${name}` });
  await expect(panel).toBeVisible();
  return panel;
}

/** Starts one of the person's actions from their details panel. */
async function personAction(dialog, name, action) {
  const panel = await openPerson(dialog, name);
  await panel.getByRole("button", { name: action, exact: true }).click();
  return panel;
}

/** Heights per tab, screenshots, and the scroll ownership check. */
async function measureTabs(page, dialog, label) {
  const names = await dialog.getByRole("tab").allInnerTexts();
  const sizes = {};
  for (const name of names) {
    await dialog.getByRole("tab", { name, exact: true }).click();
    await page.waitForTimeout(350);
    const box = await dialog.boundingBox();
    sizes[name] = `${Math.round(box.width)}x${Math.round(box.height)}`;
    await shot(page, `${label}-${name.replaceAll(" ", "-").toLowerCase()}`);
  }
  report.measurements.push({ label, sizes });
  const unique = new Set(Object.values(sizes));
  check(
    `${label}: dialog size identical on every tab`,
    unique.size === 1,
    [...unique].join(", "),
  );
  return { names, sizes };
}

async function scrollOwnership(page, dialog, tab, label) {
  await dialog.getByRole("tab", { name: tab, exact: true }).click();
  await page.waitForTimeout(300);
  const result = await page.evaluate(() => {
    const pane = document.querySelector("[data-settings-pane]");
    const nav = document.querySelector('[data-slot="settings-nav"]');
    const list = document.querySelector(
      '[data-slot="settings-nav"] [role="tablist"]',
    );
    const dialog = document.querySelector('[data-slot="settings-dialog"]');
    const before = {
      nav: nav.getBoundingClientRect().top,
      list: list.getBoundingClientRect().top,
      dialog: dialog.getBoundingClientRect().height,
      dialogScroll: dialog.scrollTop,
    };
    pane.scrollTop = pane.scrollHeight;
    const after = {
      nav: nav.getBoundingClientRect().top,
      list: list.getBoundingClientRect().top,
      dialog: dialog.getBoundingClientRect().height,
      dialogScroll: dialog.scrollTop,
    };
    return {
      before,
      after,
      paneScrollTop: pane.scrollTop,
      paneScrollable: pane.scrollHeight > pane.clientHeight,
      navScrollTop: nav.scrollTop,
      paneOverflow: getComputedStyle(pane).overflowY,
      paneOverscroll: getComputedStyle(pane).overscrollBehaviorY,
      dialogOverflow: getComputedStyle(dialog).overflowY,
    };
  });
  report.measurements.push({ label: `${label} scroll`, ...result });
  check(
    `${label}: content pane scrolls (${tab})`,
    result.paneScrollable && result.paneScrollTop > 0,
    `scrollTop=${result.paneScrollTop}`,
  );
  check(
    `${label}: navigation does not move`,
    result.navScrollTop === 0 &&
      result.before.nav === result.after.nav &&
      result.before.list === result.after.list,
    `nav top ${result.before.nav} -> ${result.after.nav}`,
  );
  check(
    `${label}: dialog keeps its size and never scrolls`,
    result.before.dialog === result.after.dialog &&
      result.after.dialogScroll === 0 &&
      result.dialogOverflow === "hidden",
    `${result.after.dialog}px`,
  );
  check(
    `${label}: pane overscroll is contained`,
    result.paneOverflow === "auto" && result.paneOverscroll === "contain",
  );
  await shot(
    page,
    `${label}-scrolled-${tab.replaceAll(" ", "-").toLowerCase()}`,
  );
  return result;
}

/** Where "Manage API keys" landed: focus, and whether the keys section is in the pane's view. */
async function keysLanding(page) {
  return page.evaluate(() => {
    const pane = document.querySelector("[data-settings-pane]");
    const section = document.getElementById("settings-api-keys");
    const focused = document.activeElement?.id || null;
    if (!pane || !section) return { focused, inView: false, missing: true };
    const p = pane.getBoundingClientRect();
    const s = section.getBoundingClientRect();
    const maxScroll = pane.scrollHeight - pane.clientHeight;
    return {
      focused,
      paneScrollTop: Math.round(pane.scrollTop),
      maxScroll,
      sectionTop: Math.round(s.top - p.top),
      paneHeight: Math.round(p.height),
      // The section's heading shows: its top edge is inside the pane, with room below it.
      inView: s.top >= p.top - 1 && s.top <= p.bottom - 48,
      // Scrolled to it: the section is at the pane's top, or as near as the content allows.
      landed: Math.abs(s.top - p.top) <= 8 || pane.scrollTop >= maxScroll - 1,
    };
  });
}

// ── The Settings preview with sample data (review round 2) ────────────────────

/**
 * `#dev/settings-preview` in a development build: the real Settings dialog with a sample
 * session, answered by the in-memory sample server. The page runs only without a session, so
 * the session probe is answered 503 (DG-113 slice 10: before, the local workspace reached it).
 * Nothing may reach the network from the preview: no `/api/v1`, `/api/auth` or `/mcp` request
 * from opening it until it is left.
 */
async function sessionlessPreview(browser) {
  for (const [size, theme] of [
    ["desktop", LIGHT_THEME],
    ["desktop", DARK_THEME],
    ["phone", LIGHT_THEME],
  ]) {
    const label = `preview-${size}-${theme === DARK_THEME ? "dark" : "bright"}`;
    const page = await newPage(browser, size, theme);
    let inPreview = false;
    const network = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (inPreview && (/^\/api\/(v1|auth)\//.test(path) || path === "/mcp"))
        network.push(`${request.method()} ${path}`);
    });
    // The probe fails: the app opens with no session (`gateOutcome`).
    await page.route(/\/api\/session$/, (route) =>
      route.fulfill(fail(503, "service-unavailable")),
    );
    await page.goto(`${base}/#home`);
    // Personal without a session links to the preview (development builds only).
    const sessionless = await openSettings(page, NO_SESSION_ROW);
    check(
      `${label}: Personal says the API keys could not be loaded`,
      await sessionless.getByText(NO_SESSION_KEYS).isVisible(),
    );
    inPreview = true;
    await sessionless.getByRole("button", { name: "Open the preview" }).click();
    await expect(page).toHaveURL(/#dev\/settings-preview$/);
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("2 of 5 active keys")).toBeVisible();
    check(
      `${label}: the dialog says it is a preview with sample data`,
      await dialog
        .getByText("Preview with sample data.", { exact: false })
        .isVisible(),
    );
    // The operations tabs appear once the availability probe answers.
    await expect(
      dialog.getByRole("tab", { name: "GitHub backup", exact: true }),
    ).toBeVisible();
    const { names } = await measureTabs(page, dialog, label);
    check(
      `${label}: the sample administrator sees every section`,
      names.join("|") ===
        "Personal|Activity|MCP connection|Access|Shortcuts|About Atlas|Users|Statistics|Feedback|Announcements|Sign-in|Audit|Provisioning|Public|Updates|GitHub backup",
      names.join("|"),
    );
    if (size === "phone") {
      await scrollOwnership(page, dialog, "Users", label);
    } else if (theme === LIGHT_THEME) {
      // Keys: create one, its sample secret shown once.
      await dialog.getByRole("tab", { name: "Personal", exact: true }).click();
      await dialog.getByRole("button", { name: "Create key…" }).click();
      const create = page.getByRole("dialog", { name: "Create an API key" });
      await create.getByLabel("Name").fill("Preview laptop");
      await create.getByRole("combobox", { name: "Valid for" }).click();
      await page.getByRole("option", { name: "90 days" }).click();
      await create.getByRole("button", { name: "Create key" }).click();
      const secret = page.getByRole("dialog", {
        name: "Copy your new API key",
      });
      await expect(
        secret.getByText("You won’t see this key again."),
      ).toBeVisible();
      const value = await secret
        .locator('[data-slot="api-key-secret-value"]')
        .inputValue();
      check(
        `${label}: a created key shows a sample secret once`,
        /^atlas_[a-z0-9]{6}_preview_/.test(value),
        value.slice(0, 20),
      );
      await shot(page, `${label}-secret-once`);
      await secret.getByRole("button", { name: "Done" }).click();
      await expect(dialog.getByText("3 of 5 active keys")).toBeVisible();
      // Users: a tab in the reason is named in the field; a plain line suspends.
      await dialog.getByRole("tab", { name: "Users", exact: true }).click();
      await personAction(dialog, "Priya Raman", "Suspend…");
      const suspend = page.getByRole("alertdialog", {
        name: "Suspend Priya Raman?",
      });
      await suspend.getByLabel("Reason").fill("Left\tthe company");
      await suspend.getByRole("button", { name: "Suspend" }).click();
      await expect(
        suspend.getByText(
          "Use one line of plain text, without line breaks or tabs.",
        ),
      ).toBeVisible();
      await suspend.getByLabel("Reason").fill("Left the company");
      await suspend.getByRole("button", { name: "Suspend" }).click();
      await expect(suspend).toBeHidden();
      await expect(
        personRow(dialog, "Priya Raman").locator(
          '[data-slot="admin-user-dot"][data-dot="off"]',
        ),
      ).toBeVisible();
      check(`${label}: suspending works against the sample server`, true);
      await shot(page, `${label}-users-after-suspend`);
      // MCP connection: a sample hosted address, not this local server.
      await dialog
        .getByRole("tab", { name: "MCP connection", exact: true })
        .click();
      check(
        `${label}: MCP snippets use the sample hosted address`,
        (await dialog
          .getByText("https://atlas.example.com/mcp", { exact: true })
          .count()) === 1,
      );
      // Access: signing out does nothing but say so.
      await dialog.getByRole("tab", { name: "Access", exact: true }).click();
      await dialog.getByRole("button", { name: "Sign out" }).click();
      await expect(
        page.getByText("This is a preview: signing out does nothing here."),
      ).toBeVisible();
      check(
        `${label}: Sign out stays on the preview`,
        /#dev\/settings-preview$/.test(page.url()),
      );
      // Close: focus returns to "Open Settings".
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      const focused = await page.evaluate(() =>
        document.activeElement?.textContent?.trim(),
      );
      check(
        `${label}: closing returns focus to Open Settings`,
        focused === "Open Settings",
        focused,
      );
      await shot(page, `${label}-page`);
      // "Not offered": what Settings shows when a server does not serve these routes. The
      // names are exact: "Offered" is a case-insensitive part of "Not offered".
      await page
        .getByRole("radio", { name: "Not offered", exact: true })
        .click();
      await page.getByRole("button", { name: "Open Settings" }).click();
      await expect(
        dialog
          .getByText("API keys are not available on this server yet.")
          .first(),
      ).toBeVisible();
      await shot(page, `${label}-not-offered-personal`);
      await dialog.getByRole("tab", { name: "Users", exact: true }).click();
      await expect(
        dialog.getByText("Administration is not available"),
      ).toBeVisible();
      check(`${label}: "Not offered" shows the not-available states`, true);
      await shot(page, `${label}-not-offered-users`);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      // An employee sees no Administration.
      await page.getByRole("radio", { name: "Offered", exact: true }).click();
      await page.getByRole("radio", { name: "Employee", exact: true }).click();
      await page.getByRole("button", { name: "Open Settings" }).click();
      await expect(dialog).toBeVisible();
      const employeeTabs = await dialog.getByRole("tab").allInnerTexts();
      check(
        `${label}: an employee sees no Administration`,
        employeeTabs.join("|") ===
          "Personal|Activity|MCP connection|Access|Shortcuts|About Atlas",
        employeeTabs.join("|"),
      );
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      // Leaving the preview puts the session-less app back exactly as it was. What Home reads
      // from then on is the session-less app's own, not the preview's.
      inPreview = false;
      await page.getByRole("link", { name: "Back to Atlas" }).click();
      await expect(page).toHaveURL(/#home$/);
      const again = await openSettings(page, NO_SESSION_ROW);
      check(
        `${label}: back without a session, Personal says the keys could not be loaded again`,
        await again.getByText(NO_SESSION_KEYS).isVisible(),
      );
      await page.keyboard.press("Escape");
    } else {
      for (const tab of ["Personal", "Users"]) {
        await dialog.getByRole("tab", { name: tab, exact: true }).click();
        await page.waitForTimeout(500);
        await shot(page, `${label}-${tab.replaceAll(" ", "-").toLowerCase()}`);
      }
    }
    check(
      `${label}: the preview reached no server (/api/v1, /api/auth, /mcp)`,
      network.length === 0,
      network.join(", "),
    );
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    await page.context().close();
  }
}

// ── Managed mode mocks ────────────────────────────────────────────────────────────────────

/**
 * Home's Needs you rows (`NeedsRow`, docs/managed-platform-contract.md, DG-488): one mention on
 * the newest fixture diagram, by a colleague.
 */
function homeNeeds(data) {
  return [
    {
      id: "mention:7e5a1c44-2b1f-4c55-9a3e-0d6c1b2a3f40",
      kind: "mention",
      actor: {
        id: "4f0b2a10-8c3d-4e5f-9a6b-7c8d9e0f1a2b",
        displayName: "Alice Example",
      },
      count: 1,
      createdAt: "2026-10-06T08:30:00.000Z",
      excerpt: "Can you check the retry edge?",
      document: { documentId: data.docs[0].id, title: data.docs[0].title },
    },
  ];
}

/** Home's Since your last visit rows (`SinceRow`, DG-488): a colleague shared a diagram. */
function homeSince(data) {
  // A scenario with fewer documents has no shared one to name.
  if (!data.docs[2]) return [];
  return [
    {
      kind: "document-shared",
      actor: {
        id: "4f0b2a10-8c3d-4e5f-9a6b-7c8d9e0f1a2b",
        displayName: "Alice Example",
      },
      target: {
        type: "document",
        id: data.docs[2].id,
        title: data.docs[2].title,
      },
      count: 1,
      at: "2026-10-06T08:00:00.000Z",
    },
  ];
}

/**
 * Home's Your published work rows (`PublishedWorkRow`, DG-495, `GET /api/v1/me/published`), in
 * three fixtures a test seeds as `data.published`: `three` (all figures), `zeros` (a zero figure
 * is left out of a row's line, all zeros leaves the title alone) and `empty` (no block). With no
 * seed the person has no publication, so other blocks' pages are unchanged.
 */
function homePublished(data, fixture) {
  const row = (doc, figures) => ({
    documentId: doc.id,
    title: doc.title,
    kind: "diagram",
    views30d: 0,
    mcpReads30d: 0,
    openComments: 0,
    usedIn: 0,
    ...figures,
  });
  if (fixture === "three")
    return [
      row(data.docs[0], { views30d: 112, openComments: 2, usedIn: 3 }),
      row(data.docs[1], {
        views30d: 40,
        mcpReads30d: 6,
        openComments: 1,
        usedIn: 1,
      }),
      row(data.docs[2], { views30d: 7, openComments: 4, usedIn: 2 }),
    ];
  if (fixture === "zeros")
    return [
      row(data.docs[0], { views30d: 0, openComments: 2, usedIn: 3 }),
      row(data.docs[1], { views30d: 40, openComments: 0, usedIn: 0 }),
      row(data.docs[2], {}),
    ];
  return [];
}

/** A recent row's `place` as the server computes it (`visibleFolderPath`). */
function recentPlace(data, folderId) {
  const names = [];
  for (
    let at = data.folders.find((f) => f.id === folderId);
    at;
    at = data.folders.find((f) => f.id === at.parentId)
  )
    names.unshift(at.name);
  return names.join("/");
}

/** The display name of a colleague's document's owner, from the folder that holds it. */
function ownerName(data, doc) {
  return (
    data.folders.find((f) => f.id === doc.folderId)?.ownerDisplay ?? "Colleague"
  );
}

function fixtures({ admin = false, keys = "two", lastAdmin = false } = {}) {
  const session = {
    ...managedSession(),
    deploymentRole: admin ? "platform-administrator" : "employee",
  };
  assert.equal(managedValidator("Session")(session), true);
  const root = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const sub = folder({
    name: "Architecture",
    parentId: root.id,
    ownerIds: [SUBJECT],
  });
  const team = folder({ name: "Team Platform", ownerIds: [SUBJECT] });
  // A colleague's Personal root as the server provisions it: restricted, named "Personal".
  const colleague = folder({
    name: "Personal",
    accessMode: "restricted",
    ownerIds: [OTHER],
    ownerDisplay: "Alice Example",
  });
  // A subfolder of another colleague's Personal area, shared on its own: its parent is not
  // readable, so GET /api/v1/shared reports it with `parentId: null`, like a root.
  const colleagueSub = folder({
    name: "Deployment designs",
    ownerIds: [OTHER],
    ownerDisplay: "Bea Author",
  });
  const folders = [root, sub, team, colleague, colleagueSub];
  const docs = [
    documentBody({
      folderId: root.id,
      title: "Payments landscape",
      visibility: "private",
    }),
    documentBody({
      folderId: team.id,
      title: "Checkout flow",
      visibility: "shared",
    }),
    documentBody({
      folderId: colleague.id,
      title: "Alice’s sketch",
      visibility: "shared",
      ownerId: OTHER,
    }),
  ];
  const revisions = Object.fromEntries(
    docs.map((doc) => [
      doc.headRevisionId,
      revision({
        id: doc.headRevisionId,
        documentId: doc.id,
        yaml: `diagram: "1"\ntitle: ${JSON.stringify(doc.title)}\nnodes:\n  - id: api\n    type: service\n    label: Payments API\n  - id: db\n    type: datastore\n    label: Ledger\nflows:\n  - from: api\n    to: db\n`,
      }),
    ]),
  );
  for (const body of folders)
    assert.equal(managedValidator("Folder")(body), true, "Folder");
  for (const body of docs)
    assert.equal(managedValidator("Document")(body), true, "Document");
  const grants = {
    [team.id]: [
      grant(
        { role: "folder-owner" },
        { subjectId: SUBJECT, displayName: "Dana Example" },
      ),
      grant({ role: "contributor" }, { displayName: "Priya Raman" }),
      grant(
        { role: "reader" },
        { type: "group", subjectId: null, displayName: "Platform engineering" },
      ),
    ],
    [root.id]: [
      grant(
        { role: "folder-owner" },
        { subjectId: SUBJECT, displayName: "Dana Example" },
      ),
    ],
    [sub.id]: [
      grant(
        { role: "folder-owner" },
        { subjectId: SUBJECT, displayName: "Dana Example" },
      ),
    ],
  };
  const keyList =
    keys === "five"
      ? Array.from({ length: 5 }, (_, n) => apiKey({ name: `Key ${n + 1}` }))
      : [
          apiKey({
            name: "Claude Code on my laptop",
            lastUsedAt: "2026-10-04T07:12:00Z",
          }),
          apiKey({
            name: "Build agent",
            expiresAt: null,
            prefix: "atlas_q9w8e7",
          }),
          apiKey({
            name: "Old experiment",
            status: "expired",
            expiresAt: "2026-09-01T00:00:00Z",
          }),
        ];
  for (const key of keyList) assert.equal(shapeValidator("ApiKey")(key), true);
  const users = [
    adminUser({
      id: SUBJECT,
      displayName: "Dana Example",
      administrator: { group: !lastAdmin, atlas: lastAdmin },
      activeSessions: 2,
      activeApiKeys: 2,
    }),
    adminUser({
      displayName: "Priya Raman",
      administrator: { group: false, atlas: !lastAdmin },
      activeApiKeys: 1,
    }),
    adminUser({
      displayName: "Jonas Berg",
      status: "suspended",
      eligibility: "ineligible",
      suspendedAt: "2026-10-01T16:00:00Z",
      activeSessions: 0,
    }),
    adminUser({
      displayName: "Ana Ruiz",
      lastSignInAt: null,
      activeSessions: 0,
    }),
    adminUser({ displayName: "Lee Chen", eligibility: "unknown" }),
    // Sorts with "E" in a locale-aware order.
    adminUser({ displayName: "Émile Durand", activeSessions: 0 }),
    // Holds the Atlas administrator grant while suspended: not a current administrator.
    adminUser({
      displayName: "Kim Novak",
      status: "suspended",
      suspendedAt: "2026-10-03T09:00:00Z",
      administrator: { group: false, atlas: true },
      activeSessions: 0,
    }),
  ];
  for (const user of users)
    assert.equal(shapeValidator("AdminUser")(user), true);
  const orphans = [
    orphanedFolder({
      name: "Payments platform",
      formerOwners: [{ displayName: "Jonas Berg" }],
    }),
    orphanedFolder({
      name: "Data lake",
      formerOwners: [
        { displayName: "Jonas Berg" },
        { displayName: "Mark Olsen" },
      ],
      etag: '"folder-77"',
    }),
  ];
  for (const body of orphans)
    assert.equal(shapeValidator("OrphanedFolder")(body), true);
  // The company directory behind the name search: Priya already has access to Team
  // Platform; two people share a name.
  const directory = [
    {
      type: "user",
      tenantId: TENANT,
      objectId: grants[team.id][1].principal.objectId,
      displayName: "Priya Raman",
      subjectId: grants[team.id][1].principal.subjectId,
    },
    {
      type: "user",
      tenantId: TENANT,
      objectId: uuid(),
      displayName: "Priyanka Shah",
      subjectId: null,
    },
    {
      type: "user",
      tenantId: TENANT,
      objectId: uuid(),
      displayName: "Alex Kim",
      subjectId: null,
    },
    {
      type: "user",
      tenantId: TENANT,
      objectId: uuid(),
      displayName: "Alex Kim",
      subjectId: uuid(),
    },
  ];
  assert.equal(managedValidator("PrincipalPage")(pageOf(directory)), true);
  return {
    session,
    root,
    sub,
    team,
    colleague,
    colleagueSub,
    directory,
    folders,
    docs,
    revisions,
    grants,
    keyList,
    users,
    orphans,
  };
}

const json = (status, body, headers = {}) => ({
  status,
  contentType: "application/json",
  headers: { "Cache-Control": "no-store", ...headers },
  body: body === undefined ? "" : JSON.stringify(body),
});
const fail = (status, code) =>
  json(status, { error: "Refused.", code, requestId: "req-verify" });
/** folder-services `auditText`: a recovery reason or ticket refuses code points below 32 and DEL. */
const auditText = (value) =>
  typeof value === "string" &&
  ![...value].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127);

/** The skills list a hosted server answers (DG-333), checked against the contract. */
const MCP_SKILLS = {
  version: "4.9.0",
  build: "2026.11.24",
  skills: ["atlas", "atlas-diagrams"].map((name) => ({
    name,
    description: `Use the ${name} skill to work in Atlas over MCP.`,
    fileName: `${name}-4.9.0.zip`,
    bytes: 2048,
  })),
  bundle: { fileName: "atlas-skills-4.9.0.zip", bytes: 4096 },
};

async function mockManaged(page, data, { keysMounted = true } = {}) {
  const log = { local: [], v1: [], commands: [] };
  const etags = new Map(data.folders.map((f, n) => [f.id, `"f-${n + 1}"`]));
  const userEtag = (user) => `"u-${user.version}"`;
  /**
   * A test may hold one administration command open (`data.hold[name]`, a promise it settles)
   * and make its next answer a refusal (`data.refuse[name] = [status, code]`). Names: `suspend`,
   * `signOut`, `recovery`.
   */
  const intercept = async (name) => {
    const hold = data.hold?.[name];
    if (hold) {
      data.hold[name] = null;
      await hold;
    }
    const refusal = data.refuse?.[name];
    if (!refusal) return null;
    data.refuse[name] = null;
    return fail(...refusal);
  };
  // The hosted server serves the catalog (`/api/catalog/*`) and the component lifecycle
  // (`/api/workspace/components/*`) itself; the rest of these prefixes is local mode only. The
  // fixtures carry no catalog or components, so every one answers 404 here.
  await page.route(
    /\/api\/(workspace|catalog|components)(\/|\?|$)/,
    (route) => {
      const { pathname } = new URL(route.request().url());
      if (!/^\/api\/(catalog|workspace\/components)(\/|$)/.test(pathname))
        log.local.push(route.request().url());
      return route.fulfill(fail(404, "not-found"));
    },
  );
  await page.route(/\/api\/session$/, (route) =>
    route.fulfill(json(200, data.session)),
  );
  await page.route(/\/api\/auth\/csrf$/, (route) =>
    route.fulfill(json(200, { token: CSRF })),
  );
  await page.route(/\/api\/v1\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    log.v1.push(`${method} ${path}${url.search}`);
    const headers = request.headers();
    if (method !== "GET") {
      log.commands.push({
        method,
        path,
        ifMatch: headers["if-match"] ?? null,
        csrf: headers["x-csrf-token"] ?? null,
        body: request.postData(),
      });
      if (headers["x-csrf-token"] !== CSRF)
        return route.fulfill(fail(403, "csrf-invalid"));
    }
    let m;
    if (method === "GET" && path === "/api/v1/personal") {
      const children = data.folders.filter((f) => f.parentId === data.root.id);
      return route.fulfill(
        json(200, personalArea(data.root, children), {
          ETag: etags.get(data.root.id),
        }),
      );
    }
    if (method === "GET" && path === "/api/v1/shared")
      return route.fulfill(
        json(200, pageOf([data.team, data.colleague, data.colleagueSub])),
      );
    // The caller's own arrangement folders in Shared with me: none in these fixtures.
    if (method === "GET" && path === "/api/v1/shared/folders") {
      const body = { items: [] };
      assert.equal(managedValidator("SharedArrangementFolderList")(body), true);
      return route.fulfill(json(200, body));
    }
    // The published library (`listLibrary`), which a folder's tree reads beside its drafts:
    // nothing is published in these fixtures; a folder the caller cannot read is 404.
    if (method === "GET" && path === "/api/v1/library") {
      const folderId = url.searchParams.get("folderId");
      if (folderId && !data.folders.some((f) => f.id === folderId))
        return route.fulfill(fail(404, "not-found"));
      const body = pageOf([]);
      assert.equal(managedValidator("PublishedDocumentPage")(body), true);
      return route.fulfill(json(200, body));
    }
    if (method === "GET" && path === "/api/v1/folders")
      return route.fulfill(json(200, pageOf(data.folders)));
    if (
      (m = path.match(/^\/api\/v1\/folders\/([0-9a-f-]{36})$/)) &&
      method === "GET"
    ) {
      const found = data.folders.find((f) => f.id === m[1]);
      return found
        ? route.fulfill(json(200, found, { ETag: etags.get(found.id) }))
        : route.fulfill(fail(404, "not-found"));
    }
    if (
      (m = path.match(/^\/api\/v1\/folders\/([0-9a-f-]{36})\/grants$/)) &&
      method === "GET"
    ) {
      const found = data.folders.find((f) => f.id === m[1]);
      if (!found || !found.ownerIds.includes(SUBJECT))
        return route.fulfill(fail(404, "not-found"));
      return route.fulfill(
        json(200, pageOf(data.grants[found.id] ?? []), {
          ETag: etags.get(found.id),
        }),
      );
    }
    // DG-132: Done first asks whether the save locks anyone out of diagrams; here it never does.
    if (
      (m = path.match(
        /^\/api\/v1\/folders\/([0-9a-f-]{36})\/grants\/preview$/,
      )) &&
      method === "POST"
    )
      return route.fulfill(json(200, { locksOutDiagramUsers: false }));
    if (
      (m = path.match(/^\/api\/v1\/folders\/([0-9a-f-]{36})\/grants$/)) &&
      method === "PUT"
    ) {
      const found = data.folders.find((f) => f.id === m[1]);
      if (!found || !found.ownerIds.includes(SUBJECT))
        return route.fulfill(fail(404, "not-found"));
      if (headers["if-match"] !== etags.get(found.id))
        return route.fulfill(fail(412, "precondition-failed"));
      const body = JSON.parse(request.postData());
      const validate = managedValidator("SetGrants");
      assert.equal(validate(body), true, JSON.stringify(validate.errors));
      data.savedGrants = body;
      etags.set(found.id, `"f-saved-${log.commands.length}"`);
      return route.fulfill(json(200, found, { ETag: etags.get(found.id) }));
    }
    // Principal search (`searchPrincipals`): `data.search` picks how the server answers.
    if (
      (m = path.match(/^\/api\/v1\/folders\/([0-9a-f-]{36})\/principals$/)) &&
      method === "GET"
    ) {
      const mode = data.search ?? "mounted";
      // A 401 means the session ended (DG-278, `src/managed/session-end.ts`). The search ships in
      // the same image as the app, so a hosted server never lacks the route behind a 401.
      if (mode === "signed-out")
        return route.fulfill(fail(401, "authentication-required"));
      if (mode === "method-not-allowed")
        return route.fulfill(fail(405, "method-not-allowed"));
      if (mode === "not-found") return route.fulfill(fail(404, "not-found"));
      if (mode === "no-directory")
        return route.fulfill(fail(503, "service-unavailable"));
      const found = data.folders.find((f) => f.id === m[1]);
      if (!found || !found.ownerIds.includes(SUBJECT))
        return route.fulfill(fail(404, "not-found"));
      if (data.searchBusy) {
        data.searchBusy = false;
        return route.fulfill(fail(429, "capacity-exceeded"));
      }
      const query = url.searchParams.get("query") ?? "";
      const limit = Number(url.searchParams.get("limit"));
      const items = (data.directory ?? [])
        .filter(
          (p) =>
            p.type === (url.searchParams.get("type") ?? p.type) &&
            p.displayName.toLowerCase().includes(query.toLowerCase()),
        )
        .slice(0, limit);
      const body = pageOf(items);
      assert.equal(managedValidator("PrincipalPage")(body), true);
      return route.fulfill(json(200, body));
    }
    if (method === "POST" && path === "/api/v1/folders") {
      const body = JSON.parse(request.postData());
      const validate = managedValidator("CreateFolder");
      assert.equal(validate(body), true, JSON.stringify(validate.errors));
      (data.createdFolders ??= []).push(body);
      const parent = data.folders.find((f) => f.id === body.parentId);
      if (!parent || !parent.ownerIds.includes(SUBJECT))
        return route.fulfill(fail(404, "not-found"));
      const inPersonal = (id) => {
        for (let f = data.folders.find((x) => x.id === id); f;)
          if (f.id === data.root.id) return true;
          else f = data.folders.find((x) => x.id === f.parentId);
        return false;
      };
      // Like the server: owners may be left out only inside the caller's Personal tree, and
      // every owner holds the matching folder-owner grant.
      if (!body.owners && !inPersonal(parent.id))
        return route.fulfill(fail(400, "invalid-request"));
      if (
        body.owners &&
        !body.owners.every((o) =>
          body.grants.some(
            (g) =>
              g.role === "folder-owner" &&
              g.principal.objectId === o.objectId &&
              g.principal.tenantId === o.tenantId,
          ),
        )
      )
        return route.fulfill(fail(400, "invalid-request"));
      const created = folder({
        name: body.name,
        parentId: parent.id,
        accessMode: body.accessMode,
        ownerIds: [SUBJECT],
      });
      data.folders.push(created);
      etags.set(created.id, `"f-new-${data.folders.length}"`);
      data.grants[created.id] = [
        grant(
          { role: "folder-owner" },
          { subjectId: SUBJECT, displayName: "Dana Example" },
        ),
      ];
      return route.fulfill(json(201, created));
    }
    // Folder delete: `data.folderDelete` picks how the server answers. GitHub #16: the folder
    // goes to Trash with what is inside; a folder holding a document stands for one the server
    // refuses, with its sentence naming what blocks it.
    if (
      (m = path.match(/^\/api\/v1\/folders\/([0-9a-f-]{36})$/)) &&
      method === "DELETE"
    ) {
      const mode = data.folderDelete ?? "mounted";
      // A 401 means the session ended (DG-278, `src/managed/session-end.ts`), never a missing
      // route: the delete ships in the same image as the app.
      if (mode === "signed-out")
        return route.fulfill(fail(401, "authentication-required"));
      if (mode === "no-route")
        return route.fulfill({
          status: 404,
          contentType: "text/plain",
          body: "Not Found",
        });
      if (mode === "method-not-allowed")
        return route.fulfill(fail(405, "method-not-allowed"));
      const found = data.folders.find((f) => f.id === m[1]);
      if (!found || !found.ownerIds.includes(SUBJECT))
        return route.fulfill(fail(404, "not-found"));
      if (mode === "stale" || headers["if-match"] !== etags.get(found.id))
        return route.fulfill(fail(412, "precondition-failed"));
      if (
        data.folders.some((f) => f.parentId === found.id) ||
        data.docs.some((d) => d.folderId === found.id)
      )
        return route.fulfill(
          json(409, {
            error: `Atlas can't move “${found.name}” to the Trash: it holds 1 private document of someone else.`,
            code: "conflict",
            requestId: "req-verify",
          }),
        );
      data.folders = data.folders.filter((f) => f.id !== found.id);
      return route.fulfill({ status: 204, body: "" });
    }
    // DG-487: the server keeps the recent list. A visit records the opening; the read answers
    // newest first (`data.recent` holds ids, newest first, and a test may seed it).
    if (
      method === "POST" &&
      (m = path.match(/^\/api\/v1\/documents\/([0-9a-f-]{36})\/visit$/))
    ) {
      data.recent = [m[1], ...(data.recent ?? []).filter((id) => id !== m[1])];
      return route.fulfill(json(200, { first: false, changes: [] }));
    }
    if (method === "GET" && path === "/api/v1/me/recent") {
      const items = (data.recent ?? [])
        .map((id) => data.docs.find((d) => d.id === id))
        .filter(Boolean)
        .map((d, n) => ({
          documentId: d.id,
          kind: d.kind,
          title: d.title,
          folderId: d.folderId,
          // The server's `visibleFolderPath`: folder names root first, joined with "/", and
          // the person's own Personal root as "Personal". A colleague's document names its owner.
          place: recentPlace(data, d.folderId),
          lastAction: "opened",
          at: new Date(Date.UTC(2026, 9, 6, 9) - n * 3600000).toISOString(),
          unseen: false,
          unpublishedChanges: false,
          // DG-492: a test may seed `data.changedSince` (ids republished since the read).
          changedSinceVisit: (data.changedSince ?? []).includes(d.id),
          ...(d.ownerId && d.ownerId !== SUBJECT
            ? { owner: { id: d.ownerId, displayName: ownerName(data, d) } }
            : {}),
        }));
      return route.fulfill(json(200, pageOf(items)));
    }
    // DG-492: the product listing read by the reader's Products row. A test may seed
    // `data.products` (the tree); a server without products answers an empty tree.
    if (method === "GET" && path === "/api/v1/products")
      return route.fulfill(json(200, { tree: data.products ?? [] }));
    // DG-488: what still waits on the caller and what changed since their mark, read by Home's
    // Needs you and Since your last visit (DG-489). A test may seed `data.needs` and `data.since`.
    if (method === "GET" && path === "/api/v1/me/needs") {
      const items = data.needs ?? homeNeeds(data);
      return route.fulfill(json(200, { items, total: items.length }));
    }
    // DG-493: the caller's pins, read by Home's Pinned row and the menus' Pin to Home entry. A
    // test may seed `data.pins` (rows as the route answers them); a PUT replaces them.
    if (path === "/api/v1/me/pins" && (method === "GET" || method === "PUT")) {
      if (method === "PUT") {
        const body = JSON.parse(request.postData() ?? "{}");
        const known = new Map((data.pins ?? []).map((pin) => [pin.id, pin]));
        data.pins = (body.items ?? []).map(
          (ref) =>
            known.get(ref.id) ?? {
              type: ref.type,
              id: ref.id,
              title: ref.type === "folder" ? "Folder" : "Document",
              kind: ref.type === "folder" ? "folder" : "diagram",
              place: "Personal",
            },
        );
      }
      return route.fulfill(json(200, { items: data.pins ?? [] }));
    }
    if (method === "GET" && path === "/api/v1/me/since") {
      const items = data.since ?? homeSince(data);
      return route.fulfill(
        json(200, {
          items,
          since: "2026-10-05T09:00:00.000Z",
          total: items.length,
        }),
      );
    }
    // DG-495: Your published work. A test seeds `data.published` as "three", "zeros" or "empty"
    // (default: empty), or as its own rows.
    if (method === "GET" && path === "/api/v1/me/published") {
      const seed = data.published ?? "empty";
      const items = typeof seed === "string" ? homePublished(data, seed) : seed;
      const limit = Number(url.searchParams.get("limit") ?? 3);
      return route.fulfill(json(200, { items: items.slice(0, limit) }));
    }
    if (method === "POST" && path === "/api/v1/me/home/seen")
      return route.fulfill({ status: 204, body: "" });
    // DG-494: the featured publications and the announcement marked for Home. A test may seed
    // `data.homeFeatured` (items in the listing's shape, with optional `summary` and `views30d`)
    // and `data.homeAnnouncement` (`{ id, text, subject, blocks }`); the default is none of either.
    // A dismissal is remembered in `data.homeDismissed` and the read then answers none.
    if (method === "GET" && path === "/api/v1/home/featured")
      return route.fulfill(
        json(200, { items: (data.homeFeatured ?? []).slice(0, 2) }),
      );
    if (method === "GET" && path === "/api/v1/home/announcement") {
      const note = data.homeAnnouncement ?? null;
      const hidden = note && (data.homeDismissed ?? []).includes(note.id);
      return route.fulfill(json(200, { announcement: hidden ? null : note }));
    }
    const dismissal = /^\/api\/v1\/home\/announcement\/([^/]+)\/dismiss$/.exec(
      path,
    );
    if (method === "POST" && dismissal) {
      (data.homeDismissed ??= []).push(decodeURIComponent(dismissal[1]));
      return route.fulfill({ status: 204, body: "" });
    }
    // DG-491: the setup facts Home's Get set up reads. A test may seed `data.setup`; the default
    // is a finished list, so a Home fixture that does not care shows no list. The new user's
    // side column also lists shared documents and projects: none unless a test seeds them.
    const setupFacts = () =>
      data.setup ?? {
        signedIn: true,
        hasKey: true,
        ownsAsset: true,
        follows: true,
        hidden: false,
      };
    if (method === "GET" && path === "/api/v1/me/setup")
      return route.fulfill(json(200, setupFacts()));
    if (method === "POST" && path === "/api/v1/me/setup/hide") {
      data.setup = { ...setupFacts(), hidden: true };
      return route.fulfill({ status: 204, body: "" });
    }
    if (method === "GET" && path === "/api/v1/shared/documents")
      return route.fulfill(json(200, pageOf(data.sharedDocuments ?? [])));
    if (method === "GET" && path === "/api/v1/projects")
      return route.fulfill(json(200, pageOf(data.projects ?? [])));
    if (method === "GET" && path === "/api/v1/documents") {
      const folderId = url.searchParams.get("folderId");
      const view = url.searchParams.get("view");
      const items = data.docs.filter(
        (d) =>
          d.folderId === folderId &&
          (view === "mine"
            ? d.visibility === "private"
            : d.visibility === "shared"),
      );
      return route.fulfill(json(200, pageOf(items)));
    }
    if (
      (m = path.match(/^\/api\/v1\/documents\/([0-9a-f-]{36})$/)) &&
      method === "GET"
    ) {
      const doc = data.docs.find((d) => d.id === m[1]);
      return doc
        ? route.fulfill(json(200, doc, { ETag: `"d-${doc.version}"` }))
        : route.fulfill(fail(404, "not-found"));
    }
    if (
      (m = path.match(
        /^\/api\/v1\/documents\/([0-9a-f-]{36})\/revisions\/([0-9a-f-]{36})$/,
      )) &&
      method === "GET"
    ) {
      const rev = data.revisions[m[2]];
      return rev
        ? route.fulfill(json(200, rev))
        : route.fulfill(fail(404, "not-found"));
    }
    // API keys.
    if (
      path === "/api/v1/me/api-keys" ||
      path.startsWith("/api/v1/me/api-keys/")
    ) {
      if (!keysMounted) return route.fulfill(fail(404, "not-found"));
      if (method === "GET")
        return route.fulfill(json(200, { items: data.keyList, limit: 5 }));
      if (method === "POST") {
        const body = JSON.parse(request.postData());
        assert.equal(shapeValidator("CreateApiKeyRequest")(body), true);
        // A test may hold one create open (`data.holdCreate`, a promise it settles).
        const hold = data.holdCreate;
        data.holdCreate = null;
        if (hold) await hold;
        if (data.keyList.filter((k) => k.status === "active").length >= 5)
          return route.fulfill(fail(409, "conflict"));
        const key = apiKey({
          name: body.name,
          expiresAt: body.validity === "never" ? null : "2026-11-03T10:00:00Z",
          createdAt: "2026-10-04T10:00:00Z",
        });
        data.keyList = [key, ...data.keyList];
        return route.fulfill(json(201, { key, secret: SECRET }));
      }
      if (method === "DELETE") {
        const id = path.split("/").pop();
        data.keyList = data.keyList.filter((k) => k.id !== id);
        return route.fulfill({ status: 204, body: "" });
      }
    }
    // DG-333 "Served skill": the skills an MCP client installs.
    if (path === "/api/v1/mcp-skills" && method === "GET") {
      const validate = managedValidator("McpSkills");
      assert.equal(validate(MCP_SKILLS), true, JSON.stringify(validate.errors));
      return route.fulfill(json(200, MCP_SKILLS));
    }
    // Administration: a non-administrator gets 404 like an unknown path.
    if (
      path.startsWith("/api/v1/admin/") ||
      path.startsWith("/api/v1/recovery/")
    ) {
      if (data.session.deploymentRole !== "platform-administrator")
        return route.fulfill(fail(404, "not-found"));
      if (method === "GET" && path === "/api/v1/admin/users") {
        const status = url.searchParams.get("status") ?? "all";
        const items = data.users.filter(
          (u) => status === "all" || u.status === status,
        );
        return route.fulfill(json(200, pageOf(items)));
      }
      if (
        (m = path.match(
          /^\/api\/v1\/admin\/users\/([0-9a-f-]{36})(\/[a-z-]+)?$/,
        ))
      ) {
        const user = data.users.find((u) => u.id === m[1]);
        if (!user) return route.fulfill(fail(404, "not-found"));
        const action = m[2] ?? "";
        if (method === "GET" && action === "")
          return route.fulfill(json(200, user, { ETag: userEtag(user) }));
        const bump = (patch) => {
          Object.assign(user, patch, {
            version: String(Number(user.version) + 1),
          });
          return route.fulfill(json(200, user, { ETag: userEtag(user) }));
        };
        if (action === "/sign-out" && method === "POST") {
          const refused = await intercept("signOut");
          if (refused) return route.fulfill(refused);
          const result = {
            revokedSessions: user.activeSessions,
            revokedApiKeys: user.activeApiKeys,
          };
          Object.assign(user, { activeSessions: 0, activeApiKeys: 0 });
          return route.fulfill(json(200, result));
        }
        if (action === "/suspension" && method === "POST") {
          const refused = await intercept("suspend");
          if (refused) return route.fulfill(refused);
        }
        if (headers["if-match"] !== userEtag(user))
          return route.fulfill(fail(412, "precondition-failed"));
        if (action === "/suspension" && method === "POST") {
          if (user.id === SUBJECT) return route.fulfill(fail(409, "conflict"));
          // Like the administration service: one line, no control characters, else 400.
          if (
            !shapeValidator("SuspensionRequest")(JSON.parse(request.postData()))
          )
            return route.fulfill(fail(400, "invalid-request"));
          return bump({
            status: "suspended",
            suspendedAt: "2026-10-04T10:30:00Z",
            activeSessions: 0,
            activeApiKeys: 0,
          });
        }
        if (action === "/suspension" && method === "DELETE")
          return bump({ status: "active", suspendedAt: null });
        if (action === "/administrator" && method === "PUT") {
          const { granted } = JSON.parse(request.postData());
          // Like the server's `countAtlasAdministrators`: the other Atlas grants in effect (not
          // suspended, not last known ineligible); group membership is not counted.
          const others = data.users.filter(
            (u) =>
              u.id !== user.id &&
              u.administrator.atlas &&
              u.status === "active" &&
              u.eligibility !== "ineligible",
          );
          const groupConfigured = data.users.some((u) => u.administrator.group);
          if (
            !granted &&
            user.administrator.atlas &&
            !groupConfigured &&
            others.length === 0
          )
            return route.fulfill(fail(409, "conflict"));
          if (
            granted &&
            (user.status !== "active" || user.eligibility !== "eligible")
          )
            return route.fulfill(fail(409, "conflict"));
          return bump({
            administrator: { ...user.administrator, atlas: granted },
          });
        }
      }
      if (method === "GET" && path === "/api/v1/admin/orphaned-folders")
        return route.fulfill(json(200, pageOf(data.orphans)));
      if (
        (m = path.match(/^\/api\/v1\/recovery\/([0-9a-f-]{36})\/owner$/)) &&
        method === "POST"
      ) {
        const orphan = data.orphans.find((o) => o.id === m[1]);
        if (!orphan) return route.fulfill(fail(404, "not-found"));
        const refused = await intercept("recovery");
        if (refused) return route.fulfill(refused);
        if (headers["if-match"] !== orphan.etag)
          return route.fulfill(fail(412, "precondition-failed"));
        const body = JSON.parse(request.postData());
        assert.equal(managedValidator("RecoveryRequest")(body), true);
        if (!auditText(body.reason) || !auditText(body.ticketReference))
          return route.fulfill(fail(400, "invalid-request"));
        data.orphans = data.orphans.filter((o) => o.id !== orphan.id);
        return route.fulfill(
          json(
            201,
            recovery({
              resourceId: orphan.id,
              newOwnerId: body.newOwnerId,
              actorId: SUBJECT,
              reason: body.reason,
              ticketReference: body.ticketReference,
            }),
            { ETag: '"folder-99"' },
          ),
        );
      }
    }
    return route.fulfill(fail(404, "not-found"));
  });
  return log;
}

async function managedEmployee(browser) {
  const label = "managed-employee-desktop";
  const page = await newPage(browser, "desktop");
  const data = fixtures();
  const log = await mockManaged(page, data);
  await page.goto(`${base}/#home`);
  await expect(page.locator('[data-slot="managed-home"]')).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Welcome, Dana Example" }),
  ).toBeVisible();
  await page.waitForTimeout(1200);
  await shot(page, `${label}-home`);
  const toast = await page
    .getByText("Workspace style configuration", { exact: false })
    .count();
  check(`${label}: no workspace style toast`, toast === 0);
  check(
    `${label}: Home made no local-mode request`,
    log.local.length === 0,
    log.local.join(", "),
  );
  // DG-489: Home is the hero and one body of slots. The folders left Home with its Folders band;
  // they live in the sidebar, whose Shared with me labels are checked below.
  const home = page.locator('[data-slot="managed-home"]');
  await expect(home.locator('[data-slot="home-needs"]')).toBeVisible();
  await expect(home.locator('[data-slot="home-since-row"]')).toBeVisible();
  check(
    `${label}: Home shows the search, Needs you and Since your last visit, and no folder band`,
    (await home.locator('[data-slot="home-search"]').count()) === 1 &&
      (await home.getByRole("region", { name: "Needs you" }).count()) === 1 &&
      (await home
        .getByRole("region", { name: "Since your last visit" })
        .count()) === 1 &&
      (await home.getByRole("region", { name: "Personal" }).count()) === 0 &&
      (await home.getByRole("region", { name: "Shared with me" }).count()) ===
        0 &&
      (await home.locator("[data-managed-home-folder]").count()) === 0,
  );
  check(
    `${label}: Needs you lists the mention with its count`,
    (
      await home.locator('[data-slot="home-needs-count"]').innerText()
    ).trim() === "1" &&
      (await home
        .locator('[data-slot="home-needs"]')
        .getByText("Alice Example mentioned you")
        .count()) === 1,
  );
  // Shared with me (wave-2 review): a colleague's Personal root reads by its owner; a
  // separately shared subfolder of another colleague's Personal area by its own name, with
  // where it lives, in the sidebar.
  const flat = (text) => text.replace(/\s+/g, " ").trim();
  // The sidebar reads "Shared with me" (the area's tree button, as in every area).
  await openSidebar(page);
  check(
    `${label}: sidebar area is labelled "Shared with me"`,
    (await page.locator("#managed-area-shared").innerText()).trim() ===
      "Shared with me",
  );
  const sidebarRow = (folder) =>
    page.locator(`[data-managed-folder="${folder.id}"]`);
  const sidebarLabels = {
    root: flat(await sidebarRow(data.colleague).innerText()),
    sub: flat(await sidebarRow(data.colleagueSub).innerText()),
    // DG-153 (D1): the chevron carries "Expand …"; the name is its own button.
    subName: await page
      .locator(`[data-managed-folder-toggle="${data.colleagueSub.id}"]`)
      .getAttribute("aria-label"),
  };
  report.measurements.push({
    label: `${label} sidebar shared labels`,
    sidebarLabels,
  });
  check(
    `${label}: the sidebar names the root by its owner and the subfolder by its own name`,
    sidebarLabels.root === "Alice Example’s Personal" &&
      sidebarLabels.sub === "Deployment designs (in Bea Author’s Personal)" &&
      sidebarLabels.subName ===
        "Expand Deployment designs (in Bea Author’s Personal)" &&
      (await page
        .getByRole("button", {
          name: "Actions for folder Deployment designs",
          exact: true,
        })
        .count()) === 1,
    JSON.stringify(sidebarLabels),
  );
  await shot(page, `${label}-sidebar`);

  // A diagram row's menu offers Access…; the dialog explains and lists the folder's people.
  await page.getByRole("button", { name: /Expand Team Platform/ }).click();
  await page.waitForTimeout(400);
  const checkout = data.docs[1];
  await page.locator(`[data-managed-document="${checkout.id}"]`).hover();
  await page.getByRole("button", { name: "Actions for Checkout flow" }).click();
  await page.getByRole("menuitem", { name: "Access…" }).click();
  const access = page.getByRole("dialog", {
    name: "Access to “Checkout flow”",
  });
  await expect(access).toBeVisible();
  await expect(access.getByText("Platform engineering")).toBeVisible();
  await shot(page, `${label}-access-dialog-owner`);
  check(
    `${label}: Access… lists the folder's people for its owner`,
    (await access.getByText("Priya Raman").count()) === 1,
  );
  // One dialog (DG-134): the owner changes the folder's people right here.
  check(
    `${label}: Access… lets the folder's owner change its people in the same dialog`,
    (await access
      .getByRole("combobox", { name: "Find a colleague by name" })
      .isVisible()) &&
      (await access
        .getByRole("button", { name: "Done", exact: true })
        .isVisible()) &&
      (await page.getByRole("dialog").count()) === 1,
  );
  await shot(page, `${label}-share-from-access`);
  await page.keyboard.press("Escape");
  await expect(access).toBeHidden();

  // A colleague's folder: Access… explains who decides.
  await page
    .getByRole("button", {
      name: /Actions for folder Alice Example’s Personal/,
    })
    .click({ force: true });
  await page.getByRole("menuitem", { name: "Access…" }).click();
  const theirs = page.getByRole("dialog", {
    name: "Access to “Alice Example’s Personal”",
  });
  await expect(theirs).toBeVisible();
  await expect(
    theirs.getByText("Only the folder’s owners can see who has access", {
      exact: false,
    }),
  ).toBeVisible();
  await shot(page, `${label}-access-dialog-reader`);
  await page.keyboard.press("Escape");
  await expect(theirs).toBeHidden();

  // Move to…: its destination groups are named like the sidebar's areas.
  await page.locator(`[data-managed-document="${checkout.id}"]`).hover();
  await page.getByRole("button", { name: "Actions for Checkout flow" }).click();
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  const move = page.getByRole("dialog", { name: "Move “Checkout flow”" });
  await expect(move.locator("legend").first()).toBeVisible();
  const legends = await move
    .locator("legend")
    .evaluateAll((all) => all.map((legend) => legend.textContent.trim()));
  const areas = await page
    .locator("#managed-area-personal, #managed-area-shared")
    .evaluateAll((all) => all.map((heading) => heading.textContent.trim()));
  check(
    `${label}: Move destination groups read like the sidebar areas`,
    legends.join("|") === "Personal|Shared with me" &&
      areas.join("|") === legends.join("|"),
    `${legends.join("|")} / ${areas.join("|")}`,
  );
  await shot(page, `${label}-move-dialog`);
  await page.keyboard.press("Escape");
  await expect(move).toBeHidden();

  // The document's File menu (on its name in the top bar) offers Access… too, and the
  // document joins Continue.
  await page.goto(`${base}/#m/doc/${data.docs[0].id}`);
  await expect(page.locator('[data-slot="managed-document"]')).toBeVisible();
  await page
    .locator('[data-slot="diagram-toolbar"] [data-slot="document-file-menu"]')
    .click();
  await page.getByRole("menuitem", { name: "Access…" }).click();
  const docAccess = page.getByRole("dialog", {
    name: "Access to “Payments landscape”",
  });
  await expect(
    docAccess.getByText("private draft", { exact: false }),
  ).toBeVisible();
  await shot(page, `${label}-document-access`);
  await page.keyboard.press("Escape");
  // Back on Home (in-app navigation): the diagram just opened leads Continue, and the
  // hero keeps the welcome's drawing, never a document (owner request 2026-10-17).
  await page.evaluate(() => {
    window.location.hash = "#home";
  });
  const recentList = page.locator('[data-slot="home-continue"]');
  await expect(
    recentList.locator(`[data-managed-home-document="${data.docs[0].id}"]`),
  ).toBeVisible();
  check(
    `${label}: Continue lists the diagram just opened`,
    (await recentList.getByText("Payments landscape").count()) === 1,
  );
  check(
    `${label}: the Home hero shows the welcome's drawing, not the diagram`,
    (await page
      .locator(
        '[data-slot="home-hero-illustration"] [data-slot="sign-in-drawing"]',
      )
      .count()) === 1 &&
      (await page
        .locator('[data-slot="home-hero"] [data-managed-home-document]')
        .count()) === 0,
  );
  await shot(page, `${label}-home-hero`);
  // A reload keeps it: the server keeps the list (DG-487), so the title comes from the server's
  // recent read and the browser stores nothing of it.
  await page.reload();
  await expect(
    page.locator('[data-slot="home-continue"]').getByText("Payments landscape"),
  ).toBeVisible();
  const storedRecents = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) =>
      key.startsWith("atlas.managed.recent."),
    ),
  );
  check(
    `${label}: the browser stores no recent list; the server's read lists the diagram`,
    storedRecents.length === 0 &&
      log.v1.some((r) => r.includes("/api/v1/me/recent")),
    JSON.stringify([storedRecents, log.v1.slice(-5)]),
  );
  check(
    `${label}: Home made no local-mode request after a diagram was opened`,
    log.local.length === 0,
    log.local.join(", "),
  );

  // Settings: no Administration; Personal has the API keys.
  const dialog = await openSettings(page, ACCOUNT_ROW);
  const { names } = await measureTabs(page, dialog, label);
  check(
    `${label}: no Administration for an employee`,
    names.join("|") ===
      "Personal|Activity|MCP connection|Access|Shortcuts|About Atlas",
    names.join("|"),
  );
  await dialog.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(dialog.getByText("2 of 5 active keys")).toBeVisible();
  await shot(page, `${label}-api-keys`);
  // Create a key that never expires: risk note, secret once, copy, not stored.
  await dialog.getByRole("button", { name: "Create key…" }).click();
  const create = page.getByRole("dialog", { name: "Create an API key" });
  await create.getByLabel("Name").fill("Cursor at home");
  await create.getByRole("combobox", { name: "Valid for" }).click();
  await page.getByRole("option", { name: "No expiry" }).click();
  await expect(
    create.getByText("A key without expiry keeps working", { exact: false }),
  ).toBeVisible();
  await shot(page, `${label}-create-key-no-expiry`);
  // While the create is out nothing dismisses the dialog: its answer carries the only copy
  // of the secret.
  let release;
  data.holdCreate = new Promise((resolve) => (release = resolve));
  await create.getByRole("button", { name: "Create key" }).click();
  await expect(create.getByRole("button", { name: "Creating…" })).toBeVisible();
  check(
    `${label}: Cancel is disabled while the create is out`,
    await create.getByRole("button", { name: "Cancel" }).isDisabled(),
  );
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 8);
  await create.getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForTimeout(300);
  check(
    `${label}: Escape, a click outside and Close leave a pending create open`,
    (await create.isVisible()) &&
      (await create.getByRole("button", { name: "Creating…" }).isVisible()),
  );
  await shot(page, `${label}-create-key-pending`);
  release();
  const secretDialog = page.getByRole("dialog", {
    name: "Copy your new API key",
  });
  await expect(
    secretDialog.getByText("You won’t see this key again."),
  ).toBeVisible();
  // A stray Escape or click outside does not throw the one-time secret away.
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 8);
  await page.waitForTimeout(300);
  check(
    `${label}: Escape and a click outside keep the one-time secret open`,
    await secretDialog.isVisible(),
  );
  const shown = await secretDialog
    .locator('[data-slot="api-key-secret-value"]')
    .inputValue();
  check(`${label}: the secret is shown once after creation`, shown === SECRET);
  await secretDialog.getByRole("button", { name: "Copy key" }).click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check(`${label}: Copy key puts the secret on the clipboard`, clip === SECRET);
  await shot(page, `${label}-secret-once`);
  const stored = await page.evaluate((secret) => {
    const all = [];
    for (const area of [localStorage, sessionStorage])
      for (let i = 0; i < area.length; i += 1)
        all.push(area.getItem(area.key(i)) ?? "");
    return all.some((value) => value.includes(secret.slice(12)));
  }, SECRET);
  check(`${label}: the secret is in no storage`, !stored);
  const post = log.commands.find(
    (c) => c.method === "POST" && c.path === "/api/v1/me/api-keys",
  );
  check(
    `${label}: create sent name and validity "never" with CSRF`,
    post && JSON.parse(post.body).validity === "never" && post.csrf === CSRF,
  );
  await secretDialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog.getByText("3 of 5 active keys")).toBeVisible();
  check(
    `${label}: after Done the secret is gone from the page`,
    (await page.locator('[data-slot="api-key-secret-value"]').count()) === 0,
  );
  // Reopened, Create starts on an empty form, never on the old secret.
  await dialog.getByRole("button", { name: "Create key…" }).click();
  const reopened = page.getByRole("dialog", { name: "Create an API key" });
  await expect(reopened).toBeVisible();
  check(
    `${label}: reopening Create shows an empty form, not the old secret`,
    (await reopened.getByLabel("Name").inputValue()) === "" &&
      (await page.locator('[data-slot="api-key-secret-value"]').count()) === 0,
  );
  await page.keyboard.press("Escape");
  await expect(reopened).toBeHidden();
  check(`${label}: Escape still closes the idle create form`, true);
  // Revoke.
  await dialog.getByRole("button", { name: "Revoke Build agent" }).click();
  const confirm = page.getByRole("alertdialog", {
    name: "Revoke “Build agent”?",
  });
  await confirm.getByRole("button", { name: "Revoke key" }).click();
  await expect(dialog.getByText("2 of 5 active keys")).toBeVisible();
  check(
    `${label}: revoking removes the key`,
    (await dialog.getByText("Build agent").count()) === 0,
  );
  await shot(page, `${label}-after-revoke`);
  // MCP connection: hosted endpoint and a key.
  await dialog
    .getByRole("tab", { name: "MCP connection", exact: true })
    .click();
  await expect(dialog.getByText(`${base}/mcp`, { exact: true })).toBeVisible();
  check(
    `${label}: hosted MCP shows the endpoint and the bearer header`,
    (await dialog
      .getByText("Authorization: Bearer <your-api-key>", { exact: true })
      .count()) === 1,
  );
  // docs/managed-mcp.md "Client setup": a Claude Code command and a JSON configuration, each
  // with the placeholder; the key created above appears nowhere in this tab.
  const mcpPane = dialog.locator('[data-slot="hosted-mcp"]');
  const claudeCode = flat(
    await mcpPane.locator('[data-slot="hosted-mcp-claude-code"]').innerText(),
  );
  check(
    `${label}: the Claude Code command adds the endpoint with the bearer header`,
    claudeCode.includes(
      `claude mcp add --transport http atlas ${base}/mcp --header "Authorization: Bearer <your-api-key>"`,
    ),
    claudeCode,
  );
  await mcpPane
    .getByRole("button", { name: "Copy JSON configuration" })
    .click();
  const copiedConfig = await page.evaluate(() =>
    navigator.clipboard.readText(),
  );
  let parsedConfig = null;
  try {
    parsedConfig = JSON.parse(copiedConfig);
  } catch {
    /* reported below */
  }
  check(
    `${label}: Copy JSON configuration copies an mcpServers entry with the placeholder`,
    parsedConfig?.mcpServers?.atlas?.type === "http" &&
      parsedConfig.mcpServers.atlas.url === `${base}/mcp` &&
      parsedConfig.mcpServers.atlas.headers?.Authorization ===
        "Bearer <your-api-key>",
    copiedConfig,
  );
  const mcpMarkup = await mcpPane.evaluate((node) => node.outerHTML);
  check(
    `${label}: no API key secret anywhere in the MCP connection tab`,
    !mcpMarkup.includes(SECRET) &&
      !mcpMarkup.includes(SECRET.slice(6, 40)) &&
      !/atlas_[A-Za-z0-9_-]{64}/.test(mcpMarkup),
  );
  // Claude Desktop's own file refuses a remote server (owner report of 2026-10-07): its
  // config starts the mcp-remote bridge, with the header value in `env`.
  await mcpPane
    .getByRole("button", { name: "Copy Claude Desktop config" })
    .click();
  const copiedDesktop = await page.evaluate(() =>
    navigator.clipboard.readText(),
  );
  let desktopEntry = null;
  try {
    desktopEntry = JSON.parse(copiedDesktop)?.mcpServers?.atlas ?? null;
  } catch {
    /* reported below */
  }
  check(
    `${label}: Copy Claude Desktop config copies an mcp-remote entry with the placeholder`,
    desktopEntry?.command === "npx" &&
      desktopEntry.type === undefined &&
      desktopEntry.url === undefined &&
      JSON.stringify(desktopEntry.args) ===
        JSON.stringify([
          "-y",
          "mcp-remote",
          `${base}/mcp`,
          "--header",
          "Authorization:${AUTH_HEADER}",
        ]) &&
      desktopEntry.env?.AUTH_HEADER === "Bearer <your-api-key>",
    copiedDesktop,
  );
  const skills = mcpPane.locator('[data-slot="hosted-mcp-skills"]');
  await expect(
    skills.locator('[data-slot="hosted-mcp-skills-version"]'),
  ).toHaveText("Version 4.9.0, build 2026.11.24");
  const skillRows = await skills
    .locator("[data-mcp-skill]")
    .evaluateAll((rows) => rows.map((row) => row.dataset.mcpSkill));
  // Owner decision 2026-11-24 ("One button for all"): one download for every skill.
  const skillButtons = await skills.getByRole("button").count();
  const downloadAll = await skills
    .getByRole("button", { name: "Download all" })
    .count();
  check(
    `${label}: the MCP tab lists the Atlas skills with the version and one download button for all (DG-333)`,
    JSON.stringify(skillRows) === JSON.stringify(["atlas", "atlas-diagrams"]) &&
      skillButtons === 1 &&
      downloadAll === 1,
    `${skillRows.join(",")} buttons ${skillButtons}, download all ${downloadAll}`,
  );
  await skills.scrollIntoViewIfNeeded();
  await shot(page, `${label}-mcp-hosted`);
  await dialog.getByRole("button", { name: "Manage API keys" }).click();
  await page.waitForTimeout(400);
  const selected = await dialog
    .getByRole("tab", { selected: true })
    .innerText();
  const landing = await keysLanding(page);
  check(
    `${label}: Manage API keys opens Personal at the keys`,
    selected === "Personal" &&
      landing.focused === "settings-api-keys" &&
      landing.inView &&
      landing.landed,
    JSON.stringify(landing),
  );
  await shot(page, `${label}-manage-keys-link`);
  check(
    `${label}: no local-mode request in managed mode`,
    log.local.length === 0,
    log.local.join(", "),
  );
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  report.requests[label] = log;
  await page.context().close();
}

async function managedKeysStates(browser) {
  // Not mounted: 404 → not available yet (Personal and MCP).
  {
    const label = "managed-keys-unmounted";
    const page = await newPage(browser, "desktop");
    const log = await mockManaged(page, fixtures(), { keysMounted: false });
    await page.goto(`${base}/#home`);
    const dialog = await openSettings(page, ACCOUNT_ROW);
    await expect(
      dialog
        .getByText("API keys are not available on this server yet.")
        .first(),
    ).toBeVisible();
    await shot(page, `${label}-personal`);
    await dialog
      .getByRole("tab", { name: "MCP connection", exact: true })
      .click();
    await expect(
      dialog.getByText(
        "API keys are not available on this server yet, so assistants cannot connect",
        { exact: false },
      ),
    ).toBeVisible();
    await shot(page, `${label}-mcp`);
    check(`${label}: honest not-available state`, true);
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    report.requests[label] = log;
    await page.context().close();
  }
  // Five active keys: Create disabled with the reason.
  {
    const label = "managed-keys-at-limit";
    const page = await newPage(browser, "desktop");
    await mockManaged(page, fixtures({ keys: "five" }));
    await page.goto(`${base}/#home`);
    const dialog = await openSettings(page, ACCOUNT_ROW);
    await expect(dialog.getByText("5 of 5 active keys")).toBeVisible();
    const disabled = await dialog
      .getByRole("button", { name: "Create key…" })
      .isDisabled();
    check(`${label}: Create disabled at five keys`, disabled);
    check(
      `${label}: the reason is shown`,
      (await dialog
        .getByText("You have 5 active keys, the most allowed.", {
          exact: false,
        })
        .count()) === 1,
    );
    await shot(page, `${label}`);
    await page.context().close();
  }
}

/** "Manage API keys" lands on the keys, focused and in view, where they are below the fold. */
async function managedKeysLink(browser) {
  for (const [size, viewport] of [
    ["desktop", { width: 1440, height: 700 }],
    ["phone", SIZES.phone],
  ]) {
    const label = `managed-keys-link-${viewport.width}x${viewport.height}`;
    const page = await newPage(browser, size);
    await page.setViewportSize(viewport);
    await mockManaged(page, fixtures());
    await page.goto(`${base}/#home`);
    const dialog = await openSettings(page, ACCOUNT_ROW);
    await dialog
      .getByRole("tab", { name: "MCP connection", exact: true })
      .click();
    await page.waitForTimeout(400);
    // Leave the MCP pane scrolled, so an offset carried over would show.
    const manage = dialog.getByRole("button", { name: "Manage API keys" });
    await manage.evaluate((button) => {
      const pane = button.closest("[data-settings-pane]");
      pane.scrollTop = pane.scrollHeight;
      button.scrollIntoView({ block: "end" });
    });
    const before = await page.evaluate(
      () => document.querySelector("[data-settings-pane]").scrollTop,
    );
    await manage.click();
    await page.waitForTimeout(500);
    const selected = await dialog
      .getByRole("tab", { selected: true })
      .innerText();
    const landing = await keysLanding(page);
    report.measurements.push({
      label: `${label} landing`,
      mcpScrollTop: before,
      ...landing,
    });
    check(
      `${label}: Manage API keys opens Personal`,
      selected === "Personal",
      selected,
    );
    check(
      `${label}: focus lands on the API keys section`,
      landing.focused === "settings-api-keys",
      String(landing.focused),
    );
    check(
      `${label}: the API keys section is in view`,
      landing.inView,
      JSON.stringify(landing),
    );
    check(
      `${label}: the pane scrolled to the keys, not left where MCP was`,
      landing.landed,
      `scrollTop ${landing.paneScrollTop} of ${landing.maxScroll}, section at ${landing.sectionTop}`,
    );
    await shot(page, label);
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    await page.context().close();
  }
}

/**
 * Settings closes underneath a pending create (browser Back): the answer is dropped, the key is
 * listed, a warning says its secret was not shown, and Create starts on an empty form again.
 */
async function managedKeysDropped(browser) {
  const label = "managed-keys-create-dropped";
  const page = await newPage(browser, "desktop");
  const data = fixtures();
  const log = await mockManaged(page, data);
  await page.goto(`${base}/#home`);
  await expect(page.locator('[data-slot="managed-home"]')).toBeVisible();
  // Open Settings through its address, so browser Back closes it.
  await page.evaluate(() => {
    window.location.hash = "#settings";
  });
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.getByText("2 of 5 active keys")).toBeVisible();
  let release;
  data.holdCreate = new Promise((resolve) => (release = resolve));
  await dialog.getByRole("button", { name: "Create key…" }).click();
  const create = page.getByRole("dialog", { name: "Create an API key" });
  await create.getByLabel("Name").fill("Left behind");
  await create.getByRole("button", { name: "Create key" }).click();
  await expect(create.getByRole("button", { name: "Creating…" })).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect(dialog).toBeHidden();
  await expect(create).toBeHidden();
  release();
  const warning = page.getByText(
    "“Left behind” was created, but its key was not shown because Settings closed.",
    { exact: false },
  );
  await expect(warning).toBeVisible();
  check(`${label}: a dropped answer says the key exists unseen`, true);
  await shot(page, `${label}-warning`);
  check(
    `${label}: the secret never reached the page`,
    (await page.locator('[data-slot="api-key-secret-value"]').count()) === 0,
  );
  const again = await openSettings(page, ACCOUNT_ROW);
  await expect(again.getByText("Left behind")).toBeVisible();
  await again.getByRole("button", { name: "Create key…" }).click();
  const fresh = page.getByRole("dialog", { name: "Create an API key" });
  await expect(fresh).toBeVisible();
  check(
    `${label}: reopening shows an empty form, no secret`,
    (await fresh.getByLabel("Name").inputValue()) === "" &&
      (await page.locator('[data-slot="api-key-secret-value"]').count()) === 0,
  );
  await shot(page, `${label}-reopened`);
  check(
    `${label}: one create was sent`,
    log.commands.filter(
      (c) => c.method === "POST" && c.path === "/api/v1/me/api-keys",
    ).length === 1,
  );
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  await page.context().close();
}

async function managedAdministrator(browser) {
  const label = "managed-admin-desktop";
  const page = await newPage(browser, "desktop");
  const data = fixtures({ admin: true });
  const log = await mockManaged(page, data);
  await page.goto(`${base}/#home`);
  const dialog = await openSettings(page, ACCOUNT_ROW);
  const { names } = await measureTabs(page, dialog, label);
  check(
    `${label}: Administration sections for an administrator`,
    names.join("|") ===
      "Personal|Activity|MCP connection|Access|Shortcuts|About Atlas|Users|Statistics|Feedback|Announcements|Sign-in|Audit|Provisioning|Public",
    names.join("|"),
  );
  check(
    `${label}: group label shown`,
    await dialog.locator('[data-slot="settings-admin-label"]').isVisible(),
  );
  await scrollOwnership(page, dialog, "MCP connection", label);

  // Users: filter, suspend with a reason (If-Match), sign out with counts.
  await dialog.getByRole("tab", { name: "Users", exact: true }).click();
  await expect(dialog.getByText("Priya Raman")).toBeVisible();
  await dialog.getByLabel("Search people").fill("ruiz");
  check(
    `${label}: name filter narrows the loaded list`,
    (await dialog.locator('[data-slot="admin-user"]').count()) === 1,
  );
  await dialog.getByLabel("Search people").fill("");
  {
    // Your own details offer Change role only (and the test email): nobody suspends themselves.
    const own = await openPerson(dialog, "Dana Example");
    const offered = await own
      .locator("[data-user-action]")
      .evaluateAll((all) => all.map((button) => button.dataset.userAction));
    check(
      `${label}: no actions on yourself but Change role`,
      offered.join("|") === "change-role",
      offered.join("|"),
    );
    await own.getByRole("button", { name: "Close details" }).click();
    await expect(own).toBeHidden();
  }
  // Name order (locale-aware: "Émile" with "E"), whatever the server's order; suspended
  // people marked by a dot and the word, never by colour alone (DG-507; wave-2 review).
  const rows = await dialog
    .locator('[data-slot="admin-user"]')
    .evaluateAll((all) =>
      all.map((row) => ({
        name: row
          .querySelector('[data-column="person"] [title]')
          ?.getAttribute("title"),
        status: row.dataset.status,
        dot: row.querySelector('[data-slot="admin-user-dot"]')?.dataset.dot,
        word: /^Suspended/.test(
          row.querySelector('[data-column="last-sign-in"]')?.textContent ?? "",
        ),
      })),
    );
  report.measurements.push({ label: `${label} Users rows`, rows });
  check(
    `${label}: Users are listed by display name`,
    rows.map((row) => row.name).join("|") ===
      "Ana Ruiz|Dana Example|Émile Durand|Jonas Berg|Kim Novak|Lee Chen|Priya Raman",
    rows.map((row) => row.name).join("|"),
  );
  const suspendedRows = rows.filter((row) => row.status === "suspended");
  const activeRows = rows.filter((row) => row.status === "active");
  check(
    `${label}: suspended people are clearly marked`,
    suspendedRows.map((row) => row.name).join("|") === "Jonas Berg|Kim Novak" &&
      suspendedRows.every((row) => row.dot === "off" && row.word) &&
      activeRows.every((row) => row.dot !== "off" && !row.word),
    JSON.stringify(suspendedRows),
  );
  await shot(page, `${label}-users-sorted`);
  await personAction(dialog, "Priya Raman", "Suspend…");
  const suspend = page.getByRole("alertdialog", {
    name: "Suspend Priya Raman?",
  });
  check(
    `${label}: the suspension reason shows its limit before anything is typed`,
    await suspend.getByText("0 of 500 characters", { exact: true }).isVisible(),
  );
  await suspend.getByRole("button", { name: "Suspend" }).click();
  await expect(suspend.getByText("Enter a reason.")).toBeVisible();
  // One line (review round 2): the reason is a single-line field, and a tab or other control
  // character is named in the field before anything is sent.
  const reasonField = suspend.getByLabel("Reason");
  check(
    `${label}: the suspension reason is a one-line field`,
    (await reasonField.evaluate((el) => el.tagName)) === "INPUT",
  );
  const sentBefore = log.commands.length;
  await reasonField.fill("Left the company\tsee HR-4711");
  await suspend.getByRole("button", { name: "Suspend" }).click();
  await expect(
    suspend.getByText(
      "Use one line of plain text, without line breaks or tabs.",
    ),
  ).toBeVisible();
  check(
    `${label}: a reason with a tab is refused in the field, nothing sent`,
    log.commands.length === sentBefore,
  );
  await shot(page, `${label}-suspend-one-line`);
  await reasonField.fill("Left the company on 30 September");
  check(
    `${label}: the count follows the reason`,
    await suspend
      .getByText("32 of 500 characters", { exact: true })
      .isVisible(),
  );
  await shot(page, `${label}-suspend-dialog`);
  await suspend.getByRole("button", { name: "Suspend" }).click();
  await expect(suspend).toBeHidden();
  const priyaRow = dialog.locator('[data-slot="admin-user"]', {
    hasText: "Priya Raman",
  });
  await expect(
    priyaRow.locator('[data-slot="admin-user-dot"][data-dot="off"]'),
  ).toBeVisible();
  const suspendCall = log.commands.find(
    (c) => c.path.endsWith("/suspension") && c.method === "POST",
  );
  check(
    `${label}: suspension sent If-Match and CSRF`,
    suspendCall?.ifMatch?.startsWith('"u-') && suspendCall.csrf === CSRF,
    suspendCall?.ifMatch,
  );
  await shot(page, `${label}-users-after-suspend`);
  await personAction(dialog, "Lee Chen", "Sign out everywhere…");
  const signOut = page.getByRole("alertdialog", {
    name: "Sign out Lee Chen everywhere?",
  });
  await signOut
    .getByRole("button", { name: "Sign out and revoke keys" })
    .click();
  await expect(
    page.getByText("Ended 1 session and revoked 0 API keys."),
  ).toBeVisible();
  check(`${label}: forced sign-out reports the counts`, true);
  await shot(page, `${label}-sign-out-result`);
  // The Suspended chip asks the server.
  await dialog.locator('[data-chip="suspended"]').click();
  await page.waitForTimeout(400);
  check(
    `${label}: the Suspended chip reloads from the server`,
    log.v1.some((r) =>
      r.includes("/api/v1/admin/users?limit=50&status=suspended"),
    ),
  );
  await shot(page, `${label}-users-suspended-filter`);

  // Roles: the Role column, where the role comes from in the details, and Change role there.
  await dialog.locator('[data-chip="all"]').click();
  const danaRow = personRow(dialog, "Dana Example");
  await expect(danaRow).toBeVisible();
  {
    const dana = await openPerson(dialog, "Dana Example");
    check(
      `${label}: the group administrator's details say the company group gives the role`,
      (await danaRow.locator('[data-column="role"]').textContent()) ===
        "Administrator" &&
        (await dana.getByText("Through the company group").isVisible()),
    );
  }
  // A suspended holder of the Atlas grant keeps the grant but the status says Suspended: the
  // details show both, and the server does not count them as a current administrator.
  const kimRow = personRow(dialog, "Kim Novak");
  await expect(kimRow).toBeVisible();
  const kim = await openPerson(dialog, "Kim Novak");
  check(
    `${label}: a suspended Atlas administrator shows the grant and the Suspended status`,
    (await kimRow.getAttribute("data-status")) === "suspended" &&
      (await kim.getByText("Granted in Atlas").isVisible()) &&
      (await kim
        .locator('[data-slot="admin-user-status"]')
        .getByText("Suspended")
        .isVisible()),
  );
  await shot(page, `${label}-roles-inactive`);
  await personAction(dialog, "Ana Ruiz", "Change role…");
  const grantDialog = page.getByRole("alertdialog", {
    name: "Make Ana Ruiz an administrator?",
  });
  await grantDialog.getByRole("button", { name: "Make administrator" }).click();
  await expect(
    personRow(dialog, "Ana Ruiz")
      .locator('[data-column="role"]')
      .getByText("Administrator"),
  ).toBeVisible();
  check(`${label}: granting adds an Atlas administrator`, true);
  await shot(page, `${label}-roles`);

  // Folder handover: the Needs new owner chip, then the details; owner, reason, ticket, If-Match.
  await dialog.locator('[data-chip="handover"]').click();
  await expect(personRow(dialog, "Jonas Berg")).toBeVisible();
  await personAction(dialog, "Jonas Berg", "Hand over folders…");
  const handover = page.getByRole("dialog", {
    name: "Hand over folders of Jonas Berg",
  });
  await expect(handover.getByText("Data lake")).toBeVisible();
  await handover.getByRole("button", { name: "Hand over" }).click();
  await expect(handover.getByText("Choose the new owner.")).toBeVisible();
  await handover.getByRole("combobox", { name: /New owner/ }).click();
  await expect(page.getByRole("option", { name: "Ana Ruiz" })).toBeVisible();
  // Never the signed-in administrator: recovery refuses self-assignment.
  check(
    `${label}: the signed-in administrator is not offered as the new owner`,
    (await page.getByRole("option", { name: "Dana Example" }).count()) === 0 &&
      (await handover
        .getByText("You cannot hand a folder to yourself.", { exact: false })
        .count()) === 1,
  );
  await page.getByRole("option", { name: "Ana Ruiz" }).click();
  const handoverReason = handover.getByLabel("Reason");
  check(
    `${label}: the handover reason is a one-line field`,
    (await handoverReason.evaluate((el) => el.tagName)) === "INPUT",
  );
  // A pasted ticket text with line breaks lands as one line in a single-line field.
  await handoverReason.focus();
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      "Jonas and Mark left.\nAna leads the data team.",
    ),
  );
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+V" : "Control+V",
  );
  const pasted = await handoverReason.inputValue();
  report.measurements.push({ label: `${label} pasted reason`, pasted });
  check(
    `${label}: a pasted multi-line reason arrives without line breaks`,
    pasted.length > 0 && !/[\r\n]/.test(pasted),
    JSON.stringify(pasted),
  );
  await handoverReason.fill("Jonas and Mark left; Ana leads the data team.");
  await handover.getByLabel("Ticket or request reference").fill("HR-4711");
  check(
    `${label}: the handover reason and ticket show their limit and count`,
    (await handover
      .getByText("45 of 4,096 characters", { exact: true })
      .isVisible()) &&
      (await handover
        .getByText("7 of 4,096 characters", { exact: true })
        .isVisible()),
  );
  // A field's message goes away as soon as the field is filled in.
  check(
    `${label}: handover field messages clear once filled`,
    (await handover
      .getByText(/Choose the new owner\.|Enter a reason\.|Enter a ticket/)
      .count()) === 0,
  );
  await shot(page, `${label}-handover-dialog`);
  await handover.getByRole("button", { name: "Hand over" }).click();
  await expect(handover).toBeHidden();
  // Handing over a person's folders sends one recovery call per folder, each with its own ETag.
  const recoveryCalls = log.commands.filter((c) =>
    c.path.startsWith("/api/v1/recovery/"),
  );
  check(
    `${label}: recovery sent each folder's ETag (Payments platform and Data lake)`,
    recoveryCalls.length === 2 &&
      recoveryCalls.some((c) => c.ifMatch === '"folder-77"') &&
      recoveryCalls.every((c) => /^"folder-\d+"$/.test(c.ifMatch ?? "")),
    recoveryCalls.map((c) => c.ifMatch).join(", "),
  );
  await shot(page, `${label}-handover-done`);
  check(
    `${label}: no local-mode request`,
    log.local.length === 0,
    log.local.join(", "),
  );
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  report.requests[label] = log;
  await page.context().close();

  // The last administrator cannot remove their own Atlas grant when no group is configured.
  {
    const label2 = "managed-admin-last-admin";
    const page2 = await newPage(browser, "desktop");
    const data2 = fixtures({ admin: true, lastAdmin: true });
    // Only Dana is an administrator, through Atlas; no group.
    data2.users[1].administrator = { group: false, atlas: false };
    await mockManaged(page2, data2);
    await page2.goto(`${base}/#home`);
    const d2 = await openSettings(page2, ACCOUNT_ROW);
    await d2.getByRole("tab", { name: "Users", exact: true }).click();
    await personAction(d2, "Dana Example", "Change role…");
    const remove = page2.getByRole("alertdialog", {
      name: "Remove the administrator role from Dana Example?",
    });
    await expect(
      remove.getByText("You will lose access to Administration.", {
        exact: false,
      }),
    ).toBeVisible();
    await remove.getByRole("button", { name: "Remove role" }).click();
    await expect(
      remove.getByText("Atlas needs at least one administrator.", {
        exact: false,
      }),
    ).toBeVisible();
    check(`${label2}: the last-administrator refusal is shown clearly`, true);
    await shot(page2, `${label2}`);
    await page2.context().close();
  }
}

async function managedAdministratorPhone(browser) {
  for (const theme of [LIGHT_THEME, DARK_THEME]) {
    const label = `managed-admin-phone-${theme === DARK_THEME ? "dark" : "bright"}`;
    const page = await newPage(browser, "phone", theme);
    const data = fixtures({ admin: true });
    await mockManaged(page, data);
    await page.goto(`${base}/#home`);
    await shot(page, `${label}-home`);
    const dialog = await openSettings(page, ACCOUNT_ROW);
    await measureTabs(page, dialog, label);
    await scrollOwnership(page, dialog, "Users", label);
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    await page.context().close();
  }
}

async function managedDarkDesktop(browser) {
  const label = "managed-admin-desktop-dark";
  const page = await newPage(browser, "desktop", DARK_THEME);
  await mockManaged(page, fixtures({ admin: true }));
  await page.goto(`${base}/#home`);
  await page.waitForTimeout(800);
  await shot(page, `${label}-home`);
  const dialog = await openSettings(page, ACCOUNT_ROW);
  for (const tab of ["Personal", "MCP connection", "Users"]) {
    await dialog.getByRole("tab", { name: tab, exact: true }).click();
    await page.waitForTimeout(500);
    await shot(page, `${label}-${tab.replaceAll(" ", "-").toLowerCase()}`);
  }
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  await page.context().close();
}

// ── The managed Home in the landing parts' design (owner decision of 2026-10-06) ──────

/**
 * Three documents this account opened earlier (stored per account, IDs and times only): all
 * three are cover cards, newest first, whose titles and covers come from the managed API; the
 * hero is the welcome with the sign-in screen's drawing, never a document (owner request
 * 2026-10-17), and shows the copy alone on a phone. Desktop and phone in Light and Dark, and a
 * 900 px Light window: no horizontal overflow, no local request, no page error; New diagram,
 * the hero's search with no collection chip or library link (DG-489), and the keyboard path to
 * the newest card's link. Then what the slots do (`homeSlotActions`, desktop Light and phone
 * Dark) and a quiet day (`homeQuietDay`).
 */
async function managedHomeLanding(browser) {
  for (const [size, theme] of [
    ["desktop", LIGHT_THEME],
    ["desktop", DARK_THEME],
    ["tablet", LIGHT_THEME],
    ["phone", LIGHT_THEME],
    ["phone", DARK_THEME],
  ]) {
    const label = `managed-home-landing-${variantLabel(size, theme)}`;
    const page = await newPage(browser, size, theme);
    const data = fixtures();
    // Every fixture document was opened before: the server's recent read lists them.
    data.recent = data.docs.map((doc) => doc.id);
    const log = await mockManaged(page, data);
    await page.goto(`${base}/#home`);
    const hero = page.locator('[data-slot="home-hero"]');
    await expect(
      page.getByRole("heading", { level: 1, name: "Welcome, Dana Example" }),
    ).toBeVisible();
    // The drawing lies behind the hero band, outside the sheet that clips at its lines. DG-489:
    // it shows from 64rem of content width (`@5xl`), as the two-column body; the tablet's
    // narrower page has the one-column hero of the narrow state image, without it.
    const drawing = page.locator(
      '[data-slot="home-hero-illustration"] [data-slot="sign-in-drawing"]',
    );
    if (size === "desktop") await expect(drawing).toBeVisible();
    else await expect(drawing).toBeHidden();
    check(
      `${label}: the hero shows no document`,
      (await hero.locator("[data-managed-home-document]").count()) === 0,
    );
    // DG-489: Continue holds the three newest as cover cards.
    const list = page.locator('[data-slot="home-continue"] ul');
    // A card reads its title once it is on screen, and narrower windows wrap later cards
    // below the fold. A cover draws only near the viewport (use-preview-visible.ts) and after
    // the preview compiles the diagram: bring each card into view, count its cover's nodes
    // there, then return to the top.
    await expect(list.getByRole("listitem")).toHaveCount(3);
    const covers = [];
    for (const item of await list.getByRole("listitem").all()) {
      await item.scrollIntoViewIfNeeded();
      const nodes = item.locator(
        '[data-slot="diagram-card-preview"] .react-flow__node',
      );
      await nodes
        .first()
        .waitFor({ state: "attached", timeout: 15000 })
        .catch(() => {});
      covers.push(await nodes.count());
    }
    await expect(list.getByText("Payments landscape")).toBeVisible();
    await expect(list.getByText("Checkout flow")).toBeVisible();
    await expect(list.getByText("Alice’s sketch")).toBeVisible();
    await page
      .locator('[data-slot="managed-home"]')
      .evaluate((element) => element.scrollTo(0, 0));
    // The cover is the diagram itself, drawn by the diagram's own compiler and renderers
    // (diagram-card-preview.tsx). The kind line names the place the server's recent read gives,
    // exactly, except a colleague's Personal root, named "Personal" there, which the card names as
    // the sidebar does: "Alice Example’s Personal" (personalOf).
    const cards = (
      await list.evaluate((ul) =>
        [...ul.querySelectorAll(":scope > li")].map((item) => ({
          title: item
            .querySelector("[data-managed-home-document]")
            ?.textContent?.trim(),
          place: item.querySelector('[data-slot="home-card-kind"]')
            ?.textContent,
        })),
      )
    ).map((card, index) => ({ ...card, cover: covers[index] ?? 0 }));
    report.measurements.push({ label: `${label} cards`, cards });
    check(
      `${label}: three cover cards, newest first, titles and drawn covers from the managed API, with their place`,
      cards.length === 3 &&
        cards.every((card) => card.cover > 0) &&
        cards[0].title === "Payments landscape" &&
        cards[0].place === "Diagram · Personal" &&
        cards[1].title === "Checkout flow" &&
        cards[1].place === "Diagram · Team Platform" &&
        cards[2].title === "Alice’s sketch" &&
        cards[2].place === "Diagram · Alice Example’s Personal",
      JSON.stringify(cards),
    );
    await page.waitForTimeout(600);
    await shot(page, `${label}`);
    // The slots below the hero (DG-489).
    for (const band of ["Continue", "Needs you", "Since your last visit"]) {
      await page
        .getByRole("region", { name: band, exact: true })
        .evaluate((element) => element.scrollIntoView({ block: "start" }));
      await shot(page, `${label}-${band.replaceAll(" ", "-").toLowerCase()}`);
    }
    const overflow = await page.evaluate(() => {
      const home = document.querySelector('[data-slot="managed-home"]');
      return {
        page: document.documentElement.scrollWidth - window.innerWidth,
        home: home.scrollWidth - home.clientWidth,
      };
    });
    check(
      `${label}: no horizontal overflow`,
      overflow.page <= 0 && overflow.home <= 0,
      JSON.stringify(overflow),
    );
    // New diagram on the hero opens the shared Create window (2026-10-06): the drawing
    // never covers the button.
    await hero.evaluate((element) =>
      element.scrollIntoView({ block: "start" }),
    );
    const createUi = createWindow(page);
    const created = await page
      .getByRole("button", { name: "New asset" })
      .click({ timeout: 5000 })
      .then(() => createUi.dialog.waitFor({ timeout: 5000 }))
      .then(
        () => true,
        () => false,
      );
    check(`${label}: New diagram on the hero opens the Create window`, created);
    if (created) {
      const create = await createUi.opened();
      // DG-580: the gallery of kinds, and Start from in the sheet's title block.
      check(
        `${label}: the Create window offers the kinds and Start from`,
        (await createUi.gallery.getByRole("radio").count()) > 1 &&
          (await createUi.cellOf("start").count()) === 1,
      );
      await page.keyboard.press("Escape");
      await expect(create).toBeHidden();
    }

    // DG-489: the collection chips left Home with the library band; the search is in the hero.
    check(
      `${label}: the hero holds the search and no collection chip`,
      (await page.locator('[data-slot="home-search"]').count()) === 1 &&
        (await page.getByRole("radio", { name: "Components" }).count()) === 0,
    );

    // Keyboard: the newest card's title is a link to the document page.
    const cardLink = list.locator(
      `[data-managed-home-document="${data.docs[0].id}"]`,
    );
    await cardLink.focus();
    check(
      `${label}: the newest card's link takes keyboard focus and points at the document`,
      (await page.evaluate(
        () => document.activeElement?.getAttribute("href") ?? "",
      )) === `#m/doc/${data.docs[0].id}`,
    );

    // DG-489: the library's links left Home; the sidebar is the way to the Personal area.
    check(
      `${label}: Home has no library link`,
      (await page.locator('[data-slot="home-collection-link"]').count()) === 0,
    );
    check(
      `${label}: no local-mode request`,
      log.local.length === 0,
      log.local.join(", "),
    );
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    await page.context().close();
  }
  await homeSlotActions(browser, "desktop", LIGHT_THEME);
  await homeSlotActions(browser, "phone", DARK_THEME);
  await homeQuietDay(browser);
  await homeReader(browser);
}

/** The Needs you rows `homeNeeds` gives, three times over: a phone shows two and links the rest. */
function threeNeeds(data) {
  const [row] = homeNeeds(data);
  return ["1", "2", "3"].map((n) => ({
    ...row,
    id: `mention:7e5a1c44-2b1f-4c55-9a3e-0d6c1b2a3f4${n}`,
    excerpt: `${row.excerpt} (${n})`,
  }));
}

/**
 * DG-489: what Home's slots do. A fourth recent document fills Earlier; a filter there is a
 * second recent read. "Inbox" opens the bell's popover, and on a phone "1 more in your inbox"
 * does too. The "seen" mark is sent once Since your last visit has been on screen for five
 * seconds, never while it is off screen. "All recent" opens the Explorer on Personal, sorted by
 * last edit, newest first.
 */
async function homeSlotActions(browser, size, theme) {
  const label = `managed-home-slots-${variantLabel(size, theme)}`;
  const page = await newPage(browser, size, theme);
  const data = fixtures();
  const extra = documentBody({
    folderId: data.root.id,
    title: "Retry sketch",
    visibility: "private",
  });
  data.docs.push(extra);
  data.revisions[extra.headRevisionId] = revision({
    id: extra.headRevisionId,
    documentId: extra.id,
    yaml: `diagram: "1"\ntitle: "Retry sketch"\nnodes:\n  - id: api\n    type: service\n    label: Retry API\n`,
  });
  data.recent = data.docs.map((doc) => doc.id);
  data.needs = threeNeeds(data);
  const log = await mockManaged(page, data);
  const seenPosts = () =>
    log.commands.filter(
      (c) => c.method === "POST" && c.path === "/api/v1/me/home/seen",
    ).length;
  const recentReads = () =>
    log.v1.filter((r) => r.startsWith("GET /api/v1/me/recent"));
  await page.goto(`${base}/#home`);
  const home = page.locator('[data-slot="managed-home"]');
  const since = home.locator('[data-slot="home-since"]');
  await expect(since.locator('[data-slot="home-since-row"]')).toBeVisible();

  if (size === "phone") {
    // The seen mark waits for the slot to be on screen: below the fold, nothing is sent.
    const below = await since.evaluate(
      (element) => element.getBoundingClientRect().top >= window.innerHeight,
    );
    await page.waitForTimeout(6000);
    check(
      `${label}: Since your last visit below the fold sends no seen mark`,
      below && seenPosts() === 0,
      JSON.stringify({ below, seen: seenPosts() }),
    );
    // The response, not the request: the mock logs the command while it answers, so the count
    // read right after a request event could still miss it.
    const sent = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/v1/me/home/seen",
      { timeout: 15000 },
    );
    await since.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    const shownAt = Date.now();
    const posted = await sent.then(
      () => Date.now() - shownAt,
      () => -1,
    );
    report.measurements.push({ label: `${label} seen after ms`, posted });
    check(
      `${label}: the seen mark is sent once the slot has been on screen five seconds`,
      posted >= 4900 && seenPosts() === 1,
      JSON.stringify({ posted, seen: seenPosts() }),
    );
    // Narrow: two rows and the rest as a link to the inbox.
    const needs = home.locator('[data-slot="home-needs"]');
    const more = needs.getByRole("button", {
      name: "1 more in your inbox",
      exact: true,
    });
    await more.scrollIntoViewIfNeeded();
    check(
      `${label}: Needs you shows two rows and "1 more in your inbox"`,
      (await needs.locator('[data-slot="home-needs-row"]').count()) === 2 &&
        (await more.count()) === 1,
    );
    await more.click();
    await expect(page.locator('[data-slot="managed-inbox"]')).toBeVisible();
    check(
      `${label}: "1 more in your inbox" opens the inbox popover`,
      (await page.locator('[data-slot="managed-inbox"]').count()) === 1,
    );
    // A phone's bell lives in the sidebar sheet, which the link opened (DG-489): Escape closes
    // the popover first, then the sheet, back to Home.
    const tools = page.locator('[data-slot="phone-shell-tools"]');
    check(
      `${label}: the phone's sidebar sheet holds the open bell`,
      (await tools.locator('[data-slot="managed-inbox-button"]').count()) === 1,
    );
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-slot="managed-inbox"]')).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(tools).toHaveCount(0);
  } else {
    check(
      `${label}: Needs you shows every row on a wide window, with no inbox link`,
      (await home.locator('[data-slot="home-needs-row"]').count()) === 3 &&
        (await home.getByText("more in your inbox").count()) === 0,
    );
  }

  // "Inbox" opens the bell's popover, the one the top bar holds (never a second).
  const inboxLink = since.locator('[data-slot="home-inbox"]');
  await inboxLink.scrollIntoViewIfNeeded();
  await inboxLink.click();
  await expect(page.locator('[data-slot="managed-inbox"]')).toBeVisible();
  check(
    `${label}: "Inbox" opens the inbox popover`,
    (await page.locator('[data-slot="managed-inbox"]').count()) === 1,
  );
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-slot="managed-inbox"]')).toHaveCount(0);
  if (size === "phone") {
    // The link opened the sidebar sheet that holds the bell; a second Escape closes it.
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-slot="phone-shell-tools"]')).toHaveCount(
      0,
    );
  }

  // Earlier: the fourth document; a filter asks the server again, for that kind.
  const earlier = home.locator('[data-slot="home-earlier"]');
  await earlier.scrollIntoViewIfNeeded();
  await expect(earlier.getByText("Retry sketch")).toBeVisible();
  const before = recentReads().length;
  await earlier.getByRole("tab", { name: "Diagrams", exact: true }).click();
  await expect
    .poll(() => recentReads().length, { timeout: 10000 })
    .toBe(before + 1);
  check(
    `${label}: Earlier's Diagrams filter sends a second recent read, for diagrams`,
    recentReads().at(-1)?.includes("kind=diagram") === true,
    JSON.stringify(recentReads()),
  );

  // "All recent": the Explorer on the Personal root, sorted by last edit, newest first.
  const allRecent = home
    .locator('[data-slot="home-continue"]')
    .getByRole("button", { name: "All recent" });
  await allRecent.scrollIntoViewIfNeeded();
  await allRecent.click();
  await expect(page.locator('[data-slot="explorer"]')).toBeVisible();
  const explorer = await page.evaluate(() => {
    const read = (name) => {
      const key = Object.keys(localStorage).find((k) =>
        k.startsWith(`atlas.managed.${name}.`),
      );
      return key ? JSON.parse(localStorage.getItem(key)) : null;
    };
    return { folder: read("explorer.folder"), sort: read("explorer.sort") };
  });
  check(
    `${label}: "All recent" opens the Explorer on Personal, sorted by last edit, newest first`,
    explorer.folder === data.root.id &&
      explorer.sort?.key === "modified" &&
      explorer.sort?.direction === "descending",
    JSON.stringify(explorer),
  );
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  await page.context().close();
}

/** A quiet day: nothing needs the person and nothing changed since the mark. */
async function homeQuietDay(browser) {
  const label = "managed-home-quiet-day";
  const page = await newPage(browser, "desktop", LIGHT_THEME);
  const data = fixtures();
  data.recent = data.docs.map((doc) => doc.id);
  data.needs = [];
  data.since = [];
  await mockManaged(page, data);
  await page.goto(`${base}/#home`);
  const home = page.locator('[data-slot="managed-home"]');
  const since = home.locator('[data-slot="home-since"]');
  await expect(
    since.getByText("Nothing changed since", { exact: false }),
  ).toBeVisible();
  check(
    `${label}: Needs you counts 0 and Since your last visit says nothing changed since the mark`,
    (
      await home.locator('[data-slot="home-needs-count"]').innerText()
    ).trim() === "0" &&
      (await home.locator('[data-slot="home-needs-row"]').count()) === 0 &&
      (await since.locator('[data-slot="home-since-row"]').count()) === 0 &&
      (await since
        .getByText("Nothing changed since Monday, Oct 5.", {
          exact: true,
        })
        .count()) === 1,
  );
  await shot(page, label);
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  await page.context().close();
}

/**
 * DG-492: the reader's page. An account that owns no document and read a colleague's: Continue
 * reading lists the row with "Updated since you read it" (and the date when unchanged), no
 * Continue cards and no Earlier; Products shows a tile per product, and nothing without products.
 */
async function homeReader(browser) {
  const label = "managed-home-reader";
  const page = await newPage(browser, "desktop", LIGHT_THEME);
  const data = fixtures();
  const sketch = data.docs.find((d) => d.ownerId === OTHER);
  data.docs = [sketch];
  data.recent = [sketch.id];
  data.changedSince = [sketch.id];
  data.products = [
    {
      folderId: "00000000-0000-4000-8000-0000000000a1",
      documentId: "00000000-0000-4000-8000-0000000000b1",
      name: "Cloud platform",
      slug: null,
      summary: null,
      iconDocumentId: null,
      iconCatalog: null,
      catalog: null,
      childCount: 0,
      children: [],
      icon: null,
    },
  ];
  await mockManaged(page, data);
  await page.goto(`${base}/#home`);
  const home = page.locator('[data-slot="managed-home"]');
  const reading = home.locator('[data-slot="home-continue-reading"]');
  await expect(
    reading.getByText("Updated since you read it", { exact: true }),
  ).toBeVisible();
  check(
    `${label}: one Continue reading row, no Continue cards, no Earlier`,
    (await reading
      .locator('[data-slot="home-continue-reading-row"]')
      .count()) === 1 &&
      (await home.locator('[data-slot="home-continue"]').count()) === 0 &&
      (await home.locator('[data-slot="home-earlier"]').count()) === 0,
  );
  await expect(home.locator('[data-slot="home-product-tile"]')).toHaveCount(1);
  check(
    `${label}: the product tile opens the product page`,
    (await home
      .locator('[data-slot="home-product-tile"]')
      .getAttribute("href")) === "#m/doc/00000000-0000-4000-8000-0000000000b1",
  );
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  await page.context().close();
}

// ── Sign-in notices (DG-72, wave-2 review) ───────────────────────────────────────────────

const SIGN_IN_NOTICES = {
  refused:
    "Your account can’t use Atlas right now. Contact your Atlas administrator.",
  unavailable:
    "Sign-in is temporarily unavailable. Try again in a few minutes.",
};

/**
 * The sign-in callback sends a refused browser sign-in to `/#signin-refused` and an
 * undecidable one to `/#signin-unavailable`. Managed mode is mocked: `/api/session` answers 401
 * `authentication-required` and `/api/auth/login` a stub page, so "Try again" is observed
 * without leaving the test. A signed-in managed session drops a stale notice unshown; a failed
 * probe (503) opens the app with the address unchanged.
 */
async function signInNotices(browser) {
  for (const [notice, size, theme] of [
    ["refused", "desktop", LIGHT_THEME],
    ["unavailable", "desktop", DARK_THEME],
    ["refused", "phone", DARK_THEME],
    ["unavailable", "phone", LIGHT_THEME],
  ]) {
    const label = `sign-in-${notice}-${size}-${theme === DARK_THEME ? "dark" : "bright"}`;
    const sentence = SIGN_IN_NOTICES[notice];
    const page = await newPage(browser, size, theme);
    const logins = [];
    await page.route(/\/api\/session$/, (route) =>
      route.fulfill(
        json(401, {
          error: "Authentication is required.",
          code: "authentication-required",
          requestId: "req-anonymous",
        }),
      ),
    );
    await page.route(/\/api\/auth\/login(\?|$)/, (route) => {
      logins.push(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!doctype html><title>Sign-in stub</title><p>Sign-in stub</p>",
      });
    });
    await page.goto(`${base}/#signin-${notice}`);
    const screen = page.locator('[data-slot="sign-in-screen"]');
    await expect(screen).toBeVisible();
    const box = screen.locator('[data-slot="sign-in-notice"]');
    await expect(box).toHaveText(sentence);
    await page.waitForFunction(() => window.location.hash === "", null, {
      timeout: 5000,
    });
    const shown = await page.evaluate(() => ({
      hash: window.location.hash,
      href: window.location.href,
      focused: document.activeElement?.textContent?.trim(),
      describedBy: document.activeElement?.getAttribute("aria-describedby"),
      text: document.querySelector('[data-slot="sign-in-screen"]').innerText,
    }));
    report.measurements.push({ label, shown });
    check(`${label}: the notice says "${sentence}"`, true);
    check(
      `${label}: the address loses the notice once it is shown`,
      shown.hash === "" && !shown.href.includes("#"),
      shown.href,
    );
    check(
      `${label}: focus is on Try again, which the notice describes`,
      shown.focused === "Try again" &&
        shown.describedBy === (await box.getAttribute("id")),
      JSON.stringify(shown),
    );
    check(
      `${label}: one button and no reason details`,
      (await screen.getByRole("button").count()) === 1 &&
        !/suspend|eligib|directory|group|reason/i.test(shown.text),
      shown.text,
    );
    await shot(page, label);
    await screen.getByRole("button", { name: "Try again" }).click();
    await page.waitForURL(/\/api\/auth\/login/);
    const returnPath = logins.length
      ? new URL(logins[0]).searchParams.get("returnPath")
      : null;
    check(
      `${label}: Try again opens /api/auth/login once, returning to / without the notice`,
      logins.length === 1 && returnPath === "/",
      logins.join(", "),
    );
    // A later visit shows the plain sign-in screen.
    await page.goto(`${base}/`);
    await expect(page.locator('[data-slot="sign-in-screen"]')).toBeVisible();
    check(
      `${label}: a later visit shows no notice`,
      (await page.locator('[data-slot="sign-in-notice"]').count()) === 0 &&
        (await page
          .getByRole("button", {
            name: `Sign in with your ${ORGANIZATION_PACK.manifest.organization.name} account`,
          })
          .count()) === 1,
    );
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    await page.context().close();
  }
  // Signed in already (another tab): the stale notice is dropped, never shown.
  {
    const label = "sign-in-notice-signed-in";
    const page = await newPage(browser, "desktop");
    await mockManaged(page, fixtures());
    await page.goto(`${base}/#signin-refused`);
    await expect(page.locator('[data-slot="managed-home"]')).toBeVisible();
    const state = await page.evaluate(() => ({
      hash: window.location.hash,
      screen: document.querySelectorAll('[data-slot="sign-in-screen"]').length,
    }));
    check(
      `${label}: a managed session opens Atlas and drops the notice`,
      state.hash === "" && state.screen === 0,
      JSON.stringify(state),
    );
    await page.context().close();
  }
  // A failed probe (503) opens the app: the hash is an unknown route (Home) and stays as it is.
  {
    const label = "sign-in-notice-probe-failed";
    const page = await newPage(browser, "desktop");
    await page.route(/\/api\/session$/, (route) =>
      route.fulfill(fail(503, "service-unavailable")),
    );
    await page.goto(`${base}/#signin-refused`);
    await expect(
      page.getByRole("button", { name: NO_SESSION_ROW }),
    ).toBeVisible();
    const state = await page.evaluate(() => ({
      hash: window.location.hash,
      screen: document.querySelectorAll('[data-slot="sign-in-screen"]').length,
    }));
    check(
      `${label}: a failed probe ignores the notice and keeps its address`,
      state.hash === "#signin-refused" && state.screen === 0,
      JSON.stringify(state),
    );
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    await page.context().close();
  }
}

// ── Administration: in-flight commands and refusals (DG-73, wave-2 review) ───────────────

/**
 * A command in flight cannot be dismissed (Escape, a click outside, the close button, Cancel),
 * so its answer is always seen; a refusal reads as the command's own sentence. Suspension,
 * forced sign-out and handover are held open by the mock, then answered.
 */
async function managedAdminGuards(browser) {
  const label = "managed-admin-guards";
  const page = await newPage(browser, "desktop");
  const data = fixtures({ admin: true });
  data.hold = {};
  data.refuse = {};
  const log = await mockManaged(page, data);
  await page.goto(`${base}/#home`);
  const dialog = await openSettings(page, ACCOUNT_ROW);
  await dialog.getByRole("tab", { name: "Users", exact: true }).click();
  await expect(dialog.getByText("Priya Raman")).toBeVisible();
  const held = () => {
    let release;
    const promise = new Promise((resolve) => (release = resolve));
    return { promise, release };
  };

  // Suspend: held, then refused 409, then 412.
  await personAction(dialog, "Priya Raman", "Suspend…");
  const suspend = page.getByRole("alertdialog", {
    name: "Suspend Priya Raman?",
  });
  await expect(suspend.getByText("Checking their current state…")).toBeHidden();
  await suspend.getByLabel("Reason").fill("Left the company");
  const suspendHold = held();
  data.hold.suspend = suspendHold.promise;
  data.refuse.suspend = [409, "conflict"];
  await suspend.getByRole("button", { name: "Suspend" }).click();
  await expect(
    suspend.getByRole("button", { name: "Suspending…" }),
  ).toBeVisible();
  check(
    `${label}: Cancel is disabled while the suspension is out`,
    await suspend.getByRole("button", { name: "Cancel" }).isDisabled(),
  );
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 8);
  await suspend.getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForTimeout(300);
  check(
    `${label}: Escape, a click outside and Close leave a pending suspension open`,
    (await suspend.isVisible()) &&
      (await suspend.getByRole("button", { name: "Suspending…" }).isVisible()),
  );
  await shot(page, `${label}-suspend-pending`);
  suspendHold.release();
  const conflictSentence =
    "Atlas did not suspend Priya Raman: they are already suspended, or someone changed them at the same moment. Close this dialog and check the list.";
  await expect(suspend.getByText(conflictSentence)).toBeVisible();
  check(`${label}: a refused suspension (409) says what happened`, true);
  await shot(page, `${label}-suspend-409`);
  data.refuse.suspend = [412, "precondition-failed"];
  await suspend.getByRole("button", { name: "Suspend" }).click();
  await expect(
    suspend.getByText(
      "Someone changed Priya Raman since you opened this dialog. Close it and try again.",
    ),
  ).toBeVisible();
  check(`${label}: a stale suspension (412) says what happened`, true);
  await shot(page, `${label}-suspend-412`);
  await suspend.getByRole("button", { name: "Cancel" }).click();
  await expect(suspend).toBeHidden();
  check(
    `${label}: Priya is still active after the refusals`,
    (await dialog
      .locator('[data-slot="admin-user"]', { hasText: "Priya Raman" })
      .getAttribute("data-status")) === "active",
  );

  // Forced sign-out: held; Escape and Cancel do nothing until the counts arrive.
  await personAction(dialog, "Lee Chen", "Sign out everywhere…");
  const signOut = page.getByRole("alertdialog", {
    name: "Sign out Lee Chen everywhere?",
  });
  const signOutHold = held();
  data.hold.signOut = signOutHold.promise;
  await signOut
    .getByRole("button", { name: "Sign out and revoke keys" })
    .click();
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await signOut.getByRole("button", { name: "Cancel" }).click();
  await page.waitForTimeout(300);
  check(
    `${label}: Escape and Cancel leave a pending forced sign-out open`,
    await signOut.isVisible(),
  );
  await shot(page, `${label}-sign-out-pending`);
  signOutHold.release();
  await expect(
    page.getByText("Ended 1 session and revoked 0 API keys."),
  ).toBeVisible();
  await expect(signOut).toBeHidden();
  check(`${label}: the forced sign-out then reports its counts`, true);

  // Handover: held, refused 409 (with a reload), then 412.
  await dialog.locator('[data-chip="handover"]').click();
  await personAction(dialog, "Jonas Berg", "Hand over folders…");
  const handover = page.getByRole("dialog", {
    name: "Hand over folders of Jonas Berg",
  });
  await handover.getByRole("combobox", { name: /New owner/ }).click();
  await page.getByRole("option", { name: "Ana Ruiz" }).click();
  await handover.getByLabel("Reason").fill("Jonas and Mark left");
  await handover.getByLabel("Ticket or request reference").fill("HR-4711");
  const recoveryHold = held();
  data.hold.recovery = recoveryHold.promise;
  data.refuse.recovery = [409, "conflict"];
  await handover
    .getByRole("button", { name: "Hand over", exact: true })
    .click();
  await expect(
    handover.getByRole("button", { name: "Handing over…" }),
  ).toBeVisible();
  check(
    `${label}: Cancel is disabled while the handover is out`,
    await handover.getByRole("button", { name: "Cancel" }).isDisabled(),
  );
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 8);
  await handover.getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForTimeout(300);
  check(
    `${label}: Escape, a click outside and Close leave a pending handover open`,
    (await handover.isVisible()) &&
      (await handover
        .getByRole("button", { name: "Handing over…" })
        .isVisible()),
  );
  await shot(page, `${label}-handover-pending`);
  recoveryHold.release();
  await expect(
    handover.getByText(
      "This folder can’t be handed over by you now: it may have an owner again, a former owner may be active again, or you suspended a former owner yourself (another administrator hands those folders over). Reload the list.",
    ),
  ).toBeVisible();
  check(
    `${label}: a refused handover (409) names its rules and offers a reload`,
    await handover.getByRole("button", { name: "Reload list" }).isVisible(),
  );
  await shot(page, `${label}-handover-409`);
  data.refuse.recovery = [412, "precondition-failed"];
  await handover
    .getByRole("button", { name: "Hand over", exact: true })
    .click();
  await expect(
    handover.getByText(
      "This folder changed since the list was loaded. Reload the list and try again.",
    ),
  ).toBeVisible();
  check(`${label}: a stale handover (412) says what happened`, true);
  await handover.getByRole("button", { name: "Cancel" }).click();
  await expect(handover).toBeHidden();

  // Nothing to hand over: the person's folder list explains separation of duties.
  data.orphans = [];
  await dialog.locator('[data-chip="all"]').click();
  await personAction(dialog, "Kim Novak", "View folders");
  const empty = page.getByRole("dialog", { name: "Folders of Kim Novak" });
  await expect(empty).toBeVisible();
  check(
    `${label}: an empty folder list explains who hands over folders of people you suspended`,
    (await empty
      .getByText("No folder of Kim Novak needs a new owner.", { exact: true })
      .isVisible()) &&
      (await empty
        .getByText(
          "Folders of people you suspended yourself are not listed here while the company directory still allows them. Another administrator hands those folders over.",
          { exact: true },
        )
        .isVisible()),
  );
  await shot(page, `${label}-handover-empty`);
  check(
    `${label}: every command carried CSRF`,
    log.commands.every((c) => c.csrf === CSRF),
  );
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  report.requests[label] = log;
  await page.context().close();
}

// ── Owner report of 2026-10-04: name search, folder menus, key refresh ──────────────────

const VARIANTS = [
  ["desktop", LIGHT_THEME],
  ["desktop", DARK_THEME],
  ["phone", LIGHT_THEME],
  ["phone", DARK_THEME],
];
const variantLabel = (size, theme) =>
  `${SIZES[size].width}x${SIZES[size].height}-${theme === DARK_THEME ? "dark" : "bright"}`;

/**
 * Open the sidebar: a sheet on phones; on desktop it starts on the icon rail, whose Q mark
 * ("Open sidebar") opens it.
 */
async function openSidebar(page) {
  const phone = (page.viewportSize()?.width ?? 1440) < 768;
  // A phone opens the sidebar sheet from the document bar's Menu (DG-422).
  await page
    .getByRole(
      "button",
      phone ? { name: "Menu", exact: true } : { name: "Open sidebar" },
    )
    .first()
    .click();
  await page.waitForTimeout(400);
}

/** A folder row's "…" menu: its trigger and the items it offers. */
async function folderMenu(page, name) {
  const trigger = page.getByRole("button", {
    name: `Actions for folder ${name}`,
    exact: true,
  });
  return { trigger, items: await trigger.getAttribute("data-menu-items") };
}

async function openFolderMenu(page, name) {
  const { trigger } = await folderMenu(page, name);
  await trigger.click({ force: true });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** Opens the open folder menu's New submenu (DG-187: a folder menu draws its New entries there). */
async function openNewSubmenu(page) {
  await page.locator('[role="menu"] [data-menu-sub="new"]').first().click();
  const content = page.locator('[data-menu-sub-content="new"]').first();
  await expect(content).toBeVisible();
  return content;
}

/** No element of `root` reaches past its right edge or the viewport's. */
async function fitsHorizontally(locator) {
  return locator.evaluate((root) => {
    const box = root.getBoundingClientRect();
    let worst = 0;
    for (const el of root.querySelectorAll("*")) {
      const b = el.getBoundingClientRect();
      if (b.width <= 1 || b.height <= 1) continue;
      worst = Math.max(worst, b.right - Math.min(box.right, window.innerWidth));
    }
    return {
      worst: Math.round(worst),
      scroll: root.scrollWidth - root.clientWidth,
    };
  });
}

/**
 * Share → "Find a colleague by name": debounced search from 2 characters, results added with
 * the chosen role and saved; no match, 429, and duplicate names; then a server without the
 * search (405, 404, 503) hides the box and keeps the directory-ID fallback, and a 401 from the
 * search is a session that ended: the sign-in screen, not the fallback (DG-278).
 */
async function managedShareSearch(browser) {
  for (const [size, theme] of VARIANTS) {
    const full = size === "desktop" && theme === LIGHT_THEME;
    const label = `share-search-${variantLabel(size, theme)}`;
    const page = await newPage(browser, size, theme);
    const data = fixtures();
    const log = await mockManaged(page, data);
    await page.goto(`${base}/#home`);
    await expect(page.locator('[data-slot="managed-home"]')).toBeVisible();
    await openSidebar(page);
    const searches = () =>
      log.v1.filter((r) => r.includes(`/folders/${data.team.id}/principals`));
    const menu = await openFolderMenu(page, "Team Platform");
    await menu.getByRole("menuitem", { name: "Share…" }).click();
    const share = page.getByRole("dialog", { name: "Share “Team Platform”" });
    await expect(share.getByText("Dana Example")).toBeVisible();
    const box = share.getByRole("combobox", {
      name: "Find a colleague by name",
    });
    const status = share.locator('[data-slot="share-search-status"]');
    // The directory-ID field is the fallback for a server without the search (DG-134).
    check(
      `${label}: the search box is offered, and no directory-ID field beside it`,
      (await box.isVisible()) &&
        (await share
          .getByRole("textbox", { name: "Directory object ID" })
          .count()) === 0 &&
        (await share
          .getByRole("heading", { name: "Add by directory ID" })
          .count()) === 0,
    );
    // One character searches nothing; typing on searches once, after the pause.
    await box.pressSequentially("P", { delay: 40 });
    await page.waitForTimeout(700);
    check(
      `${label}: one character sends no search`,
      searches().length === 0 &&
        (await status.innerText()) ===
          "Type at least 2 characters of their name.",
      `${searches().length} searches`,
    );
    await box.pressSequentially("ri", { delay: 60 });
    await expect(share.getByText("Priyanka Shah")).toBeVisible();
    await page.waitForTimeout(500);
    check(
      `${label}: typing is debounced into one search for "Pri", people only, 20 results`,
      searches().length === 1 &&
        searches()[0].endsWith("?query=Pri&type=user&limit=20"),
      searches().join(", "),
    );
    const results = share.getByRole("listbox", { name: "Colleagues found" });
    check(
      `${label}: a colleague who already has access reads "Has access"`,
      (await results
        .locator('[data-slot="share-search-result"]', {
          hasText: "Priya Raman",
        })
        .getByText("Has access", { exact: true })
        .count()) === 1 && (await status.innerText()) === "2 colleagues found.",
      await status.innerText(),
    );
    const fit = await fitsHorizontally(share);
    check(
      `${label}: the dialog fits its content horizontally`,
      fit.worst <= 0.5 && fit.scroll === 0,
      JSON.stringify(fit),
    );
    await shot(page, `${label}-results`);
    if (!full) {
      check(
        `${label}: no page errors`,
        page.errors.length === 0,
        page.errors.join(" | "),
      );
      await page.context().close();
      continue;
    }
    // Add with a role: Contributor, then save. Choosing the role closes the results; going
    // back into the search shows them again.
    await share.getByRole("combobox", { name: "Role", exact: true }).click();
    await page.getByRole("option", { name: "Contributor" }).click();
    await box.click();
    await share.getByRole("option", { name: "Add Priyanka Shah" }).click();
    const added = share.locator('[data-slot="managed-grant"]', {
      hasText: "Priyanka Shah",
    });
    await expect(added).toBeVisible();
    check(
      `${label}: an added result joins the list unsaved, with the chosen role`,
      // DG-506: the state is one muted line; the role is the row's menu button.
      (await added.getByText("New · not shared until Done").count()) === 1 &&
        (
          await added.locator('[data-slot="access-role-menu"]').innerText()
        ).includes("Contributor"),
    );
    check(
      `${label}: adding says so and keeps focus in the search`,
      (await status.innerText()) ===
        "Priyanka Shah added. Press Done to share the folder." &&
        (await box.evaluate((el) => el === document.activeElement)),
      await status.innerText(),
    );
    check(
      `${label}: the added result reads "Added" until saved`,
      (await results
        .locator('[data-slot="share-search-result"]', {
          hasText: "Priyanka Shah",
        })
        .getByText("Added", { exact: true })
        .count()) === 1,
    );
    await shot(page, `${label}-added`);
    // Two people with one name: each shows a short directory ID.
    await box.fill("Alex");
    await expect(share.getByText("2 colleagues found.")).toBeVisible();
    check(
      `${label}: two people with the same name are told apart by directory ID`,
      (await results.getByText(/^Directory ID [0-9a-f]{8}…$/).count()) === 2,
    );
    await shot(page, `${label}-same-name`);
    // No match.
    await box.fill("zzz");
    await expect(
      share.getByText(
        "No colleague matches “zzz”. Check the spelling, or add them by directory ID.",
      ),
    ).toBeVisible();
    check(`${label}: no match says what to do`, true);
    // 429: try again shortly; the box stays.
    data.searchBusy = true;
    await box.fill("Jo");
    await expect(
      share.getByText("Too many searches right now. Try again shortly."),
    ).toBeVisible();
    check(`${label}: 429 asks to try again shortly`, await box.isVisible());
    await shot(page, `${label}-busy`);
    // Done: the added colleague is in the complete grant set.
    await share.getByRole("button", { name: "Done", exact: true }).click();
    await expect(share).toBeHidden();
    const saved = data.savedGrants;
    const priyanka = data.directory[1];
    check(
      `${label}: Done sends the search result as a contributor grant`,
      saved?.grants.some(
        (g) =>
          g.principal.objectId === priyanka.objectId &&
          g.principal.tenantId === TENANT &&
          g.principal.type === "user" &&
          g.role === "contributor",
      ) && saved.grants.length === 4,
      JSON.stringify(saved?.grants?.map((g) => g.role)),
    );
    // No search on this server: hidden, with a note; the ID field keeps working and takes
    // the focus that was in the search box.
    for (const mode of ["method-not-allowed", "not-found", "no-directory"]) {
      data.search = mode;
      const again = await openFolderMenu(page, "Team Platform");
      await again.getByRole("menuitem", { name: "Share…" }).click();
      const dialog = page.getByRole("dialog", {
        name: "Share “Team Platform”",
      });
      const field = dialog.getByRole("combobox", {
        name: "Find a colleague by name",
      });
      await field.fill("Pri");
      const note = dialog.getByText(
        "Searching by name is not available on this server. Add a colleague by their directory object ID instead.",
      );
      await expect(note).toBeVisible();
      const idField = dialog.getByRole("textbox", {
        name: "Directory object ID",
      });
      check(
        `${label}: ${mode}: search hidden with a note, focus on the directory ID`,
        (await field.count()) === 0 &&
          (await idField.isVisible()) &&
          (await idField.evaluate((el) => el === document.activeElement)),
      );
      await idField.fill(uuid());
      await dialog.getByRole("button", { name: "Add", exact: true }).click();
      check(
        `${label}: ${mode}: adding by directory ID still works`,
        (await dialog.getByText(/^Directory ID [0-9a-f]{8}…$/).count()) === 1,
      );
      if (mode === "method-not-allowed")
        await shot(page, `${label}-search-unavailable`);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    // A 401 from the search: the session ended, so the sign-in screen replaces the page.
    data.search = "signed-out";
    const last = await openFolderMenu(page, "Team Platform");
    await last.getByRole("menuitem", { name: "Share…" }).click();
    await page
      .getByRole("dialog", { name: "Share “Team Platform”" })
      .getByRole("combobox", { name: "Find a colleague by name" })
      .fill("Pri");
    await expect(page.locator('[data-slot="sign-in-screen"]')).toBeVisible();
    check(
      `${label}: a 401 from the search ends the session: the sign-in screen, no fallback note`,
      (await page
        .getByText(
          "Searching by name is not available on this server. Add a colleague by their directory object ID instead.",
        )
        .count()) === 0,
    );
    await shot(page, `${label}-signed-out`);
    report.requests[label] = log;
    await page.context().close();
  }
}

/**
 * Folder menus: New folder… (in the New submenu, DG-187) and Delete folder… on owned folders
 * (Personal and Shared with me), never Delete or Share for the Personal root (a fixed folder,
 * DG-126); New folder in a team folder names the person as owner; Delete: 204 (row and Home
 * tile gone, toast, focus on the parent), 409 with the server's sentence, 412 reload, a proxy
 * without the route (bare 404) or 405 as a calm note, and a 401 as a session that ended: the
 * sign-in screen, not the note (DG-278).
 */
async function managedFolderActions(browser) {
  for (const [size, theme] of VARIANTS) {
    const full = size === "desktop" && theme === LIGHT_THEME;
    const label = `folder-actions-${variantLabel(size, theme)}`;
    const page = await newPage(browser, size, theme);
    const data = fixtures();
    const log = await mockManaged(page, data);
    await page.goto(`${base}/#home`);
    await expect(page.locator('[data-slot="managed-home"]')).toBeVisible();
    await openSidebar(page);
    // DG-489: Home lists no folders; the folder is a sidebar row.
    await expect(
      page.locator(`[data-managed-folder="${data.sub.id}"]`),
    ).toBeVisible();
    const menus = {
      personal: await page
        .getByRole("button", { name: "Actions for your Personal area" })
        .getAttribute("data-menu-items"),
      architecture: (await folderMenu(page, "Architecture")).items,
      team: (await folderMenu(page, "Team Platform")).items,
      colleague: (await folderMenu(page, "Alice Example’s Personal")).items,
      colleagueSub: (await folderMenu(page, "Deployment designs")).items,
    };
    report.measurements.push({ label: `${label} menus`, menus });
    check(
      `${label}: owned folders offer New folder… and Delete folder…; roots and others' folders do not`,
      menus.personal ===
        "show-in-explorer new-diagram import-file import-folder new-folder new-project new-product new-product-from-catalog" &&
        menus.architecture ===
          "show-in-explorer pin rename move new-diagram import-file import-folder new-folder new-project new-product new-product-from-catalog share publish-folder delete" &&
        menus.team ===
          "show-in-explorer rename move new-diagram import-file import-folder new-folder share delete shared-move" &&
        menus.colleague ===
          "show-in-explorer new-diagram import-file import-folder access shared-move" &&
        menus.colleagueSub ===
          "show-in-explorer new-diagram import-file import-folder access shared-move",
      JSON.stringify(menus),
    );
    const menu = await openFolderMenu(page, "Team Platform");
    const teamNew = await openNewSubmenu(page);
    check(
      `${label}: the Team Platform menu reads New folder… (under New) and Delete folder…`,
      (await teamNew
        .getByRole("menuitem", { name: "New folder…" })
        .isVisible()) &&
        (await menu
          .getByRole("menuitem", { name: "Delete folder…" })
          .isVisible()),
    );
    await shot(page, `${label}-team-menu`);
    // A folder the server refuses (GitHub #16): 409, the dialog stays and shows its sentence.
    await menu.getByRole("menuitem", { name: "Delete folder…" }).click();
    const confirm = page.getByRole("alertdialog", {
      name: "Delete folder “Team Platform”?",
    });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Delete folder" }).click();
    await expect(
      confirm.getByText(
        "Atlas can't move “Team Platform” to the Trash: it holds 1 private document of someone else.",
      ),
    ).toBeVisible();
    check(
      `${label}: 409 keeps the folder and shows what blocks the move`,
      (await confirm.isVisible()) &&
        (await page
          .locator(`[data-managed-folder="${data.team.id}"]`)
          .count()) === 1,
    );
    await shot(page, `${label}-delete-not-empty`);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    if (!full) {
      check(
        `${label}: no page errors`,
        page.errors.length === 0,
        page.errors.join(" | "),
      );
      await page.context().close();
      continue;
    }

    // New folder in a team folder: the person is its owner (from the folder's grants).
    await openFolderMenu(page, "Team Platform");
    const newMenu = await openNewSubmenu(page);
    await newMenu.getByRole("menuitem", { name: "New folder…" }).click();
    const create = page.getByRole("dialog", { name: "New folder" });
    await expect(
      create.getByText(
        "The folder is created inside “Team Platform” with the same access as “Team Platform”. You become its owner.",
      ),
    ).toBeVisible();
    await create.getByLabel("Name").fill("Runbooks");
    await create.getByRole("button", { name: "Create" }).click();
    await expect(create).toBeHidden();
    const body = data.createdFolders?.at(-1);
    const me = data.grants[data.team.id][0].principal;
    const owner = { type: "user", tenantId: TENANT, objectId: me.objectId };
    check(
      `${label}: New folder in a team folder names the person as owner, inherited access`,
      isDeepStrictEqual(body, {
        parentId: data.team.id,
        name: "Runbooks",
        accessMode: "inherited",
        owners: [owner],
        grants: [
          {
            principal: {
              type: "user",
              objectId: me.objectId,
              tenantId: TENANT,
            },
            role: "folder-owner",
          },
        ],
      }),
      JSON.stringify(body),
    );
    const runbooks = data.folders.find((f) => f.name === "Runbooks");
    const runbooksRow = page.locator(`[data-managed-folder="${runbooks.id}"]`);
    await expect(runbooksRow).toBeVisible();
    check(`${label}: the new folder shows under Team Platform`, true);
    await shot(page, `${label}-new-folder`);

    // Delete it by keyboard: menu button, End, Enter; the dialog itself has focus (never a
    // footer button, `src/shell/dialog-shell.tsx`), Tab reaches Delete.
    const { trigger } = await folderMenu(page, "Runbooks");
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("End");
    await expect(
      page.getByRole("menuitem", { name: "Delete folder…" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    const drop = page.getByRole("alertdialog", {
      name: "Delete folder “Runbooks”?",
    });
    await expect(drop).toBeVisible();
    check(
      `${label}: the confirmation opens on the dialog itself, Delete is not one Enter away`,
      await drop.evaluate((el) => el === document.activeElement),
    );
    const deleteButton = drop.getByRole("button", { name: "Delete folder" });
    let tabs = 0;
    while (
      tabs < 5 &&
      !(await deleteButton.evaluate((el) => el === document.activeElement))
    ) {
      await page.keyboard.press("Tab");
      tabs += 1;
    }
    check(
      `${label}: Tab reaches Delete folder`,
      await deleteButton.evaluate((el) => el === document.activeElement),
      `tabs=${tabs}`,
    );
    await page.keyboard.press("Enter");
    await expect(drop).toBeHidden();
    await expect(
      page.getByText("Folder “Runbooks” moved to Trash"),
    ).toBeVisible();
    await page.waitForTimeout(300);
    const del = log.commands.find(
      (c) =>
        c.method === "DELETE" && c.path === `/api/v1/folders/${runbooks.id}`,
    );
    const focused = await page.evaluate(
      () => document.activeElement?.getAttribute("data-managed-folder") ?? null,
    );
    check(
      `${label}: Delete sends DELETE with If-Match and CSRF; the row goes; focus on the parent`,
      del?.ifMatch?.startsWith('"f-new-') &&
        del.csrf === CSRF &&
        (await runbooksRow.count()) === 0 &&
        focused === data.team.id,
      `${del?.ifMatch} focus=${focused}`,
    );
    await shot(page, `${label}-deleted`);

    // A Personal subfolder: deleted from the sidebar, gone from Home too.
    const archMenu = await openFolderMenu(page, "Architecture");
    await archMenu.getByRole("menuitem", { name: "Delete folder…" }).click();
    const archConfirm = page.getByRole("alertdialog", {
      name: "Delete folder “Architecture”?",
    });
    await archConfirm.getByRole("button", { name: "Delete folder" }).click();
    await expect(archConfirm).toBeHidden();
    check(
      `${label}: a deleted Personal folder leaves the sidebar`,
      (await page.locator(`[data-managed-folder="${data.sub.id}"]`).count()) ===
        0,
    );

    // Changed between the ETag read and the delete (412): reload.
    data.folderDelete = "stale";
    const teamMenu = await openFolderMenu(page, "Team Platform");
    await teamMenu.getByRole("menuitem", { name: "Delete folder…" }).click();
    const stale = page.getByRole("alertdialog", {
      name: "Delete folder “Team Platform”?",
    });
    await stale.getByRole("button", { name: "Delete folder" }).click();
    await expect(
      stale.getByText(
        "This folder changed or is no longer available. Reload the folders and try again.",
      ),
    ).toBeVisible();
    await shot(page, `${label}-delete-stale`);
    await stale.getByRole("button", { name: "Reload folders" }).click();
    await expect(stale).toBeHidden();
    check(
      `${label}: 412 offers Reload folders, which closes and reloads`,
      true,
    );

    // A server without the route: a proxy's bare 404 (no contract envelope), or 405. Not a 401:
    // that is a session that ended (DG-278), checked below.
    for (const mode of ["no-route", "method-not-allowed"]) {
      data.folderDelete = mode;
      const m = await openFolderMenu(page, "Team Platform");
      await m.getByRole("menuitem", { name: "Delete folder…" }).click();
      const dialog = page.getByRole("alertdialog", {
        name: "Delete folder “Team Platform”?",
      });
      await dialog.getByRole("button", { name: "Delete folder" }).click();
      const note = dialog.locator('[data-slot="delete-folder-refusal"]');
      await expect(note).toHaveText(
        "Deleting folders is not available on this server yet.",
      );
      check(
        `${label}: ${mode}: a calm "not available" note, not an error`,
        (await note.getAttribute("role")) === "status" &&
          (await page
            .locator(`[data-managed-folder="${data.team.id}"]`)
            .count()) === 1,
      );
      if (mode === "no-route") await shot(page, `${label}-delete-unavailable`);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      await page.waitForTimeout(350);
      const back = await page.evaluate(
        () => document.activeElement?.getAttribute("aria-label") ?? null,
      );
      check(
        `${label}: ${mode}: closing the dialog returns focus to the folder's "…" button`,
        back === "Actions for folder Team Platform",
        String(back),
      );
    }
    check(
      `${label}: no local-mode request`,
      log.local.length === 0,
      log.local.join(", "),
    );
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    // Last, since it ends the session: a 401 from the delete is the sign-in screen (DG-278).
    data.folderDelete = "signed-out";
    const last = await openFolderMenu(page, "Team Platform");
    await last.getByRole("menuitem", { name: "Delete folder…" }).click();
    await page
      .getByRole("alertdialog", { name: "Delete folder “Team Platform”?" })
      .getByRole("button", { name: "Delete folder" })
      .click();
    await expect(page.locator('[data-slot="sign-in-screen"]')).toBeVisible();
    check(
      `${label}: a 401 from the delete ends the session: the sign-in screen, no "not available" note`,
      (await page.getByText(FOLDER_DELETE_UNAVAILABLE).count()) === 0,
    );
    await shot(page, `${label}-delete-signed-out`);
    report.requests[label] = log;
    await page.context().close();
  }
}

const FOLDER_DELETE_UNAVAILABLE =
  "Deleting folders is not available on this server yet.";

/**
 * Settings → Personal → API keys re-read: on opening Settings, on returning to the Personal
 * tab, after create and revoke, and on window focus, so "Last used" is current.
 */
async function managedKeysRefresh(browser) {
  const label = "managed-keys-refresh";
  const page = await newPage(browser, "desktop");
  const data = fixtures();
  const log = await mockManaged(page, data);
  await page.goto(`${base}/#home`);
  await expect(page.locator('[data-slot="managed-home"]')).toBeVisible();
  const reads = () =>
    log.v1.filter((r) => r === "GET /api/v1/me/api-keys").length;
  const before = reads();
  let dialog = await openSettings(page, ACCOUNT_ROW);
  await expect(dialog.getByText("2 of 5 active keys")).toBeVisible();
  const opened = reads();
  check(
    `${label}: opening Settings reads the keys`,
    opened > before,
    `${before}→${opened}`,
  );
  const build = dialog.locator('[data-slot="api-key"]', {
    hasText: "Build agent",
  });
  check(
    `${label}: before use, Build agent reads "Never"`,
    (await build.getByText("Never", { exact: true }).count()) === 1,
  );
  // The key is used from a terminal; the person comes back to the window.
  const usedAt = "2026-10-04T10:05:00Z";
  data.keyList = data.keyList.map((key) =>
    key.name === "Build agent" ? { ...key, lastUsedAt: usedAt } : key,
  );
  await page.waitForTimeout(1100);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(build.locator(`time[datetime="${usedAt}"]`)).toBeVisible();
  const focused = reads();
  check(
    `${label}: window focus reads the keys again and shows Last used`,
    focused > opened &&
      (await build.getByText("Never", { exact: true }).count()) === 0,
    `${opened}→${focused}`,
  );
  check(
    `${label}: the shown list stays on screen during a re-read`,
    (await dialog.getByText("Loading your API keys…").count()) === 0,
  );
  await shot(page, `${label}-last-used`);
  // Back to Personal from another section.
  await dialog
    .getByRole("tab", { name: "MCP connection", exact: true })
    .click();
  await page.waitForTimeout(300);
  const onMcp = reads();
  await dialog.getByRole("tab", { name: "Personal", exact: true }).click();
  await expect(dialog.getByText("2 of 5 active keys")).toBeVisible();
  await page.waitForTimeout(300);
  check(
    `${label}: selecting Personal reads the keys again`,
    reads() > onMcp,
    `${onMcp}→${reads()}`,
  );
  // After a revoke and after a create.
  let mark = reads();
  await dialog.getByRole("button", { name: "Revoke Build agent" }).click();
  await page
    .getByRole("alertdialog", { name: "Revoke “Build agent”?" })
    .getByRole("button", { name: "Revoke key" })
    .click();
  await expect(dialog.getByText("1 of 5 active keys")).toBeVisible();
  await page.waitForTimeout(300);
  check(
    `${label}: a revoke reads the keys again`,
    reads() > mark,
    `${mark}→${reads()}`,
  );
  mark = reads();
  await dialog.getByRole("button", { name: "Create key…" }).click();
  const create = page.getByRole("dialog", { name: "Create an API key" });
  await create.getByLabel("Name").fill("Laptop");
  await create.getByRole("button", { name: "Create key" }).click();
  const secret = page.getByRole("dialog", { name: "Copy your new API key" });
  await expect(secret).toBeVisible();
  await page.waitForTimeout(300);
  check(
    `${label}: a create reads the keys again`,
    reads() > mark,
    `${mark}→${reads()}`,
  );
  await secret.getByRole("button", { name: "Done" }).click();
  await expect(dialog.getByText("2 of 5 active keys")).toBeVisible();
  // Closing and opening Settings again reads them once more.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  mark = reads();
  dialog = await openSettings(page, ACCOUNT_ROW);
  await expect(dialog.getByText("2 of 5 active keys")).toBeVisible();
  check(
    `${label}: reopening Settings reads the keys again`,
    reads() > mark,
    `${mark}→${reads()}`,
  );
  check(
    `${label}: no page errors`,
    page.errors.length === 0,
    page.errors.join(" | "),
  );
  report.requests[label] = log;
  await page.context().close();
}

// ── Layout guarantees on every section (owner requirements of 2026-10-04) ────────────────

/**
 * The widest overlay scrollbar the pane must leave room for (macOS draws its overlay
 * scrollbar up to about 15px wide while hovered; phones draw thinner ones).
 */
const OVERLAY_SCROLLBAR = 15;

/**
 * Owner report of 2026-10-04: the pane's scrollbar covered the right edge of the MCP code
 * boxes. Every visible element in the pane must end left of the scrollbar: of a classic one
 * (`offsetWidth - clientWidth`, kept by `scrollbar-gutter: stable`) and of an overlay one
 * (`OVERLAY_SCROLLBAR` wide, drawn over the pane's right edge). Headless Chromium hides
 * scrollbars, so both are measured from the pane's geometry rather than seen.
 */
async function scrollbarClearance(page) {
  return page.evaluate((overlay) => {
    const pane = document.querySelector("[data-settings-pane]");
    const box = pane.getBoundingClientRect();
    const classic = pane.offsetWidth - pane.clientWidth;
    const limit = box.right - Math.max(classic, overlay);
    let right = -Infinity;
    let widest = "";
    for (const el of pane.querySelectorAll("*")) {
      const b = el.getBoundingClientRect();
      if (b.width <= 1 || b.height <= 1) continue;
      if (getComputedStyle(el).visibility === "hidden") continue;
      if (b.right > right) {
        right = b.right;
        widest = `${el.tagName.toLowerCase()}${el.dataset.slot ? `[${el.dataset.slot}]` : ""}`;
      }
    }
    return {
      paneRight: Math.round(box.right),
      classic,
      limit: Math.round(limit * 10) / 10,
      contentRight: Math.round(right * 10) / 10,
      widest,
      gutter: getComputedStyle(pane).scrollbarGutter,
    };
  }, OVERLAY_SCROLLBAR);
}

/** Where the dialog, its navigation and its content pane are, and what scrolled. */
async function settingsGeometry(page) {
  return page.evaluate(() => {
    const rect = (element) => {
      const r = element.getBoundingClientRect();
      return {
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    };
    const pane = document.querySelector("[data-settings-pane]");
    const nav = document.querySelector('[data-slot="settings-nav"]');
    const list = nav.querySelector('[role="tablist"]');
    const dialog = document.querySelector('[data-slot="settings-dialog"]');
    return {
      dialog: rect(dialog),
      nav: rect(nav),
      list: rect(list),
      pane: rect(pane),
      paneScroll: Math.round(pane.scrollTop),
      scrollable: pane.scrollHeight > pane.clientHeight + 1,
      navScroll: Math.round(nav.scrollTop),
      dialogScroll: Math.round(dialog.scrollTop),
      pageScroll: Math.round(
        window.scrollY || document.scrollingElement?.scrollTop || 0,
      ),
      paneOverflow: getComputedStyle(pane).overflowY,
      paneOverscroll: getComputedStyle(pane).overscrollBehaviorY,
      dialogOverflow: getComputedStyle(dialog).overflowY,
      orientation: list.getAttribute("aria-orientation"),
    };
  });
}

/**
 * Every section: the dialog keeps one size; the mouse wheel over the content pane scrolls the
 * pane and nothing else (navigation, dialog and page stay put); the wheel over the navigation
 * moves nothing; on a phone the horizontal tab bar stays above the content.
 */
async function layoutGuarantees(page, dialog, label, phone) {
  const names = await dialog.getByRole("tab").allInnerTexts();
  const sizes = {};
  for (const name of names) {
    const slug = name.replaceAll(" ", "-").toLowerCase();
    await dialog.getByRole("tab", { name, exact: true }).click();
    await page.waitForTimeout(450);
    const before = await settingsGeometry(page);
    sizes[name] = `${before.dialog.width}x${before.dialog.height}`;
    await shot(page, `${label}-${slug}`);
    const clearance = await scrollbarClearance(page);
    report.measurements.push({
      label: `${label} ${name} scrollbar`,
      clearance,
    });
    check(
      `${label}: ${name}: content ends left of the scrollbar (classic or overlay)`,
      clearance.gutter === "stable" &&
        clearance.contentRight <= clearance.limit,
      `content right ${clearance.contentRight} (${clearance.widest}), limit ${clearance.limit}, pane right ${clearance.paneRight}, classic ${clearance.classic}px`,
    );
    const pane = await page.locator("[data-settings-pane]").boundingBox();
    await page.mouse.move(
      pane.x + pane.width / 2,
      pane.y + Math.min(pane.height / 2, 200),
    );
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(500);
    const wheeled = await settingsGeometry(page);
    const nav = await page.locator('[data-slot="settings-nav"]').boundingBox();
    await page.mouse.move(
      nav.x + Math.min(nav.width / 2, 60),
      nav.y + Math.min(nav.height / 2, 20),
    );
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(500);
    const navWheeled = await settingsGeometry(page);
    report.measurements.push({
      label: `${label} ${name} layout`,
      before,
      wheeled,
      navWheeled,
    });
    const still = (b) =>
      b.dialog.top === before.dialog.top &&
      b.dialog.height === before.dialog.height &&
      b.nav.top === before.nav.top &&
      b.list.top === before.list.top &&
      b.dialogScroll === 0 &&
      b.pageScroll === 0 &&
      b.navScroll === 0;
    check(
      `${label}: ${name}: the wheel scrolls the content pane and nothing else`,
      before.paneScroll === 0 &&
        (before.scrollable
          ? wheeled.paneScroll > 0
          : wheeled.paneScroll === 0) &&
        still(wheeled),
      `pane ${before.paneScroll}→${wheeled.paneScroll} (scrollable ${before.scrollable}), dialog ${before.dialog.top}/${wheeled.dialog.top}, nav ${before.nav.top}/${wheeled.nav.top}, page ${wheeled.pageScroll}`,
    );
    check(
      `${label}: ${name}: the wheel over the navigation moves nothing`,
      still(navWheeled) && navWheeled.paneScroll === wheeled.paneScroll,
      `pane ${wheeled.paneScroll}→${navWheeled.paneScroll}, nav ${navWheeled.navScroll}`,
    );
    check(
      `${label}: ${name}: only the pane is a scroll container, its overscroll contained`,
      wheeled.paneOverflow === "auto" &&
        wheeled.paneOverscroll === "contain" &&
        wheeled.dialogOverflow === "hidden",
    );
    if (phone)
      check(
        `${label}: ${name}: the tab bar stays on top of the scrolled content`,
        navWheeled.orientation === "horizontal" &&
          navWheeled.list.top === before.list.top &&
          navWheeled.list.bottom <= navWheeled.pane.top + 1,
        `bar ${navWheeled.list.top}-${navWheeled.list.bottom}, pane from ${navWheeled.pane.top}`,
      );
    if (before.scrollable) await shot(page, `${label}-${slug}-scrolled`);
  }
  report.measurements.push({ label, sizes });
  const unique = new Set(Object.values(sizes));
  check(
    `${label}: dialog size identical on every section`,
    unique.size === 1,
    [...unique].join(", "),
  );
  return names;
}

/** The layout guarantees for an administrator (all seven sections), 2 sizes x 2 themes. */
async function managedLayout(browser) {
  for (const [size, theme] of [
    ["desktop", LIGHT_THEME],
    ["desktop", DARK_THEME],
    ["phone", LIGHT_THEME],
    ["phone", DARK_THEME],
  ]) {
    const label = `layout-${SIZES[size].width}x${SIZES[size].height}-${theme === DARK_THEME ? "dark" : "bright"}`;
    const page = await newPage(browser, size, theme);
    await mockManaged(page, fixtures({ admin: true }));
    await page.goto(`${base}/#home`);
    const dialog = await openSettings(page, ACCOUNT_ROW);
    const applied = await page.evaluate(
      () => document.documentElement.dataset.theme,
    );
    check(`${label}: theme ${theme} applied`, applied === theme, applied);
    const names = await layoutGuarantees(page, dialog, label, size === "phone");
    check(
      `${label}: every section, Administration included`,
      names.join("|") ===
        "Personal|Activity|MCP connection|Access|Shortcuts|About Atlas|Users|Statistics|Feedback|Announcements|Sign-in|Audit|Provisioning|Public",
      names.join("|"),
    );
    check(
      `${label}: no page errors`,
      page.errors.length === 0,
      page.errors.join(" | "),
    );
    await page.context().close();
  }
}

const browser = await chromium.launch();
try {
  const only = process.env.ONLY;
  const steps = {
    sessionlessPreview,
    signInNotices,
    managedEmployee,
    managedHomeLanding,
    managedKeysStates,
    managedKeysLink,
    managedKeysDropped,
    managedAdministrator,
    managedAdminGuards,
    managedAdministratorPhone,
    managedDarkDesktop,
    managedLayout,
    managedShareSearch,
    managedFolderActions,
    managedKeysRefresh,
  };
  for (const [name, step] of Object.entries(steps)) {
    if (only && !only.split(",").includes(name)) continue;
    console.log(`\n== ${name}`);
    try {
      await step(browser);
    } catch (error) {
      check(`${name} ran to completion`, false, error.message.split("\n")[0]);
    }
  }
} finally {
  await browser.close();
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  const failed = report.checks.filter((c) => !c.ok);
  console.log(
    `\n${report.checks.length - failed.length}/${report.checks.length} checks passed; ${report.screenshots.length} screenshots in ${out}`,
  );
}
