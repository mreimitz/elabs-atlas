// DG-325: hosted Atlas's Design area (overview, Themes, Artwork, Story designs, Document designs
// and the read screens of their entries) in a real browser, on the harness tests/design-area/
// served by a throwaway Vite server (port 5310 + the local testPortOffset, ATLAS_DESIGN_AREA_PORT; never a dev server's port). No
// Docker, no Atlas server: the page is the hosted `DesignAreaPage` with the real managed client,
// and the test answers every `/api/` request (request interception) with bodies the managed API
// contract accepts (each is validated against schema/managed-api.v1.json before it is served).
// The designs are the release's own: the shipped theme and document designs exactly as the
// release seed publishes them (`starterDesignContent`), and the corporate story design, which
// reaches the Story designs section with DG-323's story design move.
//
// - Reader (Chris): every section and every entry's read screen, with no create action, no Set
//   as default, no "restricted" notice and no edit control.
// - Section owner (Dana, Document designs): the server's hint names Document designs only, and
//   "New draft" shows in that section alone (DG-326).
// - Administrator (Erin): "New draft" in every section with a version to start from, Set as default on every published entry that
//   is not the default (none on the default, none on a phone), in the title row and off the
//   picture; using it sends `{kind, name}` and moves the Default badge.
// - Stored looks: the story screen opens on the design's first layout, with its presenter and date
//   as text fields and its stored artwork; Plain and Whitepaper draw different pictures; a zone
//   never lets its content out of its box; the Versions tab reads a date and no empty note.
// - Real slide: for each of the stored story design's layouts, the canvas against a slide the engine
//   rendered from the same YAML (ground, every picture's box and flip, every zone's box and type).
// - First view: the overview is ready under 1 s after the address is opened, measured on the page
//   built as the product is built (helpers/built-page.mjs), with a mocked server. Real server
//   times belong to DG-625.
// - Every state: loading (the area's read held), error (its read refused, then Retry), a part
//   failing (Set as default refused: an error toast, the badge stays), empty (no design
//   published), filled, read-only (each entry), and the area not opened yet (404).
// - Keyboard: the overview's cards are reached with Tab with a visible focus ring (3:1 against
//   the page), Enter opens a section, the phone's sections sheet closes with Escape and gives
//   focus back. Text contrast AA (4.5:1, 3:1 for large text) on every screen, light and dark.
//   Reduced motion: the cards do not move.
// - At 390 px no screen scrolls sideways, light and dark. No page or console error.
// - ATLAS_DESIGN_AREA_SHOTS=<dir> saves every screen in light and dark at 1280 and 390, filled
//   and empty, and each state.
// - ATLAS_DESIGN_AREA_ONLY=<text> runs only the checks whose name contains it.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { serveBuiltPage } from "./helpers/built-page.mjs";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";
import { withoutUsage } from "./helpers/design-system-without-usage.mjs";
import { contrastProblems, focusRing } from "./helpers/browser-a11y.mjs";
import { starterDesignContent } from "../build-managed.mjs";
import { designSrc } from "../../server/managed/design-files.mjs";
import { documentsPart } from "../../server/managed/design-system-documents-diagrams.mjs";
import { MAX_LABEL as MAX_SLIDES_LABEL } from "../../server/managed/design-system-slides.mjs";
import { measureContrast } from "../../src/spec/colour-contrast.mjs";
import { buildPreview } from "../../server/managed/story-preview.mjs";
import { presentationStylesheet } from "../../server/managed/story-render.mjs";
import {
  releaseDesignFile,
  releaseDesignText,
} from "./helpers/release-design.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";
import { testPort, localSettings } from "../../server/local-settings.mjs";
const DEV_SERVER_PORTS = (({ devPort, previewPort, serverPort }) => [
  devPort,
  previewPort,
  serverPort,
])(localSettings());

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_DESIGN_AREA_PORT ?? testPort(5310));
if (DEV_SERVER_PORTS.includes(port))
  throw new Error(
    "That port belongs to a dev server (the pack's local settings); choose another.",
  );
const shots = process.env.ATLAS_DESIGN_AREA_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const only = process.env.ATLAS_DESIGN_AREA_ONLY ?? null;

// ── The release's designs, as the seeded tenant publishes them ─────────────────────────────

const PEOPLE = {
  erin: {
    id: "00000000-0000-4000-8000-00000000e001",
    displayName: "Erin Admin",
  },
  dana: {
    id: "00000000-0000-4000-8000-00000000d001",
    displayName: "Dana Owner",
  },
  chris: {
    id: "00000000-0000-4000-8000-00000000c001",
    displayName: "Chris Reader",
  },
};
const id = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const FOLDERS = {
  root: id(0x100),
  themes: id(0x101),
  stories: id(0x102),
  documents: id(0x103),
};
const SLOTS = {
  themes: "design-themes",
  stories: "design-stories",
  documents: "design-documents",
};
const KINDS = {
  themes: "theme",
  stories: "story-template",
  documents: "document-design",
};
const NAME_KEYS = { themes: "theme", stories: "template", documents: "design" };
/** DG-619: the picture the mocked design-system read's artwork addresses answer with. */
const ARTWORK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#6b7280"/></svg>';

// The active pack's corporate story design when its starters ship one, else the frozen 1.1.2
// corporate design (a test fixture), so the scenario runs under every organization pack.
async function corporateStoryText() {
  const pack = loadOrganizationPack({ root });
  const file = pack.manifest.starters?.folder
    ? join(
        pack.directory,
        pack.manifest.starters.folder,
        "templates/corporate.story-template.yaml",
      )
    : null;
  return file && existsSync(file) ? readFile(file, "utf8") : CORPORATE_1_1_2;
}

const shipped = await starterDesignContent(root);
const storyText = await corporateStoryText();
// The stored pictures that design draws, read from its own text so the stored-looks checks hold
// under every pack: a picture is drawn by its `design/<slug>` slug (`placedArtwork` in
// src/design/design-source.ts), the master's art zones are its placed `fixed` zones that name
// an `artwork`, and a layout draws its first artwork variant.
const storyDesign = parse(storyText);
const storySlugOf = (key) => {
  const ref = storyDesign.artwork?.[key]?.ref;
  return typeof ref === "string" && ref.startsWith("design/")
    ? ref.slice("design/".length)
    : undefined;
};
const storyMasterArt = Object.entries(storyDesign.fixed ?? {})
  .filter(
    ([, zone]) =>
      typeof zone?.artwork === "string" &&
      ["x", "y", "w", "h"].every((side) => typeof zone[side] === "number"),
  )
  .map(([id, zone]) => ({ id, slug: storySlugOf(zone.artwork) }))
  .filter((zone) => zone.slug);
const storyCover = storyDesign.layouts?.cover ?? {};
const storyCoverArt = Array.isArray(storyCover.artwork)
  ? storySlugOf(storyCover.artwork[0])
  : undefined;
const DESIGNS = [];
let next = 0x200;
for (const [path, text] of shipped) {
  const section = path.startsWith("designs/themes/")
    ? "themes"
    : path.startsWith("designs/document-designs/")
      ? "documents"
      : null;
  if (section) DESIGNS.push({ section, text });
}
DESIGNS.push({ section: "stories", text: storyText });
for (const design of DESIGNS) {
  const manifest = parse(design.text);
  design.id = id(next++);
  design.publicationId = id(next++);
  design.revisionId = id(next++);
  design.name = manifest[NAME_KEYS[design.section]];
  design.title = manifest.label ?? design.name;
}
const byName = (section, name) =>
  DESIGNS.find((d) => d.section === section && d.name === name);
assert.ok(
  byName("themes", "corporate"),
  "the release ships the corporate theme",
);
assert.ok(byName("documents", "plain") && byName("documents", "whitepaper"));
assert.ok(byName("stories", "corporate"));

const FIRST_DEFAULTS = {
  theme: byName("themes", "corporate").id,
  "story-template": byName("stories", "corporate").id,
  "document-design": byName("documents", "plain").id,
};

function valid(name, body) {
  const validate = managedValidator(name);
  assert.ok(
    validate(body),
    `${name} fixture: ${JSON.stringify(validate.errors?.slice(0, 3))}`,
  );
  return body;
}

const folder = (key, parentId, name, slot) => ({
  id: FOLDERS[key],
  parentId,
  name,
  accessMode: "inherited",
  ownerIds: [PEOPLE.erin.id],
  policyRevision: "1",
  slot,
});

const ROLES = {
  admin: {
    administrator: true,
    changes: { themes: true, stories: true, documents: true },
  },
  owner: {
    administrator: false,
    changes: { themes: false, stories: false, documents: true },
  },
  reader: {
    administrator: false,
    changes: { themes: false, stories: false, documents: false },
  },
};

function designArea(role, defaults) {
  return valid("DesignArea", {
    root: folder("root", null, "Design", "design-root"),
    children: {
      items: [
        folder("themes", FOLDERS.root, "Themes", SLOTS.themes),
        folder("stories", FOLDERS.root, "Story designs", SLOTS.stories),
        folder("documents", FOLDERS.root, "Document designs", SLOTS.documents),
      ],
      nextCursor: null,
    },
    viewer: {
      administrator: ROLES[role].administrator,
      sections: ["themes", "stories", "documents"].map((section) => ({
        folderId: FOLDERS[section],
        changes: ROLES[role].changes[section],
        owners:
          section === "documents" ? [PEOPLE.erin, PEOPLE.dana] : [PEOPLE.erin],
      })),
    },
    defaults,
    packages: [
      {
        documentId: SYSTEM_ID,
        name: "corporate",
        label: "Corporate",
        version: "1.4.0",
        publicationId: SYSTEM_PUBLICATION,
        members: systemMembers(),
      },
    ],
  });
}

/** The long name the `long-name` scenario gives every design. */
const longNamed = (design) => {
  const title = `${design.title} for the northern region with every appendix, annex and supplementary reference table kept together, along with the regional rollout notes of each quarter so far and the people who wrote them`;
  return {
    ...design,
    title,
    text: design.text.replace(/^label: .*$/m, `label: ${title}`),
  };
};

const item = (design) => ({
  id: design.id,
  folderId: FOLDERS[design.section],
  title: design.title,
  kind: KINDS[design.section],
  owner: PEOPLE.erin,
  publicationId: design.publicationId,
  publicationNumber: 1,
  publishedAt: "2026-11-08T09:00:00.000Z",
  displayMetadataStatus: "recorded",
});

function published(design) {
  return valid("PublishedDocument", {
    document: item(design),
    publication: {
      id: design.publicationId,
      documentId: design.id,
      number: 1,
      revisionId: design.revisionId,
      author: PEOPLE.erin,
      approver: PEOPLE.erin,
      createdAt: "2026-11-08T09:00:00.000Z",
      rendererVersion: "atlas-1",
      title: design.title,
      kind: KINDS[design.section],
      displayMetadataStatus: "recorded",
    },
    snapshot: {
      root: {
        snapshotId: `snapshot:${design.revisionId.replaceAll("-", "")}`,
        revisionId: design.revisionId,
        yaml: design.text,
        schemaVersion: "1",
        contentHash: `sha256:${"a".repeat(64)}`,
        valid: true,
        diagnostics: [],
      },
      components: [],
      catalog: [],
      assets: [],
      rendererVersion: "atlas-1",
      manifestVersion: 2,
      manifestHash: `sha256:${"a".repeat(64)}`,
    },
    access: { role: "reader", capabilities: {}, boundaryId: null },
  });
}

// ── The server, answered by interception ──────────────────────────────────────────────────

/**
 * Answers the page's `/api/` requests as the hosted server would for `role`. `scenario`:
 * `filled` (every design published), `empty` (none), `absent` (no administrator opened the
 * area yet: 404), `error` (the area's read refused until `recover()`), `hold` (the area's read
 * waits until `release()`), `default-fails` (Set as default refused), `long-name` (every design
 * with a very long name). `shell`: the page stands in the app's shell, which reads for itself.
 */
async function serve(page, { role, scenario = "filled", shell = false }) {
  const nothing = scenario === "empty" || scenario === "hold-empty";
  const state = {
    defaults: nothing ? emptyDefaults() : { ...FIRST_DEFAULTS },
    failing: scenario === "error",
    puts: [],
    unexpected: [],
    // DG-619: the full systems list (it counts every system's usage on the server) and the
    // names-only list the sidebar reads, each read counted.
    listReads: 0,
    nameReads: 0,
    release: null,
  };
  const held = new Promise((resolve) => (state.release = resolve));
  if (!scenario.startsWith("hold")) state.release();
  const json = (route, status, body) =>
    route.fulfill({
      status,
      contentType: "application/json",
      headers: { "cache-control": "no-store", etag: '"1"' },
      body: JSON.stringify(body),
    });
  const refusal = (code, error) => ({ code, error, requestId: "test" });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (
      method === "GET" &&
      (path === "/api/v1/shared" || path === "/api/v1/folders")
    )
      return json(route, 200, { items: [], nextCursor: null });
    if (method === "GET" && path === "/api/v1/shared/folders")
      return json(route, 200, { items: [] });
    if (path.startsWith("/api/avatars/"))
      return route.fulfill({ status: 404, body: "" });
    if (method === "GET" && path === "/api/v1/design-area") {
      await held;
      if (state.failing)
        return json(route, 503, refusal("unavailable", "Unavailable."));
      if (scenario === "absent")
        return json(route, 404, refusal("not-found", "Not found."));
      return json(route, 200, designArea(role, state.defaults));
    }
    if (method === "GET" && path.startsWith("/api/v1/design-systems")) {
      // DG-603: the design systems read, answered from the typed fixtures the unit tests use.
      const fixtures = await server.ssrLoadModule(
        "/src/design/design-system-fixtures.ts",
      );
      const id = decodeURIComponent(path.split("/")[4] ?? "");
      if (!id && url.searchParams.get("view") === "names") {
        state.nameReads += 1;
        return json(route, 200, fixtures.FIXTURE_DESIGN_SYSTEM_NAMES);
      }
      if (!id) {
        state.listReads += 1;
        return json(route, 200, fixtures.FIXTURE_DESIGN_SYSTEMS);
      }
      const shared = fixtures.fixtureDesignSystem(id);
      const found = shared ? structuredClone(shared) : null;
      if (found && id === SYSTEM_ID) {
        found.members = systemMembers().map(
          ({ changed: _changed, ...member }) => ({
            ...member,
            label: member.name,
          }),
        );
        // DG-619: the read's Slides and Documents parts name the designs the area read lists as
        // the system's members (the corporate story design, Whitepaper), so the two reads agree:
        // Plain is in no package here, and reached through `unfiled`. The long-name scenario
        // names them as the library read does.
        const named = (design) =>
          scenario === "long-name" ? longNamed(design) : design;
        const story = named(byName("stories", "corporate"));
        found.slides = {
          ...found.slides,
          designs: found.slides.designs.slice(0, 1).map((design) => ({
            ...design,
            documentId: story.id,
            name: story.name,
            // The server clips a part's label to 80 characters (design-system-slides.mjs), and
            // the client refuses a longer one: the long-name scenario's title is clipped here too.
            label: [...story.title].slice(0, MAX_SLIDES_LABEL).join(""),
          })),
        };
        // The Whitepaper part is read from the stored design by the server's own reader, so its
        // pages draw the design's own art (the light streak, the data lines), as hosted does.
        const paper = named(byName("documents", "whitepaper"));
        const [{ version }] = found.documents.designs.filter(
          (design) => design.name === paper.name,
        );
        found.documents = documentsPart({
          members: [
            {
              kind: "document-design",
              documentId: paper.id,
              name: paper.name,
              label: paper.title,
              version,
            },
          ],
          manifestOf: () => parse(paper.text),
        });
      }
      // DG-625: the page draws from the answer without counts, then reads the whole one.
      const plain = url.searchParams.get("view") === "without-usage";
      return found
        ? json(route, 200, plain ? withoutUsage(found) : found)
        : json(route, 404, refusal("not-found", "Not found."));
    }
    if (method === "GET" && path === "/api/v1/library") {
      const folderId = url.searchParams.get("folderId");
      const items = nothing
        ? []
        : DESIGNS.filter((d) => FOLDERS[d.section] === folderId)
            .map((d) => (scenario === "long-name" ? longNamed(d) : d))
            .map(item);
      return json(
        route,
        200,
        valid("PublishedDocumentPage", { items, nextCursor: null }),
      );
    }
    const publishedPath = path.match(
      /^\/api\/v1\/documents\/([0-9a-f-]{36})\/published$/,
    );
    if (method === "GET" && publishedPath) {
      const design = DESIGNS.find((d) => d.id === publishedPath[1]);
      return design
        ? json(
            route,
            200,
            published(scenario === "long-name" ? longNamed(design) : design),
          )
        : json(route, 404, refusal("not-found", "Not found."));
    }
    if (method === "GET" && path === "/api/auth/csrf")
      return json(route, 200, valid("CsrfToken", { token: "c".repeat(43) }));
    if (method === "PUT" && path === "/api/v1/admin/design-defaults") {
      const body = JSON.parse(request.postData() ?? "{}");
      valid("DesignDefaultRequest", body);
      state.puts.push(body);
      if (!ROLES[role].administrator)
        return json(route, 404, refusal("not-found", "Not found."));
      if (scenario === "default-fails")
        return json(route, 503, refusal("unavailable", "Unavailable."));
      const section = Object.keys(KINDS).find((k) => KINDS[k] === body.kind);
      const design = byName(section, body.name);
      if (!design)
        return json(
          route,
          409,
          refusal("design-not-published", "Not published."),
        );
      state.defaults = { ...state.defaults, [body.kind]: design.id };
      return json(route, 200, valid("DesignDefaults", state.defaults));
    }
    if (method === "GET" && path === "/api/v1/proposals")
      return json(route, 200, { items: [], nextCursor: null });
    if (method === "GET" && path === "/api/v1/theme-artwork")
      // DG-619: the fixtures address their pictures here (format svg); a plain picture stands
      // in, so the cards draw a picture and not the name tile shown when one will not load.
      return route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        headers: { "cache-control": "no-store" },
        body: ARTWORK_SVG,
      });
    if (!(shell && method === "GET" && SHELL_READS.has(path)))
      state.unexpected.push(`${method} ${path}`);
    return json(route, 404, refusal("not-found", "Not found."));
  });
  return {
    state,
    recover: () => (state.failing = false),
  };
}

/**
 * DG-619: what the app's shell reads on any page, the Design area's included. The sidebar draws
 * the Personal, Shared, Public and Catalog branches (`ManagedNavigation`), and its catalog tree
 * and search read the catalog once per page load (`catalog-service.ts`); the bell reads its count
 * and the tab opens its change stream. None is the list of design systems, which `listReads`
 * counts. They are refused as a server without those areas refuses them, so the sidebar holds the
 * Design branch alone. Without the shell, and for any other path, a read is still unexpected.
 */
const SHELL_READS = new Set([
  "/api/catalog/all",
  "/api/v1/personal",
  "/api/v1/public",
  "/api/v1/catalog-area",
  "/api/v1/shared/documents",
  "/api/v1/me/inbox/unread",
  "/api/v1/events",
  // The person's own profile (the sidebar's account entry) and what search offers as recent.
  "/api/me/profile",
  "/api/v1/me/recent",
]);

/**
 * DG-619: the most a one-row toolbar may stand: the pack's own bar (`h-header`, its
 * `--header-size` in `--spacing` steps of 4 px, as the hosted walk measures it since DG-359) and
 * its 1 px line. The bar's height is fixed on the design pages, so neither a second row nor a
 * name that wraps makes it taller: `oneRowToolbar` checks for both itself.
 */
const TOOLBAR_LIMIT = await (async () => {
  const pack = loadOrganizationPack({ root });
  const { schemes } = JSON.parse(
    await readFile(join(pack.directory, pack.manifest.theme.tokens), "utf8"),
  );
  const sizes = new Set(
    ["light", "dark"].map((scheme) =>
      Number(schemes[scheme].tokens["--header-size"]),
    ),
  );
  const [size] = sizes;
  assert.ok(sizes.size === 1 && size > 0, "one --header-size in both schemes");
  return size * 4 + 1;
})();

function emptyDefaults() {
  return { theme: null, "story-template": null, "document-design": null };
}

// ── Browser ───────────────────────────────────────────────────────────────────────────────

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/design-area/index.html"],
  },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/tests/design-area/index.html`;
const browser = await chromium.launch();
let failed = false;

/**
 * A check that cannot apply under the active pack (its pieces are not in the catalog) throws
 * this before opening a page; it prints as a named SKIP, never as a pass.
 */
class Skip extends Error {}

async function check(name, fn) {
  if (only && !name.includes(only)) return;
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    if (error instanceof Skip) {
      console.log(`ok - ${name} # SKIP ${error.message}`);
      return;
    }
    failed = true;
    console.log(`not ok - ${name}`);
    console.log(
      `  ${String(error?.stack ?? error)
        .split("\n")
        // DG-619: room for a whole list of differences; six lines hid all but its first two.
        .slice(0, 40)
        .join("\n  ")}`,
    );
  }
}

const IGNORED = [
  /\/api\/avatars\//,
  // The refusals the scenarios answer on purpose (404 absent area, 503 error, avatars).
  /Failed to load resource: the server responded with a status of (404|503)/,
];
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 820 };

async function open({
  role = "reader",
  scenario = "filled",
  hash = "#m/design",
  theme = "light",
  viewport = DESKTOP,
  reducedMotion = "no-preference",
  wait = true,
  shell = false,
  base = harness,
} = {}) {
  const context = await browser.newContext({ viewport, reducedMotion });
  if (shell)
    await context.addCookies([
      { name: "sidebar_state", value: "true", url: base },
    ]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (IGNORED.some((pattern) => pattern.test(text))) return;
    errors.push(text);
  });
  const api = await serve(page, { role, scenario, shell });
  await page.goto(`${base}?theme=${theme}${shell ? "&shell=1" : ""}${hash}`, {
    timeout: 120_000,
  });
  await page.waitForSelector("html[data-harness=ready]");
  if (wait)
    await ready(page).catch((error) => {
      throw new Error(`${error.message}\nPage errors: ${errors.join(" | ")}`);
    });
  return { page, errors, api, close: () => context.close() };
}

const ready = async (page) => {
  await page
    .locator("[data-design-hosted][data-design-ready]")
    .waitFor({ timeout: 15_000 });
  // A system page is ready when its own read has settled, not when the area's has.
  await page
    .locator(
      '[data-design-hosted] [data-surface="system"]:not([data-system-ready])',
    )
    .waitFor({ state: "detached", timeout: 15_000 });
};

async function go(page, hash) {
  await page.evaluate((next) => (location.hash = next), hash);
  await ready(page);
  await page.waitForFunction((next) => location.hash === next, hash);
}

async function shot(page, name) {
  if (!shots) return;
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage: false });
}

async function noSidewaysScroll(page, where) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.innerWidth,
  }));
  assert.ok(
    scroll <= width + 1,
    `${where} scrolls sideways: ${scroll} > ${width}`,
  );
}

/**
 * DG-619: the toolbar stands one row high and holds what it draws: nothing runs out of it above or
 * below (1 px tolerance). Two lines of a name fit inside the bar, so the current crumb is measured
 * against its own line height as well. The bar's fade over the content (`::after`, index.css) lies
 * below the bar by design and would count as overflow, so it is off while this measures. Text for
 * screen readers alone (1 px, clipped) is no box a person sees.
 */
async function oneRowToolbar(toolbar, where) {
  const { height, scroll, client, out, crumbs } = await toolbar.evaluate(
    (bar) => {
      const style = document.createElement("style");
      style.textContent =
        '[data-slot="diagram-toolbar"]::after { content: none !important; }';
      document.head.append(style);
      try {
        const box = bar.getBoundingClientRect();
        return {
          height: box.height,
          scroll: bar.scrollHeight,
          client: bar.clientHeight,
          out: [...bar.querySelectorAll("*")].flatMap((el) => {
            const own = el.getBoundingClientRect();
            if (own.width <= 1 || own.height <= 1) return [];
            if (!el.checkVisibility({ visibilityProperty: true })) return [];
            if (own.top >= box.top - 1 && own.bottom <= box.bottom + 1)
              return [];
            return [
              `${el.cloneNode(false).outerHTML.slice(0, 160)} ${own.top}-${own.bottom} in ${box.top}-${box.bottom}`,
            ];
          }),
          crumbs: [...bar.querySelectorAll('[aria-current="page"]')].map(
            (el) => {
              let line = parseFloat(getComputedStyle(el).lineHeight);
              if (Number.isNaN(line)) {
                // `normal`: the font decides, so one line of it is measured, out of the flow.
                const probe = document.createElement("span");
                probe.style.cssText =
                  "position: absolute; visibility: hidden; white-space: nowrap;";
                probe.textContent = "x";
                el.append(probe);
                line = probe.getBoundingClientRect().height;
                probe.remove();
              }
              return { height: el.getBoundingClientRect().height, line };
            },
          ),
        };
      } finally {
        style.remove();
      }
    },
  );
  assert.ok(
    height <= TOOLBAR_LIMIT,
    `${where}: toolbar height ${height}, limit ${TOOLBAR_LIMIT}`,
  );
  assert.ok(
    scroll <= client + 1,
    `${where}: the toolbar's content is ${scroll} px high in ${client} px`,
  );
  assert.deepEqual(out, [], `${where}: runs out of the toolbar`);
  assert.ok(crumbs.length > 0, `${where}: the toolbar names the page`);
  for (const crumb of crumbs)
    assert.ok(
      crumb.height > 0 && crumb.height <= crumb.line * 1.5,
      `${where}: the page's name is ${crumb.height} px high, one line is ${crumb.line} px`,
    );
}

/** The selected segment of a screen's one or more SegmentedFields, against its track (sRGB). */
async function segmentRing(page) {
  return page
    .locator('[data-slot="segmented-field-segment"][data-state="on"]')
    .first()
    .evaluate((node) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const rgba = (color) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = "#000";
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
      };
      const over = (top, bottom) =>
        [0, 1, 2]
          .map((i) => top[i] * top[3] + bottom[i] * (1 - top[3]))
          .concat(1);
      const lum = ([r, g, b]) => {
        const f = (v) => {
          const c = v / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ratio = (a, b) => {
        const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
        return (x + 0.05) / (y + 0.05);
      };
      const track = node.closest('[data-slot="segmented-field-options"]');
      const layers = [];
      for (let at = track; at; at = at.parentElement)
        layers.push(rgba(getComputedStyle(at).backgroundColor));
      const ground = layers.reduceRight(
        (under, layer) => over(layer, under),
        [255, 255, 255, 1],
      );
      // Computed shadows split on the commas outside a colour's own brackets.
      const shadows = (
        getComputedStyle(node).boxShadow.match(
          /(?:[a-z-]+\([^)]*\)|#[0-9a-f]+)[^,]*(?:,(?![^(]*\))[^,]*)?/gi,
        ) ?? []
      )
        .map((shadow) => shadow.trim())
        .map((shadow) => {
          const colour = shadow.match(/^[a-z-]+\([^)]*\)|^#[0-9a-f]+/i)[0];
          const [, , , spread = 0] = [
            ...shadow.slice(colour.length).matchAll(/(-?[\d.]+)px/g),
          ].map((match) => parseFloat(match[1]));
          return {
            inset: shadow.includes("inset"),
            spread,
            alpha: rgba(colour)[3],
            ratio: ratio(over(rgba(colour), ground), ground),
          };
        })
        .filter((shadow) => shadow.alpha > 0 && shadow.spread > 0);
      return {
        label: node.textContent,
        focused: node === document.activeElement,
        raw: getComputedStyle(node).boxShadow,
        shadows,
        best: Math.max(0, ...shadows.map((shadow) => shadow.ratio)),
      };
    });
}

const CREATE =
  /^(New theme|Add artwork|New story design|New document design|New draft)$/;
/**
 * DG-604, DG-606: a system's Colours page keeps New theme and New draft in its More menu
 * (`data-colours-more`); its Slides and Documents pages keep New story design or New document
 * design, New draft and an administrator's Set <design> as default in theirs (`data-page-more`).
 * The menu items carry the marks the former buttons did. Unfiled lists and the built-in system's
 * pages keep their buttons.
 */
const PAGE_MORE = "[data-colours-more], [data-page-more]";

/** Opens the page's More menu where it has one; whether it did. */
async function openMore(page) {
  const more = page.locator(PAGE_MORE);
  if ((await more.count()) === 0) return false;
  await more.first().click();
  await page.getByRole("menu").waitFor({ timeout: 10_000 });
  return true;
}

/** Closes an open More menu. */
async function closeMore(page) {
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached", timeout: 10_000 });
}

/** What `count(page)` finds with the page's More menu open, where it has one. */
async function withMore(page, count) {
  const opened = await openMore(page);
  try {
    return await count(page);
  } finally {
    if (opened) await closeMore(page);
  }
}

/** How many of `selector` the page offers, its More menu's items included. */
const offered = (page, selector) =>
  withMore(page, (p) => p.locator(selector).count());

/** Clicks the More menu item `selector` (opening the menu first), or the button where none. */
async function chooseAction(page, selector) {
  await openMore(page);
  await page.locator(selector).click();
  // DG-619: the menu closes with an exit animation; a mocked answer comes back within it, and a
  // click on More during it reopens and recloses the closing menu. Wait as a person would.
  await page.getByRole("menu").waitFor({ state: "detached", timeout: 10_000 });
}

// DG-619: the area's content column. The page has no `main` since DG-328; a lookup under `main`
// found nothing, so a count read 0 and a wait never ended.
const AREA_CONTENT = '[data-design-area] > div > div[tabindex="-1"]';

// The page's own bar, where its create actions sit when the harness draws the area without the
// shell (every `createActions` caller does; with the shell they move to its toolbar).
const AREA_BAR = `${AREA_CONTENT} [data-design-bar]`;

// DG-619: the bar is found before anything is counted, so a count of 0 means a bar without
// create actions, never a locator that matches nothing (as `main` did).
const createActions = async (page) => {
  assert.equal(
    await page.locator(AREA_BAR).count(),
    1,
    "the page's design bar is drawn in the area's content column",
  );
  return withMore(
    page,
    async (p) =>
      (await p
        .locator(AREA_CONTENT)
        .getByRole("button", { name: CREATE })
        .count()) + (await p.getByRole("menuitem", { name: CREATE }).count()),
  );
};

const SECTIONS = ["themes", "artwork", "stories", "documents"];
const ENTRIES = [
  ["themes", "corporate", "[data-surface=theme-editor]"],
  ["stories", "corporate", "[data-surface=story-design-editor]"],
  ["documents", "plain", "[data-surface=document-design-editor]"],
  ["documents", "whitepaper", "[data-surface=document-design-editor]"],
];
const RAIL = '[data-design-area] aside[aria-label="Design"]';
const SECTION_LABELS = {
  themes: "Themes",
  stories: "Story designs",
  documents: "Document designs",
};
// Every shape `COLOUR_PATTERN` (server/managed/theme-schema.mjs) lets through, valid or not.
const COLOUR_FORMS = [
  "#abc",
  "#ABC8",
  "#aabbcc",
  "#aabbcc80",
  "#0000",
  "rgb(10 20 30)",
  "rgb(10, 20, 30)",
  "rgba(10, 20, 30, 0.5)",
  "rgb(10 20 30 / 50%)",
  "rgb(10% 20% 30%)",
  "rgb(10%, 20%, 30%)",
  "rgb(10% 20 30)",
  "rgb(300 -20 30)",
  "rgb(none 20 30)",
  "rgb(1.5e2 20 30)",
  "rgb(+10 20 30)",
  "rgb(.5 1 3)",
  "rgb(10, 20%, 30)",
  "rgb(10 20, 30)",
  "rgb(1, 2, 3 / 0.5)",
  "rgb(none, 2, 3)",
  "rgb(1. 2 3)",
  "rgb(from red r g b)",
  "rgb(1 2)",
  "rgb(1 2 3 4)",
  "rgb(1deg 2 3)",
  "rgb(foo)",
  "hsl(200 50% 40%)",
  "hsl(200, 50%, 40%)",
  "hsla(200, 50%, 40%, 0.25)",
  "hsl(200deg 50% 40% / 0.5)",
  "hsl(3.49rad 50% 40%)",
  "hsl(0.5turn 50% 40%)",
  "hsl(200grad 50% 40%)",
  "hsl(-160 50% 40%)",
  "hsl(560 50% 40%)",
  "hsl(200 50 40)",
  "hsl(none 50% 40%)",
  "hsl(200 150% 40%)",
  "hsl(200 50% 140%)",
  "hsl(200, 50, 40)",
  "hsl(10% 50% 40%)",
  "oklch(0.471 0.089 224.4)",
  "oklch(0.523 0.087 220.7)",
  "oklch(0.594 0.163 150)",
  "oklch(0.373 0.086 251.7)",
  "OKLCH(0.471 0.089 224.4)",
  "oklch(47.1% 0.089 224.4)",
  "oklch(0.6 25% 150)",
  "oklch(0.6 0.1 3.14rad)",
  "oklch(0.6 0.1 150 / 0.5)",
  "oklch(0.6 0.1 none)",
  "oklch(none 0.1 150)",
  "oklch(0.6 0.4 150)",
  "oklch(1.5 0 0)",
  "oklch(0.5 -0.1 150)",
  "oklch(0.6, 0.1, 150)",
  "oklch(from red l c h)",
  "oklch(foo)",
  "oklch(0.6 0.1 150%)",
  "oklab(0.5 0.1 -0.1)",
  "oklab(50% 25% -25%)",
  "oklab(0.5 0.1 -0.1 / 40%)",
  "oklab(0.5 0.4 0.4)",
  "oklab(0.5, 0.1, 0.1)",
  "oklab(0.5 0.1deg 0)",
  "var(--foreground)",
];

// DG-603: the harness's one design system holds the corporate theme, the corporate story design
// and the whitepaper document design. Plain (and any other design) is in no package, so it is
// reached through `unfiled`, which proves that path. A system's pages list its members; one
// design opens at `<page>/<design id>`.
const SYSTEM_ID = "6f1d2c34-5b7e-4a90-8c12-3d4e5f60718a";
const SYSTEM_PUBLICATION = "7a2e3d45-6c8f-4ba1-9d23-4e5f60718293";
const SYSTEM_MEMBERS = [
  ["themes", "corporate", "theme", "colours"],
  ["stories", "corporate", "story-template", "slides"],
  ["documents", "whitepaper", "document-design", "documents"],
];
const systemMembers = () =>
  SYSTEM_MEMBERS.map(([section, name, kind]) => ({
    kind,
    documentId: byName(section, name).id,
    name,
    version: "1.4.0",
    publicationId: SYSTEM_PUBLICATION,
    changed: false,
  }));
const PAGE_OF = {
  themes: "colours",
  stories: "slides",
  documents: "documents",
};
const isMember = (section, name) =>
  SYSTEM_MEMBERS.some(([s, n]) => s === section && n === name);
/** A system's list page of one kind of design (`unfiled`: the designs in no package). */
const listHash = (section, system = SYSTEM_ID) =>
  `#m/design/${system}/${PAGE_OF[section]}`;
const unfiledHash = (section) => listHash(section, "unfiled");
/** The address of a section as the steps once visited it: Design home, a list, or Artwork. */
const sectionHash = (section) =>
  section === null || section === undefined
    ? "#m/design"
    : section === "artwork"
      ? `#m/design/${SYSTEM_ID}/artwork`
      : listHash(section);
// DG-619: the design area's content column is no longer a <main> (DG-328), and a document's
// settings are sections in one column rather than one list (dl).
const DOCUMENT_SETTINGS =
  "[data-surface=document-design-editor] div:has(> [data-section=family])";
const STORY_HEADING =
  "[data-surface=story-design-editor] [data-canvas-heading] h2";

const entryHash = (section, name) =>
  `${listHash(section, isMember(section, name) ? SYSTEM_ID : "unfiled")}/${byName(section, name).id}`;

// What a deep link's skeleton draws, against what lands: [label, skeleton, landed, axes, index].
// On a phone a pane may not exist; `desktop` marks those.
const EVERY_EDGE = ["x", "y", "width", "height"];
const RAIL_PROBES = [
  ["Artwork", "artwork"],
  ["Story designs", "stories"],
  ["Document designs", "documents"],
].map(([label, id]) => [
  `rail, ${label}`,
  `${RAIL} [data-tree-id=${id}]`,
  `${RAIL} [data-tree-id=${id}]`,
  ["x", "y"],
  0,
  "rail",
]);
const LANDINGS = {
  themes: {
    editor: "[data-surface=theme-editor]",
    probes: [
      ...RAIL_PROBES,
      [
        "notice",
        "[data-skeleton-notice]",
        "[data-design-notice=readonly]",
        EVERY_EDGE,
      ],
      ["tabs", "[data-skeleton-tabs]", "[role=tablist]", EVERY_EDGE],
      ["first role", "[data-skeleton-role]", "[data-role]", EVERY_EDGE, 0],
      ["last role", "[data-skeleton-role]", "[data-role]", EVERY_EDGE, -1],
      ...[0, 1, 2, 3].map((index) => [
        `tile ${index + 1}`,
        "[data-skeleton-tile]",
        "[data-theme-preview] figure > div",
        ["x", "y", "width"],
        index,
      ]),
    ],
  },
  stories: {
    editor: "[data-surface=story-design-editor]",
    probes: [
      ...RAIL_PROBES,
      [
        "notice",
        "[data-skeleton-notice]",
        "[data-design-notice=readonly]",
        EVERY_EDGE,
      ],
      [
        "tabs",
        "[data-skeleton-tabs]",
        "[role=tablist] [role=tab]",
        ["x", "y"],
        0,
      ],
      ["tab row", "[data-skeleton-tab-row]", "[role=tablist]", EVERY_EDGE],
      [
        "master",
        "[data-skeleton-thumbnail]",
        "[data-rail-thumbnail]",
        EVERY_EDGE,
        0,
      ],
      [
        "first layout",
        "[data-skeleton-thumbnail]",
        "[data-rail-thumbnail]",
        EVERY_EDGE,
        1,
      ],
      [
        "heading",
        "[data-skeleton-heading]",
        STORY_HEADING,
        ["x", "y", "height"],
        0,
        "desktop",
      ],
      [
        "canvas",
        "[data-skeleton-canvas]",
        "[data-canvas-pane] > div",
        EVERY_EDGE,
        0,
        "desktop",
      ],
      [
        "inspector",
        "[data-skeleton-inspector]",
        "[data-inspector-slot]",
        EVERY_EDGE,
        0,
        "desktop",
      ],
    ],
  },
  documents: {
    editor: "[data-surface=document-design-editor]",
    probes: [
      ...RAIL_PROBES,
      [
        "settings",
        "[data-skeleton-first]",
        DOCUMENT_SETTINGS,
        ["x", "y", "width"],
      ],
      ...[0, 1].map((index) => [
        `page ${index + 1}`,
        "[data-skeleton-page]",
        "[data-page-preview] > li > :first-child",
        ["x", "y", "width", "height"],
        index,
      ]),
    ],
  },
};
// A pair where only one side follows the app is still a pair with no single ratio.
/**
 * DG-619: the chip the theme editor shows for a brand role of the served Corporate theme read on
 * its surface ("AA graphics 6.3:1"), one decimal rounded down as the editor shows it.
 */
const brandChip = (role, kind) => {
  const { brand } = parse(byName("themes", "corporate").text);
  const ratio = measureContrast(brand[role], brand.surface);
  assert.equal(typeof ratio, "number", `brand.${role} is measurable`);
  const shown = `${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`;
  if (kind === "graphic") {
    assert.ok(ratio >= 3, `brand.${role} passes as a graphic`);
    return `AA graphics ${shown}`;
  }
  assert.ok(ratio >= 4.5, `brand.${role} passes as text`);
  return `${ratio >= 7 ? "AAA" : "AA"} ${shown}`;
};

const TOKEN_REASON =
  "A colour in this pair follows the app’s theme, so the pair has no single ratio.";
const nth = (locator, index = 0) =>
  index < 0 ? locator.last() : locator.nth(index);

try {
  // DG-619: this check alone times the page built as the product is built, not the dev server's
  // many separate development files. The API is mocked, so it holds no server time: real server
  // times belong to DG-625. Building is not part of the time.
  await check(
    "the overview's first view of the built page, server mocked, is ready under 1 s",
    async () => {
      const built = await serveBuiltPage({
        root,
        entry: "tests/design-area/index.html",
      });
      try {
        const { page, errors, close } = await open({
          role: "admin",
          base: built.url,
        });
        const loaded = [];
        page.on("request", (request) =>
          loaded.push(new URL(request.url()).pathname),
        );
        const timings = [];
        for (const [n, target] of [
          "#m/design",
          listHash("themes"),
          listHash("documents"),
        ].entries()) {
          // A full load of the address (a new document, never a same-page hash change). The
          // app's files are served `no-store`, as the hosted server sends them, so every load
          // reads them again. The time is the document's own: from the start of its navigation
          // to the screen being ready.
          await page.goto(`${built.url}?theme=light&load=${n}${target}`);
          await ready(page);
          timings.push([
            target,
            Math.round(
              await page.evaluate(() => {
                const [entry] = performance.getEntriesByType("navigation");
                if (entry.type !== "navigate") throw new Error(entry.type);
                return performance.now();
              }),
            ),
          ]);
        }
        // Printed first, so a failed run still says every time it took.
        console.log(
          `  ${timings.map(([t, ms]) => `${t} ${ms} ms`).join(", ")}`,
        );
        for (const [target, elapsed] of timings)
          assert.ok(elapsed < 1000, `${target} took ${elapsed} ms`);
        // The timed page was the built one, and the mock answered every API request.
        assert.ok(loaded.some((path) => path.startsWith("/assets/")));
        assert.deepEqual(
          loaded.filter((path) => /^\/(@|src\/|node_modules\/)/.test(path)),
          [],
          "development modules loaded",
        );
        assert.deepEqual(built.apiRequests, [], "API requests not mocked");
        // `/favicon.ico` is the browser's own request, not the page's.
        assert.deepEqual(
          built.missing.filter((path) => path !== "/favicon.ico"),
          [],
          "files the built page asked for and did not get",
        );
        assert.deepEqual(errors, []);
        await close();
      } finally {
        await built.close();
      }
    },
  );

  // DG-619: the full systems list counts every system's usage over all readable content on the
  // server. Only Design home (its cards) needs it; a system page reads its own system, and the
  // sidebar's Design branch shows only names, so it reads the names-only list.
  await check(
    "a system page sends no full list read, and the sidebar reads the names only",
    async () => {
      const { page, errors, api, close } = await open({
        role: "admin",
        shell: true,
        hash: listHash("themes"),
      });
      await page.locator("[data-design-system-entry]").first().waitFor();
      assert.ok(api.state.nameReads >= 1, "the sidebar read the names");
      assert.equal(api.state.listReads, 0, `${listHash("themes")}: list read`);
      for (const hash of [
        listHash("documents"),
        sectionHash("artwork"),
        entryHash("themes", "corporate"),
      ]) {
        await go(page, hash);
        assert.equal(api.state.listReads, 0, `${hash}: list read`);
      }
      // Design home draws a card per system from the full list: one read.
      await go(page, "#m/design");
      await page.locator("[data-design-system]").first().waitFor();
      assert.equal(api.state.listReads, 1, "Design home: list reads");
      assert.deepEqual(api.state.unexpected, []);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "a reader opens every section and entry with no edit control and no restricted notice",
    async () => {
      const { page, errors, api, close } = await open({ role: "reader" });
      for (const section of [null, ...SECTIONS]) {
        await go(page, sectionHash(section));
        const where = section ?? "overview";
        assert.equal(await createActions(page), 0, `${where}: create action`);
        assert.equal(await offered(page, "[data-set-default]"), 0, where);
        assert.equal(
          await page.locator('[data-design-notice="restricted"]').count(),
          0,
          `${where}: restricted`,
        );
        assert.equal(
          await page
            .locator("[data-design-hosted]")
            .getAttribute("data-design-changes"),
          null,
        );
      }
      // Every document design is listed once: the system's members, and those in no package.
      await go(page, listHash("documents"));
      const filed = await page.locator("[data-open^=document-]").count();
      await go(page, unfiledHash("documents"));
      assert.equal(
        filed + (await page.locator("[data-open^=document-]").count()),
        2,
      );
      // DG-606: the Slides page shows the system's one story design; DG-604: the Colours page
      // shows the theme's colour families, no list of themes.
      await go(page, listHash("stories"));
      await page.locator('[data-slides-design="corporate"]').waitFor();
      assert.equal(await page.locator("[data-slides-design]").count(), 1);
      await go(page, listHash("themes"));
      await page.locator("[data-colour-family]").first().waitFor();
      for (const [section, name, surface] of ENTRIES) {
        await go(page, entryHash(section, name));
        const editor = page.locator(surface);
        await editor.waitFor({ timeout: 15_000 });
        assert.equal(
          await editor
            .locator('[role="combobox"],[role="switch"],input[type=color]')
            .count(),
          0,
          `${section}/${name}: an edit control`,
        );
        assert.equal(
          await editor
            .getByRole("button", {
              name: /^(Propose|Set as default|New draft)/,
            })
            .count(),
          0,
          `${section}/${name}: a change action`,
        );
        assert.ok(
          (await editor.getByText(/You are looking at version/).count()) > 0 ||
            section === "documents",
          `${section}/${name}: the read-only notice`,
        );
      }
      await go(page, entryHash("documents", "whitepaper"));
      const doc = page.locator("[data-surface=document-design-editor]");
      assert.ok(
        (await doc.getByText("Whitepaper", { exact: true }).count()) > 0,
      );
      assert.equal(await doc.getByText("Contents page").count(), 1);
      await go(page, entryHash("stories", "corporate"));
      assert.ok(
        (await page
          .locator("[data-surface=story-design-editor]")
          .getByText("Cover", { exact: true })
          .count()) > 0,
      );
      assert.deepEqual(api.state.unexpected, []);
      assert.deepEqual(api.state.puts, []);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "stored looks: the story opens on its first layout, draws its stored parts, and clips them",
    async () => {
      const { page, errors, close } = await open({ role: "reader" });
      await go(page, entryHash("stories", "corporate"));
      const editor = page.locator("[data-surface=story-design-editor]");
      await editor.waitFor({ timeout: 15_000 });
      await editor
        .locator("[data-zone-text=presenter]")
        .first()
        .waitFor({ timeout: 5_000 });
      assert.equal(
        await editor
          .locator('[data-layout="cover"]')
          .first()
          .getAttribute("aria-current"),
        "true",
        "the first real layout is the one open",
      );
      for (const id of ["presenter", "date"]) {
        const zone = editor.locator(`[data-zone-box=${id}]`).first();
        assert.equal(
          await zone.locator(`[data-zone-text=${id}]`).count(),
          1,
          id,
        );
        assert.equal(await zone.locator("li,ul").count(), 0, `${id}: bullets`);
      }
      // The master's stored artwork, named by the design the harness serves (the pack's own:
      // the contrail in a pack that ships one, the corner ticks under neutral).
      assert.ok(
        storyMasterArt.length > 0,
        "the design's master names an art zone",
      );
      for (const { id, slug } of storyMasterArt) {
        const art = editor.locator(`[data-zone-art="${slug}"]`);
        assert.equal(
          (await art.count()) > 0,
          true,
          `the master's ${id} artwork`,
        );
        const src = await art.first().getAttribute("src");
        assert.match(src, new RegExp(slug));
        // Never the sample wash a zone without stored art draws.
        if (slug !== "wash-corner") assert.doesNotMatch(src, /wash-corner/);
      }
      assert.equal(await editor.locator('[data-zone-art="sample"]').count(), 0);
      const open_ = await editor
        .locator("[data-zone]")
        .evaluateAll((zones) =>
          zones
            .filter((zone) => getComputedStyle(zone).overflow !== "hidden")
            .map((zone) => zone.getAttribute("data-zone")),
        );
      assert.deepEqual(open_, [], "every zone clips its content");

      // The Versions tab: the full version, a person's date, no empty note row.
      await page.getByRole("tab", { name: "Versions" }).click();
      const tab = page.getByRole("tabpanel", { name: "Versions" });
      await tab.waitFor({ timeout: 5_000 });
      const versions = await tab.innerText();
      assert.match(versions, /\b\d+\.\d+\.\d+\b/, "the full version");
      assert.doesNotMatch(versions, /\d{4}-\d{2}-\d{2}T/, "a raw timestamp");
      assert.doesNotMatch(versions, /undefined|null/);
      await shot(page, "stories-corporate-versions-light-1280");
      assert.deepEqual(errors, []);
      await close();

      for (const [theme, label, viewport] of [
        ["dark", "1280", DESKTOP],
        ["light", "390", PHONE],
        ["dark", "390", PHONE],
      ]) {
        const other = await open({ role: "reader", theme, viewport });
        await go(other.page, entryHash("stories", "corporate"));
        await other.page
          .getByRole("tab", { name: "Versions" })
          .click({ timeout: 15_000 });
        await other.page
          .getByRole("tabpanel", { name: "Versions" })
          .waitFor({ timeout: 5_000 });
        if (viewport === PHONE)
          await noSidewaysScroll(other.page, `versions (${theme})`);
        await shot(other.page, `stories-corporate-versions-${theme}-${label}`);
        assert.deepEqual(other.errors, []);
        await other.close();
      }
    },
  );

  await check(
    "stored looks: the cards draw each design's own picture, not a shared stand-in",
    async () => {
      const { page, errors, close } = await open({ role: "reader" });
      await go(page, unfiledHash("documents"));
      const picture = (name) =>
        page.locator(`[data-document-thumbnail="${name}"]`);
      await picture("plain").waitFor({ timeout: 15_000 });
      assert.equal(await picture("plain").locator("[data-art]").count(), 0);
      // DG-606: a system's document designs show on its Documents page, each design's pages
      // drawn as the design draws them; Plain (in no package) keeps its card on the unfiled list.
      await go(page, listHash("documents"));
      const whitepaper = page.locator(
        '[data-document-design="whitepaper"] [data-document-pages]',
      );
      await whitepaper.waitFor({ timeout: 15_000 });
      assert.ok(
        (await whitepaper.locator('[data-art="streak-light"]').count()) > 0,
      );
      assert.ok(
        (await whitepaper.locator('[data-art="data-lines"]').count()) > 0,
      );
      // DG-606: the Slides page opens on its layouts; the system's overview draws the cover.
      await go(page, `#m/design/${SYSTEM_ID}`);
      const cover = page.locator('[data-story-cover="cover"]').first();
      await cover.waitFor({ timeout: 15_000 });
      await cover
        .locator("[data-zone-text=presenter]")
        .waitFor({ timeout: 5_000 });
      // The cover stands on its own stored art, and that art must have loaded: an element whose
      // file answers nothing draws nothing.
      // Its first artwork variant, named by the design the harness serves.
      assert.ok(storyCoverArt, "the design's cover names stored art");
      const art = cover.locator(`[data-layout-art="${storyCoverArt}"]`);
      assert.equal(await art.count(), 1, "the cover's stored art");
      assert.ok(
        await art.evaluate((image) => image.complete && image.naturalWidth > 0),
        "the cover's stored art has drawn",
      );
      // The cover's art runs the top edge, so it turns off the master art there (corporate 1.2.0:
      // the contrail; neutral: the corner ticks; `fixedFor` in server/managed/story-look.mjs):
      // each art zone it turns off is not drawn.
      const turnedOff = storyMasterArt.filter(
        ({ id }) => storyCover.fixed?.[id] === false,
      );
      assert.ok(turnedOff.length > 0, "the cover turns off the master's art");
      for (const { id, slug } of turnedOff)
        assert.equal(
          await cover.locator(`[data-zone-art="${slug}"]`).count(),
          0,
          `the cover carries no ${id}`,
        );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "a section owner's hint names their section, and New draft shows in that section alone",
    async () => {
      const { page, errors, close } = await open({ role: "owner" });
      for (const section of ["themes", "artwork", "stories", "documents"]) {
        await go(page, sectionHash(section));
        // DG-604/606: New draft sits in the page's More menu.
        const creates = await offered(page, "[data-create-draft]");
        if (section === "documents") assert.ok(creates > 0, "New draft");
        else assert.equal(creates, 0, `${section}: New draft`);
      }
      assert.equal(
        await page
          .locator("[data-design-hosted]")
          .getAttribute("data-design-changes"),
        "documents",
      );
      assert.equal(await offered(page, "[data-set-default]"), 0);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "an administrator sees Set as default on the entries that are not the default, and it moves the badge",
    async () => {
      const { page, errors, api, close } = await open({
        role: "admin",
        hash: listHash("documents"),
      });
      assert.ok((await createActions(page)) > 0, "New draft");
      // DG-606: Set as default is an item of the Documents page's More menu, one per design
      // that is not the default; it covers no picture because it is not on a card.
      assert.equal(
        await offered(page, '[data-set-default="documents-whitepaper"]'),
        1,
      );
      // Plain is in no package: its list is `unfiled`, and the default carries no button there.
      await go(page, unfiledHash("documents"));
      assert.equal(
        await page.locator('[data-set-default="documents-plain"]').count(),
        0,
      );
      await go(page, listHash("themes"));
      assert.equal(
        await offered(page, '[data-set-default="themes-corporate"]'),
        0,
      );
      await go(page, listHash("stories"));
      assert.equal(
        await offered(page, '[data-set-default="stories-corporate"]'),
        0,
      );
      await go(page, listHash("documents"));
      await shot(page, "admin-documents-light-1280-filled");
      await chooseAction(page, '[data-set-default="documents-whitepaper"]');
      await page
        .locator('[data-default-badge="whitepaper"]')
        .waitFor({ timeout: 15_000 });
      assert.deepEqual(api.state.puts, [
        { kind: "document-design", name: "whitepaper" },
      ]);
      assert.equal(
        await page.locator('[data-default-badge="whitepaper"]').count(),
        1,
      );
      await page
        .getByText("Whitepaper is now the default")
        .waitFor({ timeout: 5_000 });
      await shot(page, "state-set-default-done-light-1280");
      // The former default (Plain, in no package) now offers the button, on its own list.
      await go(page, unfiledHash("documents"));
      await page
        .locator('[data-set-default="documents-plain"]')
        .waitFor({ timeout: 15_000 });
      const dark = await open({
        role: "admin",
        hash: listHash("documents"),
        theme: "dark",
      });
      assert.equal(await offered(dark.page, "[data-set-default]"), 1);
      await shot(dark.page, "admin-documents-dark-1280-filled");
      assert.deepEqual(dark.errors, []);
      await dark.close();
      assert.deepEqual(api.state.unexpected, []);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "a refused Set as default says so and keeps the card (one part failed)",
    async () => {
      const { page, errors, close } = await open({
        role: "admin",
        scenario: "default-fails",
        hash: listHash("documents"),
      });
      await chooseAction(page, '[data-set-default="documents-whitepaper"]');
      await page
        .getByText("Whitepaper was not made the default")
        .waitFor({ timeout: 10_000 });
      // DG-606: the menu item is offered again, enabled, once the refusal has come back.
      assert.equal(await openMore(page), true, "the More menu opens");
      const again = page
        .getByRole("menu")
        .locator('[data-set-default="documents-whitepaper"]');
      assert.equal(await again.count(), 1);
      assert.equal(await again.getAttribute("aria-disabled"), null);
      assert.equal(await again.getAttribute("data-disabled"), null);
      await closeMore(page);
      await shot(page, "state-part-error-light-1280");
      // POLISH 7: a toast reads in the page's font, not Sonner's system font stack.
      const fonts = await page.evaluate(() => {
        const toaster = document.querySelector("[data-sonner-toaster]");
        const sheet = [...document.styleSheets].flatMap((each) => {
          try {
            return [...each.cssRules];
          } catch {
            return [];
          }
        });
        return {
          toast: getComputedStyle(toaster.querySelector("[data-sonner-toast]"))
            .fontFamily,
          page: getComputedStyle(document.body).fontFamily,
          rules: sheet
            .filter(
              (rule) =>
                rule.selectorText?.includes("data-sonner-toaster") &&
                rule.style?.fontFamily,
            )
            .map((rule) => `${rule.selectorText} ${rule.style.fontFamily}`),
        };
      });
      assert.equal(fonts.toast, fonts.page, JSON.stringify(fonts.rules));
      // Plain, in no package, is still the default on its own list.
      await go(page, unfiledHash("documents"));
      await page
        .locator('li:has([data-open="document-plain"]) [data-card-action]')
        .getByText("Default", { exact: true })
        .waitFor({ timeout: 15_000 });
      assert.equal(
        await page
          .locator('li:has([data-open="document-plain"]) [data-card-action]')
          .getByText("Default", { exact: true })
          .count(),
        1,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "on a phone an administrator sees no Set as default",
    async () => {
      const { page, errors, close } = await open({
        role: "admin",
        hash: listHash("documents"),
        viewport: PHONE,
      });
      assert.equal(await offered(page, "[data-set-default]"), 0);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "loading, error with Retry, and the area not opened yet",
    async () => {
      // POLISH 3, as DG-603 ships it: Design home draws no card skeleton while it reads (its
      // cards and panels left with the old overview); it shows one loading state in the content
      // column, never the cards of an older read, and the cards replace it when the read lands.
      // This light hold at 1280 also stands for the width loop's 1280 hold.
      const held = await open({ scenario: "hold", wait: false });
      const main = held.page.locator(AREA_CONTENT);
      await held.page.locator("[data-design-hosted]").waitFor();
      await main.waitFor({ state: "attached" });
      assert.equal(await main.count(), 1, "the area's content column");
      await held.page
        .locator('[data-home-loading] [role="status"]')
        .waitFor({ timeout: 15_000 });
      assert.equal(await held.page.locator("[data-home-loading]").count(), 1);
      const loading = main.locator("[data-home-loading]");
      assert.equal(
        await loading.count(),
        1,
        "one loading state, in the content column",
      );
      assert.equal(
        await main.locator("[data-design-system]").count(),
        0,
        "no system card while the systems are read",
      );
      await shot(held.page, "state-loading-light-1280");
      held.api.state.release();
      await ready(held.page);
      await held.page.locator("[data-section-cards]").waitFor();
      await main.locator("[data-design-system]").first().waitFor();
      assert.equal(await loading.count(), 0, "the loading state is gone");
      assert.equal(
        await held.page.locator("[data-home-loading]").count(),
        0,
        "1280: the loading state gives way to the cards",
      );
      assert.deepEqual(held.errors, []);
      await held.close();

      const heldDark = await open({
        scenario: "hold",
        theme: "dark",
        wait: false,
      });
      await heldDark.page
        .locator('[data-home-loading] [role="status"]')
        .waitFor({ timeout: 15_000 });
      await shot(heldDark.page, "state-loading-dark-1280");
      heldDark.api.state.release();
      await ready(heldDark.page);
      assert.deepEqual(heldDark.errors, []);
      await heldDark.close();

      for (const theme of ["light", "dark"]) {
        const failing = await open({ scenario: "error", wait: false, theme });
        // DG-603: Design home's own error state (title, "Try again").
        const panel = failing.page.getByText("The design systems did not load");
        await panel.waitFor({ timeout: 15_000 });
        await shot(failing.page, `state-error-${theme}-1280`);
        failing.api.recover();
        await failing.page.getByRole("button", { name: "Try again" }).click();
        await ready(failing.page);
        await failing.page.locator("[data-section-cards]").waitFor();
        assert.deepEqual(failing.errors, []);
        await failing.close();
      }

      const absent = await open({ scenario: "absent" });
      assert.ok(
        (await absent.page.locator("[data-section-cards]").count()) === 1,
      );
      assert.equal(await createActions(absent.page), 0);
      await shot(absent.page, "state-not-opened-light-1280");
      assert.deepEqual(absent.errors, []);
      await absent.close();
    },
  );

  await check(
    "dark: a selected segment has a 3:1 ring against its track, keyboard focus keeps its own, light is as it was",
    async () => {
      const { page, errors, close } = await open({
        theme: "dark",
        hash: entryHash("themes", "corporate"),
      });
      await page.locator("[data-surface=theme-editor]").waitFor();
      const rest = await segmentRing(page);
      assert.ok(
        rest.best >= 3,
        `dark: "${rest.label}" ring ${rest.best.toFixed(2)}:1 against its track (box-shadow: ${rest.raw})`,
      );
      assert.ok(
        rest.shadows.some((shadow) => shadow.inset && shadow.spread === 1),
        "dark: the ring is one inset pixel",
      );
      await shot(page, "theme-segment-dark-1280");
      let focused = false;
      for (let i = 0; i < 80 && !focused; i += 1) {
        await page.keyboard.press("Tab");
        focused = (await segmentRing(page)).focused;
      }
      assert.ok(focused, "Tab reaches the selected segment");
      const focus = await segmentRing(page);
      assert.ok(
        focus.shadows.some((shadow) => !shadow.inset && shadow.spread >= 2),
        `dark: keyboard focus keeps its ring: ${JSON.stringify(focus.shadows)}`,
      );
      await shot(page, "theme-segment-focus-dark-1280");
      assert.deepEqual(errors, []);
      await close();
      const light = await open({
        hash: entryHash("themes", "corporate"),
      });
      await light.page.locator("[data-surface=theme-editor]").waitFor();
      assert.equal(
        (await segmentRing(light.page)).shadows.filter((shadow) => shadow.inset)
          .length,
        0,
        "light keeps its look",
      );
      await shot(light.page, "theme-segment-light-1280");
      assert.deepEqual(light.errors, []);
      await light.close();
    },
  );

  await check(
    "a theme's read screen rests with no role open, and its notice keeps its distance",
    async () => {
      const { page, errors, close } = await open({
        hash: entryHash("themes", "corporate"),
      });
      await page.locator("[data-surface=theme-editor]").waitFor();
      await page.locator("[data-role]").first().waitFor();
      assert.equal(
        await page
          .locator(
            "[data-surface=theme-editor] [data-role] button[aria-expanded=true]",
          )
          .count(),
        0,
        "no role row is open",
      );
      const gap = await page
        .locator("[data-design-notice=readonly]")
        .evaluate(
          (node) =>
            node.parentElement.nextElementSibling.getBoundingClientRect().top -
            node.getBoundingClientRect().bottom,
        );
      assert.ok(gap >= 12, `${gap} px under the read-only notice`);
      await shot(page, "theme-read-rest-light-1280");
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "a wide screen has no secondary rail while an address to one entry loads",
    async () => {
      const held = await open({
        scenario: "hold",
        wait: false,
        viewport: { width: 1500, height: 820 },
        hash: entryHash("themes", "corporate"),
      });
      await held.page.locator("[data-editor-skeleton]").waitFor({
        timeout: 15_000,
      });
      const rail = held.page.locator(RAIL);
      assert.equal(await rail.count(), 0);
      held.api.state.release();
      await ready(held.page);
      await held.page.locator("[data-surface=theme-editor]").waitFor();
      assert.equal(await rail.count(), 0);
      assert.deepEqual(held.errors, []);
      await held.close();
    },
  );

  // The contrast maths against the one authority on these strings: what the browser paints. A
  // form it refuses, this never reads; a form it paints, the channels agree. The one exception
  // reads as not measured on purpose: the relative `from` syntax needs a second colour. The
  // canvas works in 8 bits, so 2 of 255 is rounding, on an alpha colour's composite too.
  await check(
    "contrast: every colour form reads as the browser paints it, or not at all",
    async () => {
      const { page, errors, close } = await open();
      const report = await page.evaluate(async (forms) => {
        const model = await import("/src/design/design-model.ts");
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        const accepted = (form) => {
          context.fillStyle = "#000000";
          context.fillStyle = form;
          const first = context.fillStyle;
          context.fillStyle = "#ffffff";
          context.fillStyle = form;
          return first === context.fillStyle;
        };
        const painted = (form, ground) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = ground;
          context.fillRect(0, 0, 1, 1);
          context.fillStyle = form;
          context.fillRect(0, 0, 1, 1);
          return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        return forms.map((form) => {
          const colour = model.parseColour(form);
          const browser = accepted(form);
          const onWhite = browser ? painted(form, "#ffffff") : null;
          const onBlack = browser ? painted(form, "#000000") : null;
          const mix = (ground) =>
            colour
              ? [colour.r, colour.g, colour.b].map(
                  (value) =>
                    255 * (value * colour.alpha + ground * (1 - colour.alpha)),
                )
              : null;
          return {
            form,
            browser,
            read: Boolean(colour),
            onWhite,
            onBlack,
            mineWhite: mix(1),
            mineBlack: mix(0),
          };
        });
      }, COLOUR_FORMS);
      const wrong = report.filter(
        ({ form, browser, read, onWhite, onBlack, mineWhite, mineBlack }) =>
          (read && !browser) ||
          (browser && !read && !/\(from /.test(form)) ||
          (read &&
            [...onWhite, ...onBlack].some(
              (value, index) =>
                Math.abs(value - [...mineWhite, ...mineBlack][index]) > 2,
            )),
      );
      if (process.env.ATLAS_DESIGN_COLOUR_REPORT)
        console.log(JSON.stringify(report));
      assert.deepEqual(wrong, []);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  // The default theme's every role, as a reader sees it: all five tabs, each row in turn, in both
  // app themes. Its roles hold `oklch` and `var(--token)` values, which the prototype's hex
  // fixtures cannot show, and a tall window so the shots hold the whole list.
  for (const theme of ["light", "dark"])
    await check(
      `contrast, ${theme}: every chip of hosted Corporate says a true ratio or Not measured`,
      async () => {
        const { page, errors, close } = await open({
          theme,
          hash: entryHash("themes", "corporate"),
        });
        await page.locator("[data-surface=theme-editor]").waitFor();
        await page.setViewportSize({ width: 1280, height: 2000 });
        const seen = [];
        const readChips = async (where, scope) => {
          for (const chip of await scope.locator("[data-contrast]").all()) {
            const text = (await chip.innerText())
              .replace(/^(Light|Dark):\s*/, "")
              .trim();
            const state = await chip.getAttribute("data-contrast");
            const title = await chip.getAttribute("title");
            seen.push({ where, text, state });
            assert.ok(!text.includes("NaN"), `${where}: "${text}"`);
            if (state === "unknown") {
              assert.equal(text, "Not measured", where);
              assert.equal(title, TOKEN_REASON, where);
              assert.equal(
                await chip.locator("svg.lucide-triangle-alert").count(),
                0,
                `${where}: no warning sign on a colour nobody measured`,
              );
              assert.notEqual(
                await chip.getAttribute("data-variant"),
                "warning",
                where,
              );
            } else {
              assert.match(
                text,
                /^(AAA|AAA large|AA|AA large|AA graphics|Below AA|Below AA graphics) \d+\.\d:1$/,
                where,
              );
              assert.equal(
                state,
                text.startsWith("Below") ? "fail" : "pass",
                `${where}: "${text}"`,
              );
            }
          }
        };
        for (const tab of [
          "Brand",
          "Slides",
          "Documents",
          "Diagrams",
          "Illustrations",
        ]) {
          await page.getByRole("tab", { name: tab, exact: true }).click();
          const key = tab.toLowerCase();
          const rows = page.locator("[data-role]");
          await rows.first().waitFor();
          await shot(page, `theme-tab-${key}-${theme}-1280`);
          await readChips(
            `${tab} folded`,
            page.locator("[data-surface=theme-editor]"),
          );
          const roles = await rows.evaluateAll((all) =>
            all.map((row) => row.getAttribute("data-role")),
          );
          assert.ok(roles.length > 0, `${tab} has roles`);
          for (const role of roles) {
            const row = page.locator(`[data-role="${role}"]`);
            const toggle = row.locator("button[aria-expanded]").first();
            await toggle.click();
            await row.locator("[data-scheme-field]").first().waitFor();
            await readChips(
              `${tab} ${role} open`,
              row.locator("[data-field-contrast]"),
            );
            assert.equal(
              await row.locator("[data-contrast-reason]").count(),
              await row
                .locator('[data-field-contrast] [data-contrast="unknown"]')
                .count(),
              `${tab} ${role}: each unmeasured pair says why`,
            );
            if (shots)
              await row.screenshot({
                path: `${shots}/theme-role-${role.replace(".", "-")}-${theme}-1280.png`,
              });
            // The tab's last row that speaks of contrast, open in the whole list.
            if (await row.locator("[data-field-contrast]").count())
              await shot(page, `theme-tab-${key}-open-${theme}-1280`);
            await toggle.click();
          }
        }
        if (process.env.ATLAS_DESIGN_COLOUR_REPORT)
          console.log(JSON.stringify(seen));
        const chipOf = (where) =>
          seen.filter((entry) => entry.where === where).map(({ text }) => text);
        // Second accent and its text colour hold `oklch`; Illustrations' dark inks hold tokens.
        // Second accent's light and dark agree, so its open row has one field and one chip
        // (DG-327 round 6).
        // DG-619: each chip's ratio is the served theme's own, measured as WCAG measures it,
        // so the check follows the active pack's colours.
        assert.deepEqual(chipOf("Brand brand.accent-2 open"), [
          brandChip("accent-2", "graphic"),
        ]);
        // Its text colour agrees too: one field, one chip.
        assert.deepEqual(chipOf("Brand brand.accent-2-ink open"), [
          brandChip("accent-2-ink", "text"),
        ]);
        const inkOpen = chipOf("Illustrations illustration.ink open");
        assert.match(inkOpen[0], /^AA/, "light is measured");
        assert.equal(inkOpen[1], "Not measured", "dark follows the app");
        assert.ok(
          chipOf("Illustrations folded").every(
            (text) => text === "Not measured",
          ),
          "a folded row does not let light's pass speak for dark",
        );
        assert.ok(chipOf("Illustrations folded").length > 0);
        await page.getByRole("tab", { name: "Brand", exact: true }).click();
        assert.equal(
          (
            await page
              .locator('[data-role="brand.accent-2"] [data-contrast]')
              .innerText()
          )
            .replace(/^(Light|Dark):\s*/, "")
            .trim(),
          brandChip("accent-2", "graphic"),
          "the folded row too",
        );
        // The Brand tab read to its end at a normal window, as the list first meets a reader.
        await page.setViewportSize(DESKTOP);
        await page.locator("[data-role]").last().scrollIntoViewIfNeeded();
        await shot(page, `theme-tab-brand-end-${theme}-1280`);
        // A phone: "Not measured" keeps its row, with no sideways scroll.
        await page.setViewportSize(PHONE);
        await page.getByRole("tab", { name: "Illustrations" }).click();
        await page
          .locator('[data-role="illustration.ink"] [data-contrast="unknown"]')
          .waitFor();
        await noSidewaysScroll(page, `${theme} Illustrations on a phone`);
        await shot(page, `theme-tab-illustrations-${theme}-390`);
        // The reason is words on the page: `title` reaches neither a phone nor a keyboard.
        const offLine = [];
        for (const viewport of [PHONE, DESKTOP]) {
          await page.setViewportSize(viewport);
          const accent = page.locator('[data-role="illustration.accent"]');
          await accent.locator("button[aria-expanded]").first().click();
          const dark = accent.locator("[data-scheme-field]").nth(1);
          await dark.waitFor();
          const reason = dark.locator("[data-contrast-reason]");
          await reason.scrollIntoViewIfNeeded();
          assert.ok(
            await reason.isVisible(),
            `${viewport.width}: reason shown`,
          );
          assert.equal(await reason.innerText(), TOKEN_REASON);
          // A screen reader gets the sentence with the row it explains.
          assert.equal(
            await dark
              .locator("p:has(.font-mono)")
              .getAttribute("aria-describedby"),
            await reason.getAttribute("id"),
            `${viewport.width}: the row names its reason`,
          );
          assert.equal(
            await dark.locator('[data-contrast="unknown"]').innerText(),
            "Not measured",
          );
          // The sentence sits under its row: the value and its chip keep one line.
          const chipBox = await dark
            .locator('[data-contrast="unknown"]')
            .boundingBox();
          const valueBox = await dark.locator(".font-mono").boundingBox();
          const reasonBox = await reason.boundingBox();
          const centre = (box) => box.y + box.height / 2;
          if (Math.abs(centre(chipBox) - centre(valueBox)) > 2)
            offLine.push(
              `${theme} ${viewport.width}: chip centre ${centre(chipBox)}, value centre ${centre(valueBox)}`,
            );
          if (
            reasonBox.y <
            Math.max(chipBox.y + chipBox.height, valueBox.y + valueBox.height)
          )
            offLine.push(
              `${theme} ${viewport.width}: reason top ${reasonBox.y}, chip ${JSON.stringify(chipBox)}, value ${JSON.stringify(valueBox)}`,
            );
          const light = accent.locator("[data-scheme-field]").first();
          assert.equal(
            await light.locator("[data-contrast-reason]").count(),
            0,
            "a measured pair has nothing to explain",
          );
          await noSidewaysScroll(page, `${theme} open row, ${viewport.width}`);
          await shot(
            page,
            `theme-tab-illustrations-open-${theme}-${viewport.width}`,
          );
          await accent.locator("button[aria-expanded]").first().click();
        }
        assert.deepEqual(offLine, []);
        // A real failure on a phone: the chip stays whole in its row. DG-619: on every tab where
        // the served theme has one (the neutral pack: Diagrams; Brand and Slides all pass), and
        // at least one tab must.
        await page.setViewportSize(PHONE);
        const failing = [];
        for (const tab of ["Brand", "Slides", "Documents", "Diagrams"]) {
          await page.getByRole("tab", { name: tab, exact: true }).click();
          if (
            (await page.locator('[data-role] [data-contrast="fail"]').count()) >
            0
          )
            failing.push(tab);
        }
        assert.ok(failing.length > 0, "the served theme has a failing pair");
        for (const tab of failing) {
          await page.getByRole("tab", { name: tab, exact: true }).click();
          const chip = page
            .locator('[data-role] [data-contrast="fail"]')
            .first();
          await chip.scrollIntoViewIfNeeded();
          assert.ok(await chip.isVisible(), `${tab}: a failing chip shows`);
          assert.match(await chip.innerText(), /Below AA/);
          const box = await chip.boundingBox();
          assert.ok(
            box.x >= 0 && box.x + box.width <= PHONE.width,
            `${tab}: chip ${box.x} to ${box.x + box.width} fits the phone`,
          );
          await noSidewaysScroll(page, `${theme} ${tab} on a phone`);
          await shot(page, `theme-tab-${tab.toLowerCase()}-fail-${theme}-390`);
        }
        assert.deepEqual(errors, []);
        await close();
      },
    );

  for (const [section, name] of [
    ["themes", "corporate"],
    ["stories", "corporate"],
    ["documents", "plain"],
  ])
    await check(
      `an address to one of ${section}: loading, error with Retry, then the entry`,
      async () => {
        const editor = {
          themes: "[data-surface=theme-editor]",
          stories: "[data-surface=story-design-editor]",
          documents: "[data-surface=document-design-editor]",
        }[section];
        for (const theme of ["light", "dark"]) {
          // While the area is read, the entry's own skeleton stands for it, in its final place.
          const held = await open({
            scenario: "hold",
            wait: false,
            theme,
            hash: entryHash(section, name),
          });
          await held.page
            .locator('[data-editor-skeleton][aria-busy="true"]')
            .waitFor({ timeout: 15_000 });
          assert.equal(
            await held.page.locator("[data-design-error]").count(),
            0,
            "loading is not an error",
          );
          assert.equal(
            await held.page
              .locator('[aria-label="Loading"], [data-surface=section]')
              .count(),
            0,
            "no list tile of the section under an address to one entry",
          );
          assert.deepEqual(
            (await held.page.locator("[data-design-bar] li").allInnerTexts())
              .map((text) => text.trim())
              .filter(Boolean),
            ["Design", SECTION_LABELS[section], "Loading"],
            "the trail knows the section; the name is still to come",
          );
          assert.ok(
            await held.page.locator("[data-crumb-skeleton]").isVisible(),
            "a name-sized placeholder holds the last crumb",
          );
          const railBefore = await held.page.locator(RAIL).count();
          const firstBlock = await held.page
            .locator("[data-skeleton-first]")
            .boundingBox();
          await shot(held.page, `route-loading-${section}-${theme}-1280`);
          held.api.state.release();
          await ready(held.page);
          await held.page.locator(editor).waitFor();
          assert.equal(
            await held.page.locator(RAIL).count(),
            railBefore,
            "the rail stays as it was when the entry lands",
          );
          // The first thing under the bar: a reader's read-only notice, in every editor (DG-619:
          // the document editor's settings list no longer leads it). The check below this one
          // holds every pane to its place, for every entry at both widths.
          const landed = await held.page
            .locator(`${editor} [data-design-notice=readonly]`)
            .boundingBox();
          for (const axis of ["x", "y"])
            assert.ok(
              Math.abs(firstBlock[axis] - landed[axis]) <= 8,
              `${section} ${theme}: skeleton ${axis} ${firstBlock[axis]}, landed ${landed[axis]}`,
            );
          assert.deepEqual(held.errors, []);
          await held.close();

          const failing = await open({
            scenario: "error",
            wait: false,
            theme,
            hash: entryHash(section, name),
          });
          const panel = failing.page.locator("[data-design-error]");
          await panel.waitFor({ timeout: 15_000 });
          assert.match(await panel.innerText(), /did not load/);
          await shot(failing.page, `route-error-${section}-${theme}-1280`);
          failing.api.recover();
          await panel.getByRole("button", { name: "Retry" }).click();
          await ready(failing.page);
          await failing.page.locator(editor).waitFor();
          assert.deepEqual(failing.errors, []);
          await failing.close();

          // The same address on a phone, held and landed, for the eye.
          const phoneHeld = await open({
            scenario: "hold",
            wait: false,
            theme,
            viewport: PHONE,
            hash: entryHash(section, name),
          });
          await phoneHeld.page
            .locator('[data-editor-skeleton][aria-busy="true"]')
            .waitFor({ timeout: 15_000 });
          await noSidewaysScroll(phoneHeld.page, `${section} loading, phone`);
          await shot(phoneHeld.page, `route-loading-${section}-${theme}-390`);
          phoneHeld.api.state.release();
          await ready(phoneHeld.page);
          await phoneHeld.page.locator(editor).waitFor();
          await shot(phoneHeld.page, `route-landed-${section}-${theme}-390`);
          assert.deepEqual(phoneHeld.errors, []);
          await phoneHeld.close();
        }
      },
    );

  // A window narrowed past the phone width and back, or a rotated tablet: the layout around the
  // preview changes, and the preview keeps its colours.
  await check(
    "a theme's preview keeps its colours when the window crosses the phone width",
    async () => {
      const { page, errors, close } = await open({
        hash: entryHash("themes", "corporate"),
      });
      await page.locator("[data-surface=theme-editor]").waitFor();
      const fills = () =>
        page
          .locator("[data-preview=slide] rect")
          .first()
          .evaluate((rect) => getComputedStyle(rect).fill);
      const wide = await fills();
      assert.notEqual(wide, "rgb(0, 0, 0)", "the slide has its own background");
      for (const viewport of [PHONE, DESKTOP]) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(150);
        assert.equal(await fills(), wide, `at ${viewport.width}`);
        // A phone stacks the preview under the roles, and the shot has to show it.
        await page.locator("[data-preview=slide]").scrollIntoViewIfNeeded();
        await shot(page, `theme-preview-crossed-to-${viewport.width}`);
      }
      assert.deepEqual(errors, []);
      await close();
    },
  );

  // Every entry, not a sample: a skeleton that fits one design and jumps on another is the fault
  // this guards. Nothing here moves by more than the 8 px bar when the entry lands.
  await check(
    "every deep link's skeleton draws what lands, within 8 px, from 390 to 1920",
    async () => {
      const report = [];
      const atWidth = (width) => ({ width, height: 820 });
      const views = process.env.ATLAS_DESIGN_SKELETON_WIDTHS
        ? process.env.ATLAS_DESIGN_SKELETON_WIDTHS.split(",").map((width) =>
            atWidth(Number(width)),
          )
        : [DESKTOP, atWidth(1440), atWidth(1680), atWidth(1920), PHONE];
      // Whitepaper's settings stack over its two pages up to the phone's edge: its tallest case.
      const viewsOf = (design) =>
        design.name === "whitepaper" &&
        !process.env.ATLAS_DESIGN_SKELETON_WIDTHS
          ? [...views, atWidth(600)]
          : views;
      for (const [section, { editor, probes }] of Object.entries(LANDINGS))
        for (const design of DESIGNS.filter((d) => d.section === section))
          for (const viewport of viewsOf(design)) {
            const held = await open({
              scenario: "hold",
              wait: false,
              viewport,
              hash: entryHash(section, design.name),
            });
            await held.page
              .locator('[data-editor-skeleton][aria-busy="true"]')
              .waitFor({ timeout: 15_000 });
            const phone = viewport.width < 768;
            const railOpen = (await held.page.locator(RAIL).count()) > 0;
            const active = probes.filter((probe) =>
              probe[5] === "rail" ? railOpen : !(phone && probe[5]),
            );
            const before = [];
            for (const [, skeleton, , , index] of active)
              before.push(
                await nth(held.page.locator(skeleton), index).boundingBox(),
              );
            await shot(
              held.page,
              `deep-${section}-${design.name}-${viewport.width}-loading`,
            );
            const settingsBefore =
              section === "documents"
                ? await held.page.locator("[data-skeleton-first]").boundingBox()
                : null;
            held.api.state.release();
            await ready(held.page);
            await held.page.locator(editor).waitFor();
            // A slide and its thumbnails are fitted once their pane has been measured.
            await held.page.waitForTimeout(250);
            await shot(
              held.page,
              `deep-${section}-${design.name}-${viewport.width}-landed`,
            );
            // The one honest exception. A document's settings stack above its pages on a phone,
            // and how many settings it has is unknown until the read: only that growth may move
            // a page there, and it is reported by name. Everything else keeps the full bar.
            const settingsGrowth =
              settingsBefore && phone
                ? Math.abs(
                    (await held.page.locator(DOCUMENT_SETTINGS).boundingBox())
                      .height - settingsBefore.height,
                  )
                : 0;
            for (const [
              i,
              [label, , landed, edges, index],
            ] of active.entries()) {
              const after = await nth(
                held.page.locator(landed),
                index,
              ).boundingBox();
              for (const edge of edges) {
                const off = Math.abs(before[i][edge] - after[edge]);
                report.push({
                  explained:
                    edge === "y" && label.startsWith("page")
                      ? settingsGrowth
                      : 0,
                  section,
                  name: design.name,
                  width: viewport.width,
                  label,
                  edge,
                  skeleton: before[i][edge],
                  landed: after[edge],
                  off,
                });
              }
            }
            assert.deepEqual(held.errors, []);
            await held.close();
          }
      if (process.env.ATLAS_DESIGN_SKELETON_REPORT)
        console.log(`SKELETONS ${JSON.stringify(report)}`);
      const moved = report
        .filter(({ off, explained = 0 }) => Math.abs(off - explained) > 8)
        .map(
          ({ section, name, width, label, edge, skeleton, landed }) =>
            `${section}/${name} at ${width}, ${label} ${edge}: skeleton ${skeleton}, landed ${landed}`,
        );
      // A page's size follows the pane, never how many pages the design has.
      const firstPage = (name, width) =>
        report.find(
          (entry) =>
            entry.name === name &&
            entry.width === width &&
            entry.label === "page 1" &&
            entry.edge === "width",
        )?.landed;
      const sizes = [1280, 1440, 1680, 1920]
        .filter((width) => firstPage("plain", width) !== undefined)
        .map((width) => [
          width,
          firstPage("plain", width),
          firstPage("whitepaper", width),
        ]);
      for (const [width, plain, whitepaper] of sizes)
        assert.equal(
          plain,
          whitepaper,
          `first page at ${width}: Plain ${plain}, Whitepaper ${whitepaper}`,
        );
      console.log(
        `  first page, Plain and Whitepaper: ${JSON.stringify(sizes)}`,
      );
      assert.deepEqual(moved, []);
    },
  );

  // Owner 2026-11-13: the global library tree replaces the Design-only rail and sheet.
  for (const theme of ["light", "dark"])
    for (const viewport of [DESKTOP, PHONE])
      await check(
        `global navigation: one tree, one breadcrumb row and no Design tab, ${theme}, ${viewport.width}`,
        async () => {
          const { page, errors, close } = await open({
            theme,
            viewport,
            shell: true,
          });
          const toolbar = page.locator('[data-slot="diagram-toolbar"]');
          assert.equal(
            await page.locator("[data-design-area] aside").count(),
            0,
          );
          assert.equal(
            await page.locator("[data-design-area] [data-design-bar]").count(),
            0,
          );
          assert.equal(await page.locator("[data-sections-toggle]").count(), 0);
          assert.equal(await toolbar.locator("nav").count(), 1);
          assert.equal(await toolbar.innerText(), "Design");
          assert.equal(
            await page
              .locator('[data-slot="nav-final"]')
              .getByRole("link", { name: "Design", exact: true })
              .count(),
            0,
          );
          assert.equal(
            await page
              .getByRole("tab", { name: "Design", exact: true })
              .count(),
            0,
          );
          const mobile = viewport.width < 768;
          const openTabs = async () => {
            if (!mobile)
              return page
                .locator('[data-slot="doc-tabs"] [role="tab"]')
                .allTextContents();
            // DG-619: since DG-422 a phone has no tab switcher; its open tabs are in the sidebar
            // sheet that Menu opens (Home is the sheet's own first entry, not one of them).
            await page.locator('[data-slot="phone-menu"]').click();
            const sheetTabs = page.locator('[data-slot="phone-open-tab"]');
            await sheetTabs.first().waitFor();
            const names = await sheetTabs.allTextContents();
            await page.keyboard.press("Escape");
            await sheetTabs.first().waitFor({ state: "hidden" });
            return names;
          };
          const tabs = await openTabs();
          const toggle = mobile
            ? page.locator('[data-slot="phone-menu"]')
            : page
                .getByRole("button", { name: "Toggle Sidebar", exact: true })
                .first();
          if (mobile) await toggle.click();
          const root = page.locator("#managed-area-design");
          await root.waitFor();
          assert.equal(await root.count(), 1);
          assert.equal(
            tabs.length,
            mobile ? 1 : 2,
            "Home and the existing document tab remain open",
          );
          assert.equal(
            await page
              .locator('[data-slot="nav-final"]')
              .getByRole("link", { name: "Reviews & Trash", exact: true })
              .count(),
            1,
          );
          assert.equal(
            await page
              .locator('[data-slot="nav-final"]')
              .getByRole("link")
              .count(),
            1,
          );
          // DG-603: the sidebar lists design systems (one entry each); an entry opens the
          // system's overview, and the toolbar's one breadcrumb row reads Design › the system.
          const entry = page.locator("[data-design-system-entry]").first();
          await entry.waitFor();
          const systemId = await entry.getAttribute("data-design-system-entry");
          assert.match(
            (await entry.innerText()).trim(),
            /^Corporate$/,
            "the entry is the system's label, not a kind of design",
          );
          assert.equal(
            await page.locator("[data-design-entry]").count(),
            0,
            "no per-kind tree is left",
          );
          await entry.click();
          await page.waitForFunction(
            (hash) => location.hash === hash,
            `#m/design/${systemId}`,
          );
          await page.locator("[aria-label='Design system']").first().waitFor();
          assert.deepEqual(
            await openTabs(),
            tabs,
            "the existing tabs and their order are unchanged",
          );
          assert.equal(await toolbar.locator("nav").count(), 1);
          const crumbs = (await toolbar.locator("nav").innerText()).replace(
            /\s+/g,
            " ",
          );
          assert.match(crumbs, mobile ? /Corporate/ : /Design Corporate/);
          assert.equal(
            await page.locator("[data-design-area] [data-design-bar]").count(),
            0,
          );
          if (mobile) {
            await toggle.click();
            await entry.waitFor();
            await shot(page, `global-design-tree-${theme}-${viewport.width}`);
            await page.keyboard.press("Escape");
            await entry.waitFor({ state: "hidden" });
            assert.equal(await entry.isVisible(), false);
          }
          await noSidewaysScroll(
            page,
            `global navigation ${theme} ${viewport.width}`,
          );
          await shot(page, `global-design-${theme}-${viewport.width}`);
          assert.deepEqual(errors, []);
          await close();
        },
      );

  for (const viewport of [DESKTOP, PHONE])
    await check(
      `global navigation: long names and page actions fit one toolbar at ${viewport.width}`,
      async () => {
        const { page, errors, close } = await open({
          shell: true,
          role: "admin",
          scenario: "long-name",
          viewport,
          hash: entryHash("documents", "whitepaper"),
        });
        const toolbar = page.locator('[data-slot="diagram-toolbar"]');
        await toolbar.getByText("for the northern region").waitFor();
        const bounds = await toolbar.boundingBox();
        await oneRowToolbar(toolbar, `global long name ${viewport.width}`);
        assert.ok(bounds.x + bounds.width <= viewport.width);
        assert.equal(
          await page.locator("[data-design-area] [data-design-bar]").count(),
          0,
        );
        await noSidewaysScroll(page, `global long name ${viewport.width}`);
        // DG-619: a phone opens its sidebar sheet with Menu (DG-422), not the strip's opener.
        if (viewport.width < 768)
          await page.locator('[data-slot="phone-menu"]').click();
        await page.locator("[data-design-system-entry]").first().waitFor();
        await shot(page, `global-long-name-${viewport.width}`);
        if (viewport.width > 768) {
          // DG-603: Design home draws its action (New design system) once, in the page's own
          // header beside its other controls, and none in the global toolbar.
          await go(page, "#m/design");
          await page
            .locator('[data-surface="overview"] header [data-create-theme]')
            .waitFor();
          assert.equal(
            await page.locator("[data-create-theme]").count(),
            1,
            "home offers New design system once, in its header",
          );
          assert.equal(await toolbar.locator("[data-create-theme]").count(), 0);
          // DG-604, DG-608: the Colours page's New design system sits in its More menu, whose
          // trigger is in the global toolbar; the Colours list offers no New draft (DG-608).
          await go(page, listHash("themes"));
          await toolbar.locator("[data-colours-more]").waitFor();
          assert.equal(
            await toolbar.locator("[data-colours-more]").count(),
            1,
            "section actions use the global toolbar",
          );
          assert.equal(
            await toolbar.locator("[data-create-draft]").count(),
            0,
            "the Colours list offers no New draft (DG-608)",
          );
          assert.equal(await openMore(page), true, "the More menu opens");
          const menu = page.getByRole("menu");
          assert.equal(await menu.locator("[data-create-theme]").count(), 1);
          assert.equal(
            await menu.locator("[data-create-draft]").count(),
            0,
            "the Colours More menu offers no New draft (DG-608)",
          );
          await closeMore(page);
          assert.equal(
            await page
              .locator("[data-design-area] [data-create-draft]")
              .count(),
            0,
          );
          await oneRowToolbar(toolbar, `Colours list ${viewport.width}`);
        }
        assert.deepEqual(errors, []);
        await close();
      },
    );

  // A long group's tabs stay, as the story editor's do.
  for (const theme of ["light", "dark"])
    for (const viewport of [DESKTOP, PHONE])
      await check(
        `theme tabs stay over a long group, ${theme}, ${viewport.width}: nothing hides under them`,
        async () => {
          const { page, errors, close } = await open({
            theme,
            viewport,
            hash: entryHash("themes", "corporate"),
          });
          await page.locator("[data-surface=theme-editor]").waitFor();
          const where = `${theme} ${viewport.width}`;
          const tabs = page.locator("[role=tablist]");
          const rows = page.locator("[data-role]");
          // The gap a reader meets at rest, which every later stop has to keep.
          const opening = async () => {
            const band = await tabs.boundingBox();
            return (await rows.first().boundingBox()).y - band.y - band.height;
          };
          const atRest = await opening();
          assert.ok(
            atRest > 0,
            `${where}: the list opens ${atRest} under the tabs`,
          );
          await rows
            .last()
            .evaluate((row) => row.scrollIntoView({ block: "end" }));
          await page.waitForTimeout(100);
          const bar = await page.locator("[data-design-bar]").boundingBox();
          const stuck = await tabs.boundingBox();
          assert.ok(
            stuck.y >= bar.y + bar.height - 1,
            `${where}: tabs at ${stuck.y}, the bar ends ${bar.y + bar.height}`,
          );
          assert.ok(stuck.y + stuck.height <= viewport.height, where);
          // The list has really moved under them, and they keep the pane's own ground.
          const first = await rows.first().boundingBox();
          assert.ok(first.y < stuck.y, `${where}: nothing scrolled`);
          const grounds = await tabs.evaluate((list) => ({
            tabs: getComputedStyle(list.parentElement).backgroundColor,
            pane: getComputedStyle(list.closest("[data-design-area]"))
              .backgroundColor,
          }));
          assert.equal(
            grounds.tabs,
            grounds.pane,
            `${where}: the tabs' ground`,
          );
          if (viewport.width < 768) {
            const notice = await page
              .locator("[data-design-notice=readonly]")
              .boundingBox();
            assert.ok(
              notice.y + notice.height <= stuck.y,
              `${where}: the notice has scrolled away`,
            );
          }
          // No row shows through above them: their ground reaches the scroller's top, and the
          // tabs keep the room they have at rest.
          const above = await tabs.evaluate((list) => {
            let scroller = list.parentElement;
            while (getComputedStyle(scroller).overflowY !== "auto")
              scroller = scroller.parentElement;
            const top = scroller.getBoundingClientRect().top;
            const box = list.getBoundingClientRect();
            const hit = document.elementFromPoint(box.left + 8, top + 2);
            return {
              room: box.top - top,
              ground: list.parentElement.contains(hit)
                ? "tabs"
                : hit?.closest("[data-role]")
                  ? "a row"
                  : "other",
            };
          });
          assert.deepEqual(above, { room: 16, ground: "tabs" }, where);
          await shot(page, `theme-tabs-stuck-${theme}-${viewport.width}`);
          // Walking back through the rows by keyboard, no focus is hidden under the tabs.
          await rows
            .last()
            .locator("button")
            .first()
            .evaluate((button) => button.focus());
          for (let step = 0; step < 16; step += 1) {
            await page.keyboard.press("Shift+Tab");
            // The ring is part of what has to show: its top, not the button's.
            const seen = await page.evaluate(() => {
              const active = document.activeElement;
              const row = active?.closest("[data-role]");
              if (!row) return null;
              const style = getComputedStyle(active);
              const outline =
                style.outlineStyle === "none"
                  ? 0
                  : parseFloat(style.outlineWidth) +
                    parseFloat(style.outlineOffset);
              const spreads = [
                ...style.boxShadow.matchAll(/(?:-?[\d.]+px ){3}(-?[\d.]+)px/g),
              ].map((match) => Number(match[1]));
              return {
                top: active.getBoundingClientRect().top,
                ring: Math.max(outline, ...spreads),
              };
            });
            if (seen === null) break;
            assert.ok(seen.ring > 0, `${where}: a focused row shows a ring`);
            const under = await tabs.boundingBox();
            assert.ok(
              seen.top - seen.ring >= under.y + under.height,
              `${where}: ring top at ${seen.top - seen.ring}, tabs end ${under.y + under.height}`,
            );
          }
          // From the end of the list another tab answers, and its group starts at its first role.
          await rows
            .last()
            .evaluate((row) => row.scrollIntoView({ block: "end" }));
          await page.getByRole("tab", { name: "Slides", exact: true }).click();
          assert.equal(
            await page
              .getByRole("tab", { name: "Slides", exact: true })
              .getAttribute("aria-selected"),
            "true",
            where,
          );
          await page.waitForTimeout(100);
          const changed = await opening();
          assert.ok(
            Math.abs(changed - atRest) <= 1,
            `${where}: the new group opens ${changed} under the tabs, at rest ${atRest}`,
          );
          await shot(page, `theme-tabs-changed-${theme}-${viewport.width}`);
          assert.deepEqual(errors, []);
          await close();
        },
      );

  await check("the Layouts count ends with its thumbnails", async () => {
    for (const viewport of [DESKTOP, { width: 1024, height: 820 }, PHONE]) {
      const { page, errors, close } = await open({
        viewport,
        hash: entryHash("stories", "corporate"),
      });
      await page.locator("[data-surface=story-design-editor]").waitFor();
      if (viewport.width >= 768) {
        const count = await page
          .locator('nav[aria-label="Master and layouts"] h3 + span')
          .boundingBox();
        const thumbnail = await page
          .locator("[data-rail-thumbnail]")
          .first()
          .boundingBox();
        assert.ok(
          Math.abs(count.x + count.width - thumbnail.x - thumbnail.width) <= 1,
          `at ${viewport.width}: the count ends ${count.x + count.width}, the thumbnail ${thumbnail.x + thumbnail.width}`,
        );
      }
      assert.deepEqual(errors, []);
      await close();
    }
  });

  await check(
    "a version row has no column for a note nobody wrote",
    async () => {
      const { page, errors, close } = await open({
        hash: entryHash("stories", "corporate"),
      });
      await page.getByRole("tab", { name: "Versions" }).click();
      const gaps = await page
        .locator("[role=tabpanel][data-state=active] ol li")
        .first()
        .evaluate((row) => {
          // What a reader sees: an empty spacer is the hole, not one of the things it separates.
          const boxes = [...row.children]
            .filter((child) => child.textContent.trim())
            .map((child) => child.getBoundingClientRect())
            .sort((a, b) => a.left - b.left);
          return boxes.slice(1).map((box, at) => box.left - boxes[at].right);
        });
      assert.ok(Math.max(...gaps) <= 16, `gaps ${gaps}`);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "a document's settings and pages share a right edge while they stack",
    async () => {
      for (const width of [390, 600]) {
        const viewport = { width, height: 820 };
        const held = await open({
          scenario: "hold",
          wait: false,
          viewport,
          hash: entryHash("documents", "whitepaper"),
        });
        await held.page.locator("[data-editor-skeleton]").waitFor();
        const edge = (locator) =>
          locator.evaluate((node) => node.getBoundingClientRect().right);
        assert.equal(
          await edge(held.page.locator("[data-skeleton-first]")),
          await edge(
            held.page
              .locator("[data-skeleton-page]")
              .first()
              .locator("xpath=ancestor::div[contains(@class, 'grid')][1]"),
          ),
          `skeleton at ${width}`,
        );
        held.api.state.release();
        await ready(held.page);
        await held.page.locator("[data-page-preview]").waitFor();
        assert.equal(
          await edge(held.page.locator(DOCUMENT_SETTINGS)),
          await edge(held.page.locator("[data-page-preview]")),
          `landed at ${width}`,
        );
        assert.deepEqual(held.errors, []);
        await held.close();
      }
      // Side by side, the settings keep their measure.
      const { page, errors, close } = await open({
        hash: entryHash("documents", "whitepaper"),
      });
      await page.locator("[data-page-preview]").waitFor();
      // DG-619: the column's measure is the editor's (md:max-w-lg), 32rem.
      assert.ok(
        (await page.locator(DOCUMENT_SETTINGS).boundingBox()).width <= 512,
      );
      assert.deepEqual(errors, []);
      await close();
    },
  );

  await check(
    "a long name runs up to what stands beside it, the Default badge or Set as default",
    async () => {
      const { page, errors, close } = await open({
        role: "admin",
        scenario: "long-name",
        hash: listHash("documents"),
      });
      const actions = page.locator("[data-card-action]");
      const measure = () =>
        page.locator("li:has([data-card-action])").evaluateAll((all) =>
          all.map((card) => {
            const title = card.querySelector("[data-card-title] .truncate");
            const action = card.querySelector("[data-card-action] > *");
            return {
              action: action.textContent.trim(),
              cut: title.scrollWidth > title.clientWidth,
              gap:
                action.getBoundingClientRect().left -
                title.getBoundingClientRect().right,
            };
          }),
        );
      // DG-606: Whitepaper is the system's and shows on its Documents page, where Set as default
      // is a More menu item, so nothing stands beside its name: the heading stays in its card.
      const heading = page.locator('[data-document-design="whitepaper"] h2');
      await heading.waitFor({ timeout: 15_000 });
      const inCard = await heading.evaluate((node) => {
        const card = node.closest("[data-document-design]");
        return (
          node.getBoundingClientRect().right <=
          card.getBoundingClientRect().right
        );
      });
      assert.equal(inCard, true, "Whitepaper's long name stays in its card");
      // Plain (Default) is in no package: its card on the unfiled list keeps the badge.
      await go(page, unfiledHash("documents"));
      await actions.first().waitFor();
      const gaps = await measure();
      assert.deepEqual(
        gaps.map(({ action }) => action),
        ["Default"],
      );
      for (const { action, cut, gap } of gaps) {
        assert.ok(
          cut,
          `${action}: the fixture's name is long enough to be cut`,
        );
        // The inset is a spacing step, so what is left is the 4 px floor plus at
        // most one of the 16 px between the steps that fit.
        assert.ok(gap >= 4 && gap <= 20, `${action}: ${gap} px between them`);
      }
      assert.deepEqual(errors, []);
      await close();
    },
  );

  for (const viewport of [
    { width: 1920, height: 820 },
    { width: 1680, height: 820 },
    DESKTOP,
  ])
    await check(
      `a story design's heading stays with its slide at ${viewport.width} by ${viewport.height}`,
      async () => {
        const held = await open({
          scenario: "hold",
          wait: false,
          viewport,
          hash: entryHash("stories", "corporate"),
        });
        await held.page.locator("[data-skeleton-canvas]").waitFor();
        const slideBefore = await held.page
          .locator("[data-skeleton-canvas]")
          .boundingBox();
        const headingBefore = await held.page
          .locator("[data-skeleton-heading]")
          .boundingBox();
        assert.ok(
          Math.abs(headingBefore.x - slideBefore.x) <= 1,
          `skeleton: heading ${headingBefore.x}, slide ${slideBefore.x}`,
        );
        await shot(held.page, `story-heading-loading-${viewport.width}`);
        held.api.state.release();
        await ready(held.page);
        await held.page.locator("[data-surface=story-design-editor]").waitFor();
        await held.page.waitForTimeout(250);
        const slide = await held.page
          .locator("[data-canvas-pane] > div")
          .boundingBox();
        const heading = await held.page
          .locator(STORY_HEADING)
          .first()
          .boundingBox();
        const row = await held.page
          .locator("[data-canvas-heading]")
          .boundingBox();
        assert.ok(
          Math.abs(heading.x - slide.x) <= 1,
          `heading ${heading.x}, slide ${slide.x}`,
        );
        assert.ok(
          Math.abs(row.x + row.width - slide.x - slide.width) <= 1,
          `the row ends ${row.x + row.width}, the slide ${slide.x + slide.width}`,
        );
        await shot(held.page, `story-heading-landed-${viewport.width}`);
        assert.deepEqual(held.errors, []);
        await held.close();
      },
    );

  // A nudge is a list past its rest by no more than the gap it opens with: still clear of the
  // tabs, and a new group has to open as far under them as ever. So does one from far under them.
  for (const viewport of [{ width: 1280, height: 480 }, PHONE])
    await check(
      `a new theme group opens at its gap after a small nudge at ${viewport.width}, and stays put at rest`,
      async () => {
        const { page, errors, close } = await open({
          viewport,
          hash: entryHash("themes", "corporate"),
        });
        await page.locator("[data-surface=theme-editor]").waitFor();
        const tabs = page.locator("[role=tablist]");
        const rows = page.locator("[data-role]");
        const opening = async () => {
          const band = await tabs.boundingBox();
          return (await rows.first().boundingBox()).y - band.y - band.height;
        };
        // A real press where the tab already stands. Playwright's own click first scrolls the
        // tab out of the scroll padding, back to the top, and would hide the nudge.
        const change = async (name) => {
          const box = await page
            .getByRole("tab", { name, exact: true })
            .boundingBox();
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          await page.waitForTimeout(100);
        };
        const scroller = () =>
          tabs.evaluate((list) => {
            let at = list.parentElement;
            while (getComputedStyle(at).overflowY !== "auto")
              at = at.parentElement;
            return at.scrollTop;
          });
        const atRest = await opening();
        // At rest a tab change moves nothing, on a phone not even the notice above the tabs.
        assert.equal(await scroller(), 0, "the editor opens at the top");
        await change("Slides");
        assert.equal(await scroller(), 0, "at rest nothing scrolls");
        await change("Brand");
        for (const nudge of [1, 5, 12, 200]) {
          await page.locator("ul:has(> [data-role])").evaluate((list, by) => {
            let at = list.parentElement;
            while (getComputedStyle(at).overflowY !== "auto")
              at = at.parentElement;
            list.scrollIntoView({ block: "start" });
            at.scrollTop += by;
          }, nudge);
          const nudged = await opening();
          assert.ok(
            Math.abs(nudged - (atRest - nudge)) <= 1,
            `${nudge} px: the old group opens ${nudged}, at rest ${atRest}`,
          );
          await change("Slides");
          const changed = await opening();
          assert.ok(
            Math.abs(changed - atRest) <= 1,
            `${nudge} px: the new group opens ${changed}, at rest ${atRest}`,
          );
          await change("Brand");
          assert.ok(
            Math.abs((await opening()) - atRest) <= 1,
            `${nudge} px: back on the first group`,
          );
        }
        assert.deepEqual(errors, []);
        await close();
      },
    );

  // The colour a person sees at an element: its own over everything behind it, as drawn.
  const seenFill = (locator) =>
    locator.evaluate((element) => {
      const layers = [];
      for (let at = element; at; at = at.parentElement)
        layers.unshift(getComputedStyle(at).backgroundColor);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 1, 1);
      for (const layer of layers) {
        context.fillStyle = layer;
        context.fillRect(0, 0, 1, 1);
      }
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    });
  for (const theme of ["light", "dark"])
    await check(
      `an Overridden chip keeps its shape in an open row, ${theme}, under the pointer or not`,
      async () => {
        const { page, errors, close } = await open({
          theme,
          hash: entryHash("themes", "corporate"),
        });
        await page.locator("[data-surface=theme-editor]").waitFor();
        const row = page.locator("[data-role][data-overridden]").first();
        const chip = row.locator("[data-row-status] [data-slot=badge]");
        const apart = async (when) => {
          await page.waitForTimeout(300);
          const fill = await seenFill(chip);
          const ground = await seenFill(chip.locator("xpath=.."));
          const step = Math.max(
            ...fill.map((channel, at) => Math.abs(channel - ground[at])),
          );
          console.log(`  ${theme}, ${when}: chip ${fill}, row ${ground}`);
          assert.ok(step >= 8, `${theme}, ${when}: chip ${fill} on ${ground}`);
        };
        await row.locator("button[aria-expanded]").first().click();
        await apart("open, under the pointer");
        await page.mouse.move(0, 0);
        await apart("open");
        if (shots)
          await row.screenshot({
            path: `${shots}/open-row-overridden-${theme}-1280.png`,
          });
        assert.deepEqual(errors, []);
        await close();
      },
    );

  // Every frame of the landing, from the first: a stable picture at rest says nothing about one
  // frame drawn before the pane was measured.
  for (const viewport of [DESKTOP, { width: 1680, height: 820 }])
    await check(
      `a story design lands whole at ${viewport.width}: no frame has the heading elsewhere or the slide at another size`,
      async () => {
        const held = await open({
          scenario: "hold",
          wait: false,
          viewport,
          hash: entryHash("stories", "corporate"),
        });
        await held.page.locator("[data-skeleton-canvas]").waitFor();
        await held.page.evaluate(() => {
          const frames = (window.landingFrames = []);
          const read = () => {
            const heading = document.querySelector("[data-canvas-heading] h2");
            const slide = document.querySelector("[data-canvas-pane] > div");
            if (heading && slide)
              frames.push({
                heading: heading.getBoundingClientRect().left,
                slide: slide.getBoundingClientRect().width,
              });
            requestAnimationFrame(read);
          };
          requestAnimationFrame(read);
        });
        held.api.state.release();
        await held.page.locator("[data-surface=story-design-editor]").waitFor();
        await held.page.waitForTimeout(400);
        const frames = await held.page.evaluate(() => window.landingFrames);
        const last = frames.at(-1);
        assert.ok(last, "frames were read");
        console.log(
          `  landing at ${viewport.width}: ${frames.length} frames, first ${JSON.stringify(frames[0])}, last ${JSON.stringify(last)}`,
        );
        assert.deepEqual(
          frames.filter(
            ({ heading, slide }) =>
              Math.abs(heading - last.heading) > 1 ||
              Math.abs(slide - last.slide) > 1,
          ),
          [],
        );
        assert.deepEqual(held.errors, []);
        await held.close();
      },
    );

  // What a skeleton's panes are made of, not only where they sit: a pane that changes colour on
  // landing jumps as surely as one that moves.
  await check(
    "a skeleton's panes, lines and tab labels are the ones that land, in both schemes",
    async () => {
      // The colour a person sees behind an element: its own, or the nearest fill behind it.
      const fillOf = (locator) =>
        locator.evaluate((element) => {
          for (let at = element; at; at = at.parentElement) {
            const { backgroundColor } = getComputedStyle(at);
            if (!/^(transparent|rgba\(0, 0, 0, 0\))$/.test(backgroundColor))
              return backgroundColor;
          }
          return "none";
        });
      const ruleOf = (locator) =>
        locator.evaluate((element) => {
          const { borderBottomColor, borderBottomWidth, borderBottomStyle } =
            getComputedStyle(element);
          return {
            color: borderBottomColor,
            width: borderBottomWidth,
            style: borderBottomStyle,
          };
        });
      for (const theme of ["light", "dark"]) {
        for (const viewport of [DESKTOP, PHONE]) {
          const phone = viewport.width < 768;
          // DG-619: the skeleton draws as many tabs as land. The corporate story design is the
          // organization's default, so it lands with five: Layouts, Presentation, Atlas waiting
          // screen, Preview, Versions.
          for (const [section, labels] of [
            ["themes", 5],
            ["stories", 5],
          ]) {
            const held = await open({
              scenario: "hold",
              wait: false,
              theme,
              viewport,
              hash: entryHash(section, "corporate"),
            });
            const where = `${section} ${theme} ${viewport.width}`;
            const skeleton = held.page.locator("[data-editor-skeleton]");
            await skeleton.waitFor({ timeout: 15_000 });
            const labelBlocks = held.page.locator(
              "[data-skeleton-tabs] [data-skeleton-tab-label]",
            );
            assert.equal(await labelBlocks.count(), labels, where);
            for (const box of await labelBlocks.all())
              assert.equal((await box.boundingBox()).height, 20, where);
            const inspector = held.page.locator("[data-skeleton-inspector]");
            const roles = held.page.locator("[data-skeleton-roles]");
            const before = {
              rule: await ruleOf(
                held.page
                  .locator("[data-skeleton-tab-row], [data-skeleton-tabs]")
                  .first(),
              ),
              inspector:
                !phone && section === "stories"
                  ? {
                      header: await fillOf(inspector.locator("> :first-child")),
                      body: await fillOf(inspector.locator("> :last-child")),
                    }
                  : null,
              inspectorInk:
                !phone && section === "stories"
                  ? {
                      band: await fillOf(inspector.locator("> :first-child")),
                      label: await fillOf(
                        inspector.locator("[data-skeleton-inspector-label]"),
                      ),
                      labelX: (
                        await inspector
                          .locator("[data-skeleton-inspector-label]")
                          .boundingBox()
                      ).x,
                      lineX: (
                        await inspector
                          .locator("[data-skeleton-inspector-line]")
                          .first()
                          .boundingBox()
                      ).x,
                      lines: await inspector
                        .locator("[data-skeleton-inspector-line]")
                        .evaluateAll((all) => ({
                          count: all.length,
                          height:
                            all.at(-1).getBoundingClientRect().bottom -
                            all[0].getBoundingClientRect().top,
                        })),
                    }
                  : null,
              split:
                !phone && section === "themes"
                  ? await roles.evaluate((element) => ({
                      color: getComputedStyle(element).borderRightColor,
                      line: getComputedStyle(element).borderRightWidth,
                      right: element.getBoundingClientRect().right,
                    }))
                  : null,
            };
            held.api.state.release();
            await ready(held.page);
            await held.page.locator(LANDINGS[section].editor).waitFor();
            assert.equal(
              await held.page.locator("[role=tablist] [role=tab]").count(),
              labels,
              `${where}: the tabs that land`,
            );
            assert.deepEqual(
              before.rule,
              await ruleOf(held.page.locator("[role=tablist]")),
              `${where}: the tab row's rule`,
            );
            if (before.inspector) {
              const panel = held.page.locator(
                "[data-inspector-slot] [data-slot=inspector-panel-container] > div",
              );
              assert.deepEqual(
                before.inspector,
                {
                  header: await fillOf(panel.locator("> :first-child")),
                  body: await fillOf(panel.locator("> :last-child")),
                },
                `${where}: the inspector`,
              );
              // Its label shows on the band, and label and lines start and end where the text does.
              const ink = before.inspectorInk;
              assert.notEqual(ink.label, ink.band, `${where}: label on band`);
              const textOf = (part) =>
                panel.locator(part).evaluate((element) => {
                  const walker = document.createTreeWalker(
                    element,
                    NodeFilter.SHOW_TEXT,
                  );
                  const range = document.createRange();
                  const boxes = [];
                  while (walker.nextNode()) {
                    if (!walker.currentNode.textContent.trim()) continue;
                    range.selectNodeContents(walker.currentNode);
                    boxes.push(range.getBoundingClientRect());
                  }
                  return {
                    left: boxes[0].left,
                    height: boxes.at(-1).bottom - boxes[0].top,
                  };
                });
              const label = await textOf("> :first-child");
              const body = await textOf("> :last-child");
              assert.ok(
                Math.abs(ink.labelX - label.left) <= 1,
                `${where}: label x ${ink.labelX}, text ${label.left}`,
              );
              assert.ok(
                Math.abs(ink.lineX - body.left) <= 1,
                `${where}: line x ${ink.lineX}, text ${body.left}`,
              );
              assert.ok(
                Math.abs(ink.lines.height - body.height) <= 8,
                `${where}: lines ${ink.lines.height} tall, text ${body.height}`,
              );
            }
            if (before.split) {
              const handle = held.page.locator(
                "[data-resize-handle], [data-panel-resize-handle-id]",
              );
              const landed = await handle.first().evaluate((element) => ({
                color: getComputedStyle(element).backgroundColor,
                line: `${element.getBoundingClientRect().width}px`,
                right: element.getBoundingClientRect().right,
              }));
              assert.equal(before.split.color, landed.color, `${where}: split`);
              assert.equal(before.split.line, landed.line, `${where}: split`);
              assert.ok(
                Math.abs(before.split.right - landed.right) <= 8,
                `${where}: split at ${before.split.right}, lands at ${landed.right}`,
              );
            }
            assert.deepEqual(held.errors, []);
            await held.close();
          }
        }
      }
    },
  );

  // A sentence read once does not keep a fifth of a phone for as long as the screen is open.
  await check(
    "on a phone the read-only notice is the scroller's first child and scrolls away with it",
    async () => {
      for (const theme of ["light", "dark"]) {
        for (const [section, tabs] of [
          ["themes", []],
          ["stories", ["Preview", "Versions"]],
        ]) {
          const where = `${section} ${theme}`;
          const { page, errors, close } = await open({
            theme,
            viewport: PHONE,
            hash: entryHash(section, "corporate"),
          });
          await page.locator(LANDINGS[section].editor).waitFor();
          const notice = page.locator("[data-design-notice=readonly]");
          // The screen's scroller, found from the bar: the check holds wherever the notice is.
          const scrollAway = () =>
            notice.evaluate((element) => {
              const bar = document.querySelector("[data-design-bar]");
              const scroller =
                bar.parentElement.querySelector(".overflow-y-auto");
              const room = scroller.scrollHeight - scroller.clientHeight;
              scroller.scrollTop = scroller.scrollHeight;
              return {
                room,
                bottom: element.getBoundingClientRect().bottom,
                bar: bar.getBoundingClientRect().bottom,
              };
            });
          await scrollAway();
          await page.waitForTimeout(100);
          const end = await scrollAway();
          assert.ok(end.room > 0, `${where}: the list has somewhere to scroll`);
          assert.ok(
            end.bottom < end.bar,
            `${where}: notice bottom ${end.bottom}, bar bottom ${end.bar}`,
          );
          assert.ok(
            await notice.evaluate(
              (element) =>
                element.closest(".overflow-y-auto")?.firstElementChild ===
                element,
            ),
            `${where}: the scroller's first child`,
          );
          await noSidewaysScroll(page, where);
          await shot(page, `phone-notice-scrolled-${section}-${theme}-390`);
          // Every other tab of the same screen says it too, in the same way.
          for (const tab of tabs) {
            await page.getByRole("tab", { name: tab, exact: true }).click();
            await notice.waitFor();
            await noSidewaysScroll(page, `${where} ${tab}`);
            await shot(page, `phone-notice-${tab}-${section}-${theme}-390`);
          }
          assert.deepEqual(errors, []);
          await close();
          // And its skeleton holds the place inside the same scroller.
          const held = await open({
            scenario: "hold",
            wait: false,
            theme,
            viewport: PHONE,
            hash: entryHash(section, "corporate"),
          });
          const block = held.page.locator("[data-skeleton-notice]");
          await block.waitFor({ timeout: 15_000 });
          assert.ok(
            await block.evaluate(
              (element) =>
                element.closest(".overflow-y-auto")?.firstElementChild ===
                element,
            ),
            `${where}: the skeleton's notice is the scroller's first child`,
          );
          held.api.state.release();
          await held.close();
        }
      }
    },
  );

  await check(
    "keyboard: Tab reaches the cards with a visible ring and Enter opens",
    async () => {
      for (const theme of ["light", "dark"]) {
        const { page, errors, close } = await open({ theme });
        let ring = null;
        for (let i = 0; i < 30; i += 1) {
          await page.keyboard.press("Tab");
          ring = await focusRing(page);
          if (ring.open?.startsWith("system-")) break;
        }
        assert.ok(
          ring?.open?.startsWith("system-"),
          "Tab reaches a design system card",
        );
        assert.ok(ring.visible, `${theme}: no focus ring`);
        assert.ok(
          ring.contrast >= 3,
          `${theme}: focus ring ${ring.contrast.toFixed(2)}:1 ${JSON.stringify(ring)}`,
        );
        await shot(page, `keyboard-focus-${theme}-1280`);
        await page.keyboard.press("Enter");
        await page.waitForFunction(
          (open) => location.hash === `#m/design/${open.slice(7)}`,
          ring.open,
        );
        await page.locator('[aria-label="Design system"]').waitFor();
        assert.deepEqual(errors, []);
        await close();
      }
    },
  );

  // FIX 1-4 (fix round 2): the canvas and a real rendered slide, for each layout of the stored
  // design. The real side comes from the slide engine alone (`buildPreview`, the shipped stylesheet)
  // with no help from the canvas, so a drifting canvas fails here.
  await check(
    "real slide: every layout's canvas draws what the slide engine draws",
    async () => {
      const { page, errors, close } = await open({
        hash: entryHash("stories", "corporate"),
      });
      const manifest = parse(storyText);
      const origin = new URL(harness).origin;
      const { slides } = buildPreview(manifest, {
        resolve: (ref) =>
          ref.startsWith("design/")
            ? `${origin}${designSrc(ref.slice("design/".length))}`
            : null,
        footnote: "Q3 business review",
        confidentiality: "Internal",
      });
      const editor = page.locator("[data-surface=story-design-editor]");
      await editor.locator("[data-zone-box]").first().waitFor();
      // The app's own Inter, so the real slide wraps its lines as it does in the app.
      const fontFaces = await page.evaluate(() =>
        [...document.styleSheets].flatMap((sheet) =>
          [...sheet.cssRules]
            .filter((rule) => rule instanceof CSSFontFaceRule)
            .map((rule) => rule.cssText),
        ),
      );
      const stylesheet = `${fontFaces.join("\n")}\n${presentationStylesheet(manifest)}\nbody { margin: 0; }`;
      const real = await page.context().newPage();
      await real.setViewportSize({ width: 1920, height: 1080 });

      // What one drawing shows, in canvas pixels: its images, and for each zone its box and the type
      // of the first text inside it.
      const measure = (slide) => {
        const box = slide.getBoundingClientRect();
        const scale = box.width / 1920;
        const rect = (node) => {
          const r = node.getBoundingClientRect();
          return {
            x: (r.x - box.x) / scale,
            y: (r.y - box.y) / scale,
            w: r.width / scale,
            h: r.height / scale,
          };
        };
        const firstText = (root) => {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let t = walker.nextNode(); t; t = walker.nextNode())
            if (t.textContent.trim()) return t;
          return null;
        };
        const images = {};
        // The design's own pictures: a sample photo in a region is the preview's, not the design's.
        for (const img of slide.querySelectorAll(
          'img[src*="/icons/design/"]',
        )) {
          const slug = decodeURIComponent(
            new URL(img.src).pathname.split("/").pop(),
          ).replace(/\.[a-z]+$/, "");
          const style = getComputedStyle(img);
          images[slug] = { ...rect(img), transform: style.transform };
        }
        const zones = {};
        for (const zone of slide.querySelectorAll(
          ":scope > [data-region], :scope > [data-zone], [data-zone-box]",
        )) {
          const id =
            zone.dataset.region ?? zone.dataset.zone ?? zone.dataset.zoneBox;
          const text = firstText(zone);
          const entry = { box: rect(zone) };
          if (text) {
            const style = getComputedStyle(text.parentElement);
            const range = document.createRange();
            range.selectNodeContents(text);
            const line = range.getClientRects()[0];
            entry.type = {
              size: Number.parseFloat(style.fontSize),
              leading: Number.parseFloat(style.lineHeight),
              weight: style.fontWeight,
              colour: style.color,
              family: style.fontFamily.split(",")[0].replaceAll('"', ""),
              align: style.textAlign,
            };
            entry.line = {
              x: (line.x - box.x) / scale,
              y: (line.y - box.y) / scale,
              right: (line.right - box.x) / scale,
            };
            entry.words = text.textContent;
            // Distinct tops, not rects: a truncated line is one line of several fragments.
            entry.lines = new Set(
              [...range.getClientRects()].map((rect) => Math.round(rect.top)),
            ).size;
          }
          const item = zone.querySelector("li");
          const list = item?.parentElement;
          if (item) {
            const range = document.createRange();
            range.selectNodeContents(item);
            entry.list = {
              x: (range.getClientRects()[0].x - box.x) / scale,
              gap: Number.parseFloat(getComputedStyle(list).rowGap),
              marker: getComputedStyle(list).listStyleType,
            };
            entry.startsWithItem = text.parentElement === item;
          }
          zones[id] = entry;
        }
        // The slide's ground: the engine paints the slide itself, the canvas its inner sheet
        // (DG-327: inside the clip that keeps the part handles' layer outside it), so the first
        // painted node down the first-child line.
        let ground;
        for (let node = slide; node && !ground; node = node.firstElementChild) {
          const colour = getComputedStyle(node).backgroundColor;
          if (colour !== "rgba(0, 0, 0, 0)") ground = colour;
        }
        return { images, zones, ground };
      };
      const near = (a, b, tolerance = 2) => Math.abs(a - b) <= tolerance;

      const mismatches = [];
      const compared = [];
      for (const [layoutId, layout] of Object.entries(manifest.layouts)) {
        const surface = layout.surface ?? manifest.defaultSurface;
        const slide =
          slides.find((s) => s.layout === layoutId && s.surface === surface) ??
          slides.find((s) => s.layout === layoutId);
        assert.ok(slide, `the engine has a preview of ${layoutId}`);
        const url = `${origin}/__real-slide/${layoutId}`;
        await real.route(url, (route) =>
          route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><html lang="en"><head><style>${stylesheet}</style></head><body>${slide.html}</body></html>`,
          }),
        );
        await real.goto(url);
        await real.evaluate(() => document.fonts.ready);
        await real.waitForFunction(() =>
          [...document.images].every((img) => img.complete),
        );
        const realLook = await real.locator(".pr-slide").evaluate(measure);

        await editor.locator(`[data-layout="${layoutId}"]`).first().click();
        // The rail's tiles draw canvases too: the open one is the largest.
        const canvases = editor.locator(`[data-canvas="${layoutId}"]`);
        let canvas = canvases.first();
        let widest = 0;
        for (const candidate of await canvases.all()) {
          const width = (await candidate.boundingBox())?.width ?? 0;
          if (width > widest) {
            widest = width;
            canvas = candidate;
          }
        }
        await page.waitForFunction(() =>
          [...document.images].every((img) => img.complete),
        );
        const canvasLook = await canvas.evaluate(measure);

        const fail = (what, wanted, got) =>
          mismatches.push(
            `${layoutId}: ${what}: engine ${JSON.stringify(wanted)}, canvas ${JSON.stringify(got)}`,
          );
        if (canvasLook.ground !== realLook.ground)
          fail("ground", realLook.ground, canvasLook.ground);
        for (const [slug, want] of Object.entries(realLook.images)) {
          const got = canvasLook.images[slug];
          if (!got) {
            fail(`picture ${slug}`, want, null);
            continue;
          }
          for (const edge of ["x", "y", "w", "h"])
            if (!near(want[edge], got[edge]))
              fail(`picture ${slug} ${edge}`, want[edge], got[edge]);
          if (want.transform !== got.transform)
            fail(`picture ${slug} transform`, want.transform, got.transform);
        }
        for (const [id, want] of Object.entries(realLook.zones)) {
          const got = canvasLook.zones[id];
          if (!got) {
            fail(`zone ${id}`, want.box, null);
            continue;
          }
          for (const edge of ["x", "y", "w", "h"])
            if (!near(want.box[edge], got.box[edge]))
              fail(`zone ${id} box ${edge}`, want.box[edge], got.box[edge]);
          if (!want.type) continue;
          if (!got.type) {
            fail(`zone ${id} text`, want.type, null);
            continue;
          }
          for (const key of Object.keys(want.type)) {
            const same =
              typeof want.type[key] === "number"
                ? near(want.type[key], got.type[key], 0.5)
                : want.type[key] === got.type[key];
            if (!same) fail(`zone ${id} ${key}`, want.type[key], got.type[key]);
          }
          if (!near(want.line.y, got.line.y))
            fail(`zone ${id} first line top`, want.line.y, got.line.y);
          // A text slot shows sample copy, never its own name; a quote wraps as a slide's does.
          if (got.words.trim().toLowerCase() === id.replaceAll("-", " "))
            fail(`zone ${id} sample copy`, "sample copy", got.words);
          if (id === "quote" && got.lines < 2)
            fail(`zone ${id} wraps`, "two lines or more", got.lines);
          // The sample words differ, so a line's start (or its end, right aligned) is compared.
          // A real block may open with a paragraph where the sample opens with its list: then the
          // list's items are what compares.
          const edge = want.type.align === "right" ? "right" : "x";
          if (
            !(want.list && !want.startsWithItem) &&
            !near(want.line[edge], got.line[edge])
          )
            fail(
              `zone ${id} first line ${edge}`,
              want.line[edge],
              got.line[edge],
            );
          if (want.list) {
            if (!got.list) fail(`zone ${id} list`, want.list, null);
            else {
              if (!near(want.list.x, got.list.x))
                fail(`zone ${id} list items x`, want.list.x, got.list.x);
              if (!near(want.list.gap, got.list.gap, 0.5))
                fail(`zone ${id} list gap`, want.list.gap, got.list.gap);
              if (want.list.marker !== got.list.marker)
                fail(
                  `zone ${id} list marker`,
                  want.list.marker,
                  got.list.marker,
                );
            }
          }
        }
        compared.push(
          `${layoutId}: ${Object.keys(realLook.images).join("+") || "no pictures"}; ${Object.keys(realLook.zones).length} zones`,
        );
        if (shots) {
          const left = (await canvas.screenshot()).toString("base64");
          const right = (await real.screenshot()).toString("base64");
          const sheet = await page.context().newPage();
          await sheet.setViewportSize({ width: 1624, height: 480 });
          await sheet.setContent(
            `<body style="margin:0;display:flex;align-items:flex-start;gap:24px;background:#888"><img style="width:800px" src="data:image/png;base64,${left}"><img style="width:800px" src="data:image/png;base64,${right}"></body>`,
          );
          await sheet.waitForFunction(() =>
            [...document.images].every((img) => img.complete),
          );
          await sheet.screenshot({ path: `${shots}/compare-${layoutId}.png` });
          await sheet.close();
        }
      }
      console.log(`  compared with the engine:\n  ${compared.join("\n  ")}`);
      for (const line of mismatches) console.log(`  differs: ${line}`);
      assert.equal(mismatches.length, 0, "the canvas differs from the engine");
      assert.deepEqual(errors, []);
      await real.close();
      await close();
    },
  );

  // POLISH 1: an empty media slot is a dashed outline on the canvas, and nothing on a card.
  await check(
    "an empty media slot: dashed on the canvas, absent from a card",
    async () => {
      const { page, errors, close } = await open();
      // DG-606: the Slides page's layout pictures replace the former list's cards.
      await go(page, listHash("stories"));
      await ready(page);
      await page
        .locator('[data-slot="system-slides"] [data-canvas=cover]')
        .first()
        .waitFor();
      assert.equal(
        await page
          .locator(
            '[data-slot="system-slides"] [data-canvas=cover] [data-zone-box=customer-logo]',
          )
          .count(),
        0,
        "the layout's picture has no empty logo slot",
      );
      await go(page, entryHash("stories", "corporate"));
      const slot = page
        .locator(
          "[data-canvas-pane] [data-canvas=cover] [data-zone-box=customer-logo] > *",
        )
        .first();
      await slot.waitFor();
      const look = await slot.evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          fill: style.backgroundColor,
          border: style.borderTopStyle,
        };
      });
      assert.deepEqual(look, { fill: "rgba(0, 0, 0, 0)", border: "dashed" });
      assert.deepEqual(errors, []);
      await close();
    },
  );

  // POLISH 8: a read screen's pages take the whole column, with no empty track beside them.
  // On a phone a page takes the whole column (300 px or more), so its sample copy can be read.
  for (const [where, viewport, floor] of [
    ["desktop", DESKTOP, 272],
    ["phone", PHONE, 300],
  ])
    await check(
      `a document design's pages fill their column (${where})`,
      async () => {
        const { page, errors, close } = await open({
          hash: entryHash("documents", "plain"),
          viewport,
        });
        const row = page.locator("[data-page-preview]").first();
        await row.waitFor();
        const { gap, narrowest } = await row.evaluate((node) => {
          const pages = [...node.children].map((item) =>
            item.getBoundingClientRect(),
          );
          return {
            gap:
              node.getBoundingClientRect().right -
              Math.max(...pages.map((page) => page.right)),
            narrowest: Math.min(...pages.map((page) => page.width)),
          };
        });
        assert.ok(gap <= 1, `the pages stop ${gap} px short of the column`);
        // Wide enough that the sample copy's type can be judged (272 px is the 17rem track).
        assert.ok(narrowest >= floor, `a page is only ${narrowest} px wide`);
        assert.deepEqual(errors, []);
        await close();
      },
    );

  // The read screen shows what the design prints: Plain's cover title follows its card.
  await check(
    "a document design's cover title follows its own card",
    async () => {
      const { page, errors, close } = await open({
        hash: entryHash("documents", "plain"),
      });
      const colours = async () =>
        page
          .locator("[data-page-preview]")
          .first()
          .evaluate((row) => {
            const title = [...row.querySelectorAll("span")].find(
              (span) => span.textContent === "The year on one platform",
            );
            const probe = (value) => {
              const element = document.createElement("span");
              element.style.color = value;
              row.append(element);
              const colour = getComputedStyle(element).color;
              element.remove();
              return colour;
            };
            return {
              title: getComputedStyle(title).color,
              ink: probe("var(--atlas-brand-ink)"),
              heading: probe("var(--atlas-brand-document-heading-1)"),
            };
          });
      const plain = await colours();
      assert.equal(plain.title, plain.ink);
      assert.notEqual(plain.ink, plain.heading);
      await go(page, entryHash("documents", "whitepaper"));
      await page.locator("[data-page-preview]").first().waitFor();
      const whitepaper = await colours();
      assert.equal(whitepaper.title, whitepaper.heading);
      assert.deepEqual(errors, []);
      await close();
    },
  );

  // The scroll ends on the screen's padding, never with the last caption on the window's edge.
  for (const theme of ["light", "dark"])
    for (const [label, viewport, floor] of [
      ["1280", DESKTOP, 24],
      ["390", PHONE, 16],
    ])
      await check(
        `a document design's scroll ends with padding under its last page (${theme}, ${label})`,
        async () => {
          const { page, errors, close } = await open({
            hash: entryHash("documents", "plain"),
            theme,
            viewport,
          });
          const row = page.locator("[data-page-preview]").first();
          await row.waitFor();
          const padding = await row.evaluate((node) => {
            let scroller = node.parentElement;
            while (scroller && getComputedStyle(scroller).overflowY !== "auto")
              scroller = scroller.parentElement;
            scroller.scrollTop = scroller.scrollHeight;
            return (
              scroller.getBoundingClientRect().bottom -
              node.lastElementChild.getBoundingClientRect().bottom
            );
          });
          // A half pixel for the whole-pixel scroll position under fractional page heights.
          assert.ok(
            padding >= floor - 0.5,
            `${padding} px under the last page, want ${floor}`,
          );
          await shot(page, `documents-plain-${theme}-${label}-filled-scrolled`);
          assert.deepEqual(errors, []);
          await close();
        },
      );

  // The wide windows the rest of the shots leave out.
  for (const [width, height] of [
    [1440, 900],
    [1680, 1050],
    [1920, 1080],
  ])
    await check(
      `document designs at ${width}: the pages fill their column, or leave one whole slot`,
      async () => {
        const { page, errors, close } = await open({
          viewport: { width, height },
        });
        for (const name of ["plain", "whitepaper"]) {
          await go(page, entryHash("documents", name));
          const row = page.locator("[data-page-preview]").first();
          await row.waitFor();
          const { gap, tracks, slot, pages } = await row.evaluate((node) => {
            const style = getComputedStyle(node);
            const widths = style.gridTemplateColumns.split(" ").map(parseFloat);
            return {
              gap:
                node.getBoundingClientRect().right -
                Math.max(
                  ...[...node.children].map(
                    (item) => item.getBoundingClientRect().right,
                  ),
                ),
              tracks: widths.length,
              slot: widths[0] + parseFloat(style.columnGap),
              pages: node.children.length,
            };
          });
          assert.ok(tracks <= 3, `${name}: ${tracks} tracks`);
          // A page keeps one size whatever the count (the deep-link check measures it), so a
          // design with fewer pages than tracks leaves exactly its empty slots, and nothing else.
          const empty = Math.max(0, tracks - pages) * slot;
          assert.ok(
            Math.abs(gap - empty) <= 1,
            `${name}: the pages stop ${gap} px short, ${empty} expected`,
          );
          await shot(page, `documents-${name}-light-${width}-filled`);
        }
        assert.deepEqual(errors, []);
        await close();
      },
    );

  // A design's long name stays inside its window, on every screen that names it.
  for (const [label, viewport] of [
    ["1280", DESKTOP],
    ["1024", { width: 1024, height: 820 }],
    ["390", PHONE],
  ])
    await check(
      `a long design name stays in the window at ${label}`,
      async () => {
        const { page, errors, close } = await open({
          scenario: "long-name",
          viewport,
        });
        // DG-604/606: the system's Colours and Slides pages name no design (one theme, one
        // story design), so the long name is checked where a page names one: the Documents
        // page's design heading, the unfiled list's card (Plain), and each editor.
        for (const [name, hash] of [
          ["documents-page", listHash("documents")],
          ["documents", unfiledHash("documents")],
          ["themes-corporate", entryHash("themes", "corporate")],
          ["stories-corporate", entryHash("stories", "corporate")],
          ["documents-plain", entryHash("documents", "plain")],
        ]) {
          await go(page, hash);
          // The bar first: the sheet below covers it.
          const bar = await page.evaluate(() => {
            const header = document.querySelector("[data-design-bar]");
            return {
              height: header.getBoundingClientRect().height,
              crumbs: [
                ...header.querySelectorAll("nav li:not([role=presentation])"),
              ].map((item) => item.getBoundingClientRect().height),
            };
          });
          // The overview's cards name no design: on a phone its long names are in the sections
          // sheet, so a shot of the page alone would prove nothing about them.
          const inSheet = name === "overview" && viewport === PHONE;
          if (inSheet) await page.locator("[data-sections-toggle]").click();
          // The long name itself, in the window: on the screen, not only in the rail beside it.
          const longName = (
            name === "overview"
              ? page
              : page.locator(
                  "[data-design-bar], [data-open], [data-document-design]",
                )
          )
            .getByText("for the northern region")
            .locator("visible=true")
            .first();
          await longName.waitFor({ timeout: 10_000 }).catch(() => {
            throw new Error(`${name}: no long name on the screen`);
          });
          await longName.scrollIntoViewIfNeeded();
          const named = await longName.boundingBox();
          assert.ok(
            named.y >= 0 && named.y + named.height <= viewport.height,
            `${name}: the long name is outside the window, at ${named.y}`,
          );
          await noSidewaysScroll(page, `long name on ${name}`);
          // The name truncates; it never breaks the bar or a crumb over more rows.
          assert.ok(
            bar.height <= 49,
            `${name}: the bar is ${bar.height} px tall`,
          );
          assert.ok(
            bar.crumbs.every((height) => height <= 24),
            `${name}: a crumb wraps (${bar.crumbs})`,
          );
          // A card's meta line stops at two lines, like the title beside it stops at one.
          if (name === "documents") {
            const metas = await page
              .locator(
                "button[data-open] > span:nth-child(3) > span:first-child",
              )
              .evaluateAll((nodes) =>
                nodes.map((node) => {
                  const style = getComputedStyle(node);
                  return (
                    node.getBoundingClientRect().height /
                    parseFloat(style.lineHeight)
                  );
                }),
              );
            assert.ok(metas.length > 0, `${name}: no card meta found`);
            assert.ok(
              metas.every((lines) => lines <= 2.05),
              `${name}: a card's meta runs to ${Math.max(...metas)} lines`,
            );
          }
          const beyond = await page.evaluate((width) => {
            const main = document.querySelector("[data-design-hosted]");
            return [...main.querySelectorAll("h1,h2,h3,[data-design-title]")]
              .filter((node) => node.getBoundingClientRect().right > width + 1)
              .map((node) => node.textContent.slice(0, 40));
          }, viewport.width);
          assert.deepEqual(beyond, [], name);
          await shot(page, `${name}-light-${label}-long-name`);
          if (inSheet) {
            await page.keyboard.press("Escape");
            await page.getByRole("dialog").waitFor({ state: "hidden" });
          }
        }
        assert.deepEqual(errors, []);
        await close();
      },
    );

  // Art made to bleed reaches its tile's edge, as it runs off a slide; a logo keeps clear space.
  await check(
    "artwork fills its tile, a logo keeps its clear space",
    async () => {
      const { page, errors, close } = await open({
        hash: sectionHash("artwork"),
      });
      // DG-606: the system's Artwork page draws each catalog piece as a card, `catalog:<slug>`;
      // a card names no kind, so a logo is a piece of the catalog's logo family.
      const families = parse(releaseDesignText());
      const CARDS = '[data-artwork-card^="catalog:"]';
      await page.locator(`${CARDS} img`).first().waitFor();
      await page.waitForFunction(
        (cards) =>
          [...document.querySelectorAll(`${cards} img`)].every(
            (image) => image.complete && image.naturalWidth > 0,
          ),
        CARDS,
      );
      const drawn = await page.locator(CARDS).evaluateAll((nodes) =>
        nodes.map((node) => {
          const image = node.querySelector("img");
          const tile = image.parentElement;
          const padding = parseFloat(getComputedStyle(image).paddingLeft);
          const scale = Math.min(
            (tile.clientWidth - 2 * padding) / image.naturalWidth,
            (tile.clientHeight - 2 * padding) / image.naturalHeight,
          );
          return {
            id: node.dataset.artworkCard.slice("catalog:".length),
            padding,
            // The band each side of the drawn piece, across and down the tile.
            bandX: (tile.clientWidth - image.naturalWidth * scale) / 2,
            bandY: (tile.clientHeight - image.naturalHeight * scale) / 2,
            shape: image.naturalWidth / image.naturalHeight,
          };
        }),
      );
      const pieces = drawn.map((piece) => ({
        ...piece,
        logo: families[piece.id]?.family === "logo",
      }));
      assert.ok(pieces.length > 0, "the Artwork page draws the catalog");
      // A logo must be drawn whenever the active pack's catalog has one; a pack without logos
      // (the neutral pack) has no clear space to measure, and says so.
      if (Object.values(families).some((piece) => piece?.family === "logo"))
        assert.ok(
          pieces.some((piece) => piece.logo),
          "the catalog's logos are drawn",
        );
      else
        console.log(
          "  # the active pack's catalog has no logo piece: clear space not measured",
        );
      for (const piece of pieces)
        assert.equal(piece.padding, piece.logo ? 12 : 0, piece.id);
      // A piece of the tile's own shape (16:9, as a slide) fills it, within the tile's border.
      // One of another shape shows whole, with bands; the full list is on one shot.
      assert.deepEqual(
        pieces
          .filter(
            (piece) =>
              !piece.logo &&
              Math.abs(piece.shape / (16 / 9) - 1) < 0.01 &&
              (piece.bandX > 2 || piece.bandY > 2),
          )
          .map((piece) => piece.id),
        [],
        "art that stops short of its tile",
      );
      await page.setViewportSize({ width: 1280, height: 2300 });
      await shot(page, "artwork-light-1280-every-piece");
      // DG-619: the overview's lead picture (its artwork mosaic) left with DG-603's home cards;
      // no screen draws a lead picture now, so the Artwork page's tiles above are the check.
      assert.deepEqual(errors, []);
      await close();
    },
  );

  // DG-325 (critic r6): a panel's picture has no shape of its own (`preserveAspectRatio="none"`), so
  // whatever box it gets is what is drawn. The box is its catalog share of the tile, a small slide,
  // flush to the side the catalog anchors it on.
  const catalog = parse(releaseDesignText());
  const viewBoxRatio = async (slug) => {
    const svg = await readFile(releaseDesignFile(`${slug}.svg`), "utf8");
    const tag = svg.match(/<svg[^>]*>/)[0];
    assert.match(tag, /preserveAspectRatio="none"/, slug);
    const [, , width, height] = tag
      .match(/viewBox="([^"]*)"/)[1]
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    return width / height;
  };
  const PANELS = [
    "slide-cover-c",
    "slide-cover-e",
    "slide-cover-f",
    "slide-divider-c",
    "slide-divider-e",
    "slide-divider-f",
  ];
  // Other background pieces under the whole width: on their anchor's side too. `slide-agenda-c` is
  // a solid band whose viewBox says nothing of its shape, so its width is what is asserted.
  const FLUSH = ["slide-agenda-c", "wash-corner", "slide-appendix"];
  // DG-606: the system's Artwork page draws each catalog piece as a card, `catalog:<slug>`, through
  // the same tile drawing (lead decision 2026-12-20); its picture's box is what is measured.
  const tilesOf = (page, slugs) =>
    page.evaluate((ids) => {
      const tiles = {};
      for (const id of ids) {
        const image = document.querySelector(
          `[data-artwork-card="catalog:${id}"] img`,
        );
        const tile = image.parentElement.getBoundingClientRect();
        const box = image.getBoundingClientRect();
        tiles[id] = {
          width: box.width,
          height: box.height,
          share: box.width / tile.width,
          left: box.left - tile.left,
          right: tile.right - box.right,
          top: box.top - tile.top,
          position: getComputedStyle(image).objectPosition,
        };
      }
      return tiles;
    }, slugs);
  // The pieces these checks measure ship with a pack (the base catalog has only `wash-corner`).
  // Each is measured whenever the active pack's catalog holds it; one it lacks is named, and the
  // check is a SKIP only when it holds none of them.
  const CONTRAIL = "slide-contrail-top";
  const inCatalog = (ids) => ids.filter((id) => catalog[id]);
  const absent = [...PANELS, ...FLUSH, CONTRAIL].filter((id) => !catalog[id]);
  for (const [label, viewport] of [
    ["1280", DESKTOP],
    ["390", PHONE],
  ])
    await check(
      `a panel is drawn at its own shape, on its anchor's side at ${label}`,
      async () => {
        const panels = inCatalog(PANELS);
        const measured = inCatalog([...PANELS, ...FLUSH]);
        if (measured.length === 0 && !catalog[CONTRAIL])
          throw new Skip(
            `the active pack's catalog has none of ${absent.join(", ")}`,
          );
        if (absent.length > 0)
          console.log(
            `  # not in the active pack's catalog, not measured: ${absent.join(", ")}`,
          );
        const { page, errors, close } = await open({
          hash: sectionHash("artwork"),
          viewport,
        });
        await page.locator("[data-artwork-card] img").first().waitFor();
        const tiles = await tilesOf(page, measured);
        for (const id of panels) {
          const drawn = tiles[id].width / tiles[id].height;
          // `slide-divider-e` is held to the catalog's .5, not its picture's true .546: documents
          // read `size` as a decoration's default width (`decorationMarker` in
          // server/managed/design-catalog.mjs), so correcting it would move their art. It is the
          // one piece of the six under this exception; the other five keep the 3% to their shape.
          const expected =
            id === "slide-divider-e"
              ? (catalog[id].size * 16) / 9
              : await viewBoxRatio(id);
          assert.ok(
            Math.abs(drawn / expected - 1) <= 0.03,
            `${id} is drawn ${drawn.toFixed(3)}, its shape is ${expected.toFixed(3)}`,
          );
        }
        for (const id of measured) {
          const gap = catalog[id].anchor.includes("left")
            ? tiles[id].left
            : tiles[id].right;
          assert.ok(
            Math.abs(gap) <= 1,
            `${id} stops ${gap} px short of its ${catalog[id].anchor} side`,
          );
          assert.ok(
            Math.abs(tiles[id].top) <= 1,
            `${id}, top ${tiles[id].top}`,
          );
        }
        // The agenda band is a band on a light tile, not a tile of navy.
        if (catalog["slide-agenda-c"])
          assert.ok(
            Math.abs(
              tiles["slide-agenda-c"].share - catalog["slide-agenda-c"].size,
            ) <= 0.01,
            `the agenda band takes ${tiles["slide-agenda-c"].share} of its tile`,
          );
        // A wash meant for the corner starts there, so its own square ends on the tile's side.
        if (catalog["wash-corner"])
          assert.equal(tiles["wash-corner"].position, "100% 0%");
        if (catalog["slide-appendix"])
          assert.equal(tiles["slide-appendix"].position, "0% 50%");
        // A contrail lands as every slide draws it: .82 of the width on the light ground, along
        // the top, flush right, mirrored so its dense end is at that side.
        if (catalog[CONTRAIL]) {
          const contrail = await page
            .locator(`[data-artwork-card="catalog:${CONTRAIL}"]`)
            .evaluate((node) => {
              const image = node.querySelector("img");
              const tile = image.parentElement.getBoundingClientRect();
              const box = image.getBoundingClientRect();
              const style = getComputedStyle(image);
              return {
                over: Math.abs(box.width - 0.82 * tile.width),
                top: box.top - tile.top,
                right: tile.right - box.right,
                ground: image.parentElement.dataset.artworkGround,
                position: style.objectPosition,
                // Tailwind's `-scale-x-100` is the `scale` property, not `transform`.
                scaleX: Number(style.scale.split(" ")[0]),
              };
            });
          assert.ok(
            contrail.over <= 1,
            `the contrail is ${contrail.over} px off`,
          );
          assert.ok(
            Math.abs(contrail.top) <= 1,
            `contrail top ${contrail.top}`,
          );
          assert.ok(
            Math.abs(contrail.right) <= 1,
            `contrail right ${contrail.right}`,
          );
          assert.equal(contrail.scaleX, -1, "the contrail is mirrored");
          assert.equal(contrail.ground, "light");
          assert.equal(contrail.position, "100% 0%");
        }
        assert.deepEqual(errors, []);
        await close();
      },
    );

  // DG-325 (critic r7), DG-603: Design home's system cards settle in one column, or two where two
  // fit beside the review panels (`xl`), never one card alone on a row. While the read runs the
  // home shows the library's loading state in the same place; the grid replaces it.
  await check(
    "Design home's cards keep a settled grid, and its loading state gives way to it",
    async () => {
      const columnsOf = (page, grid) =>
        grid.evaluate((node) => {
          const cards = [...node.children].map((card) =>
            card.getBoundingClientRect(),
          );
          // DG-619: the card each item draws, so a short card beside a tall one shows.
          const drawn = [...node.children].map((item) =>
            (item.firstElementChild ?? item).getBoundingClientRect(),
          );
          return {
            columns:
              getComputedStyle(node).gridTemplateColumns.split(" ").length,
            cards: cards.length,
            tops: cards.map((card) => Math.round(card.top)),
            heights: drawn.map((card) => Math.round(card.height)),
            narrowest: Math.min(...cards.map((card) => card.width)),
            overflow: node.scrollWidth - node.clientWidth,
          };
        });
      for (const [width, columns] of [
        [390, 1],
        [640, 1],
        [1024, 1],
        [1100, 1],
        [1279, 1],
        [1280, 2],
        [1281, 2],
        [1920, 2],
      ]) {
        const { page, errors, close } = await open({
          viewport: { width, height: 820 },
        });
        const grid = page.locator("[data-section-cards]");
        const loaded = await columnsOf(page, grid);
        assert.equal(loaded.columns, columns, `${width}: cards across`);
        assert.equal(loaded.cards, 2, `${width}: a card for each system`);
        assert.equal(loaded.overflow, 0, `${width}: the grid overflows`);
        if (columns === 2) {
          // DG-619: at desktop width the two systems stand in one row, top and bottom edges level.
          const [top, ...tops] = loaded.tops;
          for (const other of tops)
            assert.ok(
              Math.abs(other - top) <= 1,
              `${width}: the cards share a row (tops ${loaded.tops.join(", ")})`,
            );
          const [height, ...heights] = loaded.heights;
          for (const other of heights)
            assert.ok(
              Math.abs(other - height) <= 1,
              `${width}: the cards are one height (${loaded.heights.join(", ")})`,
            );
        }
        await noSidewaysScroll(page, `Design home at ${width}`);
        assert.deepEqual(errors, []);
        await close();
      }
      // 1280 is held in "loading, error with Retry, and the area not opened yet".
      for (const width of [1024]) {
        const held = await open({
          scenario: "hold",
          wait: false,
          viewport: { width, height: 820 },
        });
        await held.page
          .locator("[data-home-loading]")
          .waitFor({ timeout: 15_000 });
        held.api.state.release();
        await ready(held.page);
        await held.page.locator("[data-section-cards]").waitFor();
        assert.equal(
          await held.page.locator("[data-home-loading]").count(),
          0,
          `${width}: the loading state gives way to the cards`,
        );
        assert.deepEqual(held.errors, []);
        await held.close();
      }
    },
  );

  // DG-325 (critic r7): the inspector draws its own line (`InspectorPanel`); nothing doubles it.
  await check(
    "the story design's inspector has one divider, in both schemes",
    async () => {
      for (const theme of ["light", "dark"])
        for (const width of [1280, 1024]) {
          const { page, errors, close } = await open({
            hash: entryHash("stories", "corporate"),
            theme,
            viewport: { width, height: 820 },
          });
          const slot = page.locator("[data-inspector-slot]");
          await slot.waitFor();
          // Every line at the inspector's edge counts: the slot, whatever the
          // panel nests inside it, and the far side of the canvas beside it.
          const lines = await slot.evaluate((node) => {
            const box = node.getBoundingClientRect();
            const atEdge = [node, ...node.querySelectorAll("*")].filter(
              (element) => {
                const own = element.getBoundingClientRect();
                return (
                  // A line on the slot pushes the panel's own line 1 px in.
                  Math.abs(own.left - box.left) <= 2 &&
                  own.height >= box.height * 0.9
                );
              },
            );
            const canvas = node.previousElementSibling;
            return [
              ...atEdge.map((element) => ({
                at: element.dataset.slot ?? element.tagName,
                width: parseFloat(getComputedStyle(element).borderLeftWidth),
              })),
              ...(canvas
                ? [
                    {
                      at: "canvas",
                      width: parseFloat(
                        getComputedStyle(canvas).borderRightWidth,
                      ),
                    },
                  ]
                : []),
            ].filter((line) => line.width > 0);
          });
          assert.equal(lines.length, 1, JSON.stringify(lines));
          assert.equal(lines[0].width, 1, JSON.stringify(lines));
          await shot(page, `stories-corporate-${theme}-${width}-inspector`);
          assert.deepEqual(errors, []);
          await close();
        }
    },
  );

  // Evidence the critic asked for: the middle width, and a tile below the phone's fold.
  await check("artwork at 1024, and the agenda tile on a phone", async () => {
    for (const theme of ["light", "dark"]) {
      const wide = await open({
        hash: sectionHash("artwork"),
        theme,
        viewport: { width: 1024, height: 820 },
      });
      // DG-606: the system's Artwork page draws a card per piece (`data-artwork-card`); a
      // catalog piece's id carries the `catalog:` prefix, so the agenda tile matches by its end.
      await wide.page.locator("[data-artwork-card] img").first().waitFor();
      await noSidewaysScroll(wide.page, "artwork at 1024");
      await shot(wide.page, `artwork-${theme}-1024`);
      assert.deepEqual(wide.errors, []);
      await wide.close();
      const phone = await open({
        hash: sectionHash("artwork"),
        theme,
        viewport: PHONE,
      });
      // The agenda tile ships with a pack; without it the phone shot is the page's top.
      if (catalog["slide-agenda-c"])
        await phone.page
          .locator('[data-artwork-card$="slide-agenda-c"]')
          .scrollIntoViewIfNeeded();
      else
        console.log(
          "  # slide-agenda-c is not in the active pack's catalog: no agenda tile to scroll to",
        );
      await phone.page.locator("[data-artwork-card] img").first().waitFor();
      await noSidewaysScroll(phone.page, "artwork on a phone");
      await shot(phone.page, `artwork-${theme}-390-agenda`);
      assert.deepEqual(phone.errors, []);
      await phone.close();
    }
  });

  await check("reduced motion: the cards do not move", async () => {
    const { page, errors, close } = await open({ reducedMotion: "reduce" });
    const motion = await page
      .locator("[data-open^=system-]")
      .first()
      .evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          property: style.transitionProperty,
          duration: style.transitionDuration,
        };
      });
    assert.ok(
      motion.property === "none" ||
        motion.duration.split(",").every((d) => parseFloat(d) <= 0.01),
      `card still moves: ${JSON.stringify(motion)}`,
    );
    assert.deepEqual(errors, []);
    await close();
  });

  // Every screen, light and dark, 1280 and 390, filled and empty: contrast, no sideways
  // scroll on a phone, and the screenshot set.
  const SCREENS = [
    ["overview", "#m/design", true],
    // DG-604/606: a system's pages draw the design-systems read, which the empty scenario keeps,
    // so their empty state is the unfiled lists' (the former list screen).
    ...SECTIONS.map((s) => [s, sectionHash(s), false]),
    ...["themes", "stories", "documents"].map((s) => [
      `unfiled-${s}`,
      unfiledHash(s),
      true,
    ]),
    ...ENTRIES.map(([section, name]) => [
      `${section}-${name}`,
      entryHash(section, name),
      false,
    ]),
  ];
  for (const scenario of ["filled", "empty"])
    for (const theme of ["light", "dark"])
      for (const [label, viewport] of [
        ["1280", DESKTOP],
        ["390", PHONE],
      ])
        await check(
          `${scenario} screens in ${theme} at ${label}: contrast AA${label === "390" ? ", no sideways scroll" : ""}`,
          async () => {
            const { page, errors, api, close } = await open({
              role: "reader",
              scenario,
              theme,
              viewport,
            });
            const problems = [];
            for (const [name, hash, hasEmpty] of SCREENS) {
              if (scenario === "empty" && !hasEmpty) continue;
              await go(page, hash);
              await page.waitForTimeout(100);
              if (scenario === "empty" && name !== "overview")
                await page
                  .getByText(/^No .* yet$/)
                  .first()
                  .waitFor({ timeout: 5_000 });
              if (viewport === PHONE)
                await noSidewaysScroll(page, `${name} (${theme})`);
              for (const problem of await contrastProblems(page))
                problems.push(`${name}: ${problem}`);
              await shot(page, `${name}-${theme}-${label}-${scenario}`);
            }
            assert.deepEqual(problems, []);
            assert.deepEqual(api.state.unexpected, []);
            assert.deepEqual(errors, []);
            await close();
          },
        );
  // DG-603 slice b: Design home (`#m/design`) and a system's overview (`#m/design/<system>`), and the
  // former addresses that now redirect.
  await check(
    "design systems: home, overview, pages and redirects",
    async () => {
      const { page, errors, api, close } = await open({ role: "admin" });
      const fixtures = await server.ssrLoadModule(
        "/src/design/design-system-fixtures.ts",
      );
      const id = fixtures.FIXTURE_CORPORATE_ID;
      // Home: one lime primary, a download icon button, a card per system with its chips.
      await page.locator("[data-design-system]").first().waitFor();
      assert.equal(await page.locator("[data-create-theme]").count(), 1);
      assert.equal(
        await page.getByRole("button", { name: "New design system" }).count(),
        1,
      );
      const cards = (await page.locator("[data-design-system]").allInnerTexts())
        .join(" ")
        .replace(/\s+/g, " ");
      assert.match(cards, /Corporate/);
      assert.match(cards, /Published 1\.4\.0/);
      assert.match(cards, /Default for new work/);
      assert.match(cards, /Used by 142 assets/);
      assert.match(
        await page.locator("body").innerText(),
        /Waiting for review[\s\S]*Design owners/,
      );
      // The designs in no package (Plain at least) are one quiet line, and `unfiled` lists them.
      const quiet = page.locator("[data-unfiled] a");
      assert.match(
        await quiet.innerText(),
        /^\d+ designs? not in a design system$/,
      );
      await quiet.click();
      await page.waitForFunction(() =>
        location.hash.startsWith("#m/design/unfiled/"),
      );
      await page.locator("[aria-label='Design system']").first().waitFor();
      await go(page, unfiledHash("documents"));
      await page.locator('[data-open="document-plain"]').waitFor();
      assert.equal(
        await page.locator('[data-open="document-whitepaper"]').count(),
        0,
      );
      // A system's Colours page (DG-604) draws its colour families: no package group, and no
      // story or document card of the same package; the trail names the system.
      await go(page, listHash("themes"));
      await page.locator('[data-surface="system-colours"]').waitFor();
      await page.locator("[data-colour-family]").first().waitFor();
      assert.equal(await page.locator("[data-design-package]").count(), 0);
      assert.equal(
        await page
          .locator('[data-open^="story-"], [data-open^="document-"]')
          .count(),
        0,
      );
      assert.match(
        await page.locator("[data-design-bar]").innerText(),
        /Design[\s\S]*Corporate[\s\S]*Colours/,
      );
      await go(page, "#m/design");

      await shot(page, "design-systems-home");
      // Overview: one Edit primary, header actions named by tooltip, the blocks of the page.
      await page
        .locator(`[data-design-system] a[href="#m/design/${id}"]`)
        .first()
        .click();
      await page.waitForFunction(
        (hash) => location.hash === hash,
        `#m/design/${id}`,
      );
      await page.locator("[data-system-edit]").waitFor();
      assert.equal(await page.locator("[data-system-edit]").count(), 1);
      const text = (await page.locator("body").innerText()).replace(
        /\s+/g,
        " ",
      );
      for (const word of [
        "Published 1.4.0",
        "All 16 colours",
        "Health",
        "Type",
        "Logos",
      ])
        assert.ok(text.includes(word), `overview shows ${word}`);
      assert.equal(
        (await page.locator("[data-health-item]").count()) > 0,
        true,
      );
      await shot(page, "design-systems-overview");
      // A page draws the existing screen; there is no "coming soon".
      await go(page, `#m/design/${id}/artwork`);
      await page
        .locator(
          '[data-system-page="artwork"], [data-surface="artwork"], [data-design-ready]',
        )
        .first()
        .waitFor();
      assert.doesNotMatch(
        await page.locator("body").innerText(),
        /coming soon/i,
      );
      // Former addresses redirect and replace history (`go` waits for its own hash, so these
      // set the address and wait for where it lands).
      const theme = byName("themes", "corporate").id;
      const plain = byName("documents", "plain").id;
      const stranger = "11111111-2222-4333-8444-555555555555";
      for (const [from, to] of [
        ["#m/design/themes", "#m/design"],
        // DG-606: the Slides and Documents pages replace the former lists.
        ["#m/design/stories", `#m/design/${id}/slides`],
        ["#m/design/documents", `#m/design/${id}/documents`],
        ["#m/design/artwork", `#m/design/${id}/artwork`],
        [`#m/design/themes/${theme}`, `#m/design/${id}/colours/${theme}`],
        [
          `#m/design/documents/${plain}`,
          `#m/design/unfiled/documents/${plain}`,
        ],
        [`#m/design/documents/${stranger}`, "#m/design"],
        ["#m/design/unfiled", "#m/design"],
      ]) {
        await page.evaluate(() => (location.hash = "#m/design"));
        await page.evaluate((next) => (location.hash = next), from);
        await page.waitForFunction((hash) => location.hash === hash, to);
      }
      assert.deepEqual(api.state.unexpected, []);
      assert.deepEqual(errors, []);
      await close();
    },
  );
} finally {
  await browser.close();
  await server.close();
}

if (failed) process.exitCode = 1;
