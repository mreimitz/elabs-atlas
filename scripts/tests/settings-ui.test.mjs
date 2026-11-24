/**
 * The reworked Settings dialog and the managed entries around it (owner requirements of
 * 2026-10-04; DG-56, DG-82, DG-88):
 *
 * - one fixed dialog size on every section; the navigation outside the only scroll container
 *   (the content pane); a horizontal bar on phones;
 * - Personal, Activity, MCP connection, Access, Shortcuts and About Atlas for everyone,
 *   Administration (Users, with roles and folder handover inside it, and Statistics, DG-217)
 *   only for a managed administrator session;
 * - the hosted MCP snippets, the "Access…" explanation, the managed Home and its
 *   "Recently opened" list.
 *
 * Static markup only; stores are prepared directly and no request is made.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  OTHER,
  SUBJECT,
  TENANT,
  documentBody,
  folder,
  managedSession,
  managedValidator,
} from "./helpers/managed-ui-fixtures.mjs";
import { grant, personalArea } from "./helpers/managed-ui-collab-fixtures.mjs";
import { baseSchemes } from "../../src/themes/base-theme-data.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ORIGIN = "https://atlas.example.test";
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: ORIGIN },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/settings-ui-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
// The active pack's theme family, as the application registers it.
const { appThemes } = (
  await runnerImport(`${root}/src/themes/app-theme.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const local = {
  version: 1,
  mode: "local",
  subject: null,
  deploymentRole: null,
  userAuthorizationEnforced: false,
  capabilities: Object.fromEntries(
    [
      "workspace.read",
      "workspace.write",
      "catalog.read",
      "catalog.documentation.write",
      "mcp.connect",
      "role.manage",
    ].map((name) => [name, { allowed: name !== "role.manage", reason: "x" }]),
  ),
};
const employee = managedSession();
const administrator = {
  ...managedSession(),
  deploymentRole: "platform-administrator",
};

function sheet(session, props = {}) {
  ui.apiKeysActions.reset();
  return renderToStaticMarkup(
    h(
      ui.ThemeProvider,
      {
        themes: appThemes,
        defaultTheme: baseSchemes.light,
        storageKey: "settings-ui-test-theme",
      },
      h(
        ui.GateSessionProvider,
        { value: session },
        h(ui.SettingsSheet, {
          tab: "personal",
          onTabChange: () => {},
          sessionState: session
            ? { status: "ready", session }
            : { status: "error" },
          gateSession: session,
          onRetrySession: () => {},
          ...props,
        }),
      ),
    ),
  );
}

/** The opening tag of the first element carrying `attribute`. */
function tagWith(html, attribute) {
  const at = html.indexOf(attribute);
  assert.notEqual(at, -1, `${attribute} not found`);
  return html.slice(html.lastIndexOf("<", at), html.indexOf(">", at) + 1);
}

test("the dialog has one fixed size on every section, wider than before", () => {
  const classes = ui.SETTINGS_DIALOG_CLASS.split(" ");
  // As tall as the Access section (56rem), or the viewport less the dialog margins.
  assert.ok(classes.includes("h-[min(56rem,calc(100dvh-2rem))]"));
  assert.ok(classes.includes("max-w-[60rem]"));
  assert.ok(classes.includes("flex-col"));
  // The dialog itself never scrolls: only the content pane does.
  assert.ok(classes.includes("overflow-hidden"));
  assert.ok(!classes.some((c) => c.startsWith("min-h-") || c === "h-auto"));
});

test("sections: six for everyone, Administration only for a managed administrator", () => {
  const general = [
    "personal",
    "activity",
    "mcp",
    "access",
    "shortcuts",
    "about",
  ];
  assert.deepEqual(ui.visibleTabs(null), general);
  assert.deepEqual(ui.visibleTabs(local), general);
  assert.deepEqual(ui.visibleTabs(employee), general);
  assert.deepEqual(ui.visibleTabs(administrator), [
    ...general,
    "users",
    "statistics",
    "feedback",
    "announcements",
    "updates",
    "backup",
  ]);
  // A v1 "admin" role is not the managed administrator.
  assert.equal(
    ui.isAdministratorSession({ ...local, deploymentRole: "admin" }),
    false,
  );
  assert.equal(ui.resolveTab("users", employee), "personal");
  assert.equal(ui.resolveTab("users", administrator), "users");
  // DG-217: Statistics is an Administration tab; Activity is everyone's.
  assert.equal(ui.resolveTab("statistics", employee), "personal");
  assert.equal(ui.resolveTab("statistics", local), "personal");
  assert.equal(ui.resolveTab("statistics", administrator), "statistics");
  assert.equal(ui.resolveTab("activity", employee), "activity");
  assert.equal(ui.resolveTab("activity", local), "activity");
  assert.equal(ui.resolveTab("access", null), "access");
  assert.deepEqual(
    [...ui.GENERAL_TABS, ...ui.ADMIN_TABS].map(
      (id) => ui.SETTINGS_TAB_LABELS[id],
    ),
    [
      "Personal",
      "Activity",
      "MCP connection",
      "Access",
      "Shortcuts",
      "About Atlas",
      "Users",
      "Statistics",
      "Feedback",
      "Announcements",
      "Updates",
      "GitHub backup",
    ],
  );
});

test("wide layout: a vertical tab list beside the one scrolling content pane", () => {
  const html = sheet(local);
  assert.match(html, /data-layout="wide"/);
  const list = tagWith(html, 'role="tablist"');
  assert.match(list, /aria-orientation="vertical"/);
  assert.match(list, /aria-label="Settings sections"/);
  const tabs = [
    ...html.matchAll(/role="tab"[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]+)</g),
  ].map((m) => m[1]);
  assert.deepEqual(tabs, [
    "Personal",
    "Activity",
    "MCP connection",
    "Access",
    "Shortcuts",
    "About Atlas",
  ]);
  // No Administration group or section (the development build's preview link may name it).
  assert.doesNotMatch(
    html,
    /settings-admin-label|data-settings-tab="(?:users|statistics|roles|handover)"|>Users<|>Statistics<|Folder handover/,
  );
  // The navigation comes first and is not inside the scroll container.
  const nav = html.indexOf('data-slot="settings-nav"');
  const pane = html.indexOf("data-settings-pane");
  assert.ok(nav !== -1 && pane !== -1 && nav < pane);
  assert.ok(html.indexOf('role="tablist"') < pane);
  const navTag = tagWith(html, 'data-slot="settings-nav"');
  assert.match(navTag, /shrink-0/);
  assert.match(navTag, /overflow-y-auto/);
  const paneTag = tagWith(html, "data-settings-pane");
  assert.match(paneTag, /data-slot="dialog-body"/);
  for (const c of [
    "overflow-y-auto",
    "overscroll-contain",
    "min-h-0",
    "flex-1",
    // Room for the scrollbar (owner report of 2026-10-04): a stable gutter for a classic
    // scrollbar, and a 1rem strip taken from the dialog's padding for an overlay one, so it
    // never covers the content's right edge (the browser test measures it).
    "[scrollbar-gutter:stable]",
    "-me-4",
    "pe-4",
  ])
    assert.match(
      paneTag,
      new RegExp(`(?:^|[" ])${c.replace(/[[\]:-]/g, "\\$&")}(?:[" ]|$)`),
    );
  // The pane takes no tab stop of its own; its panel is the keyboard's scroll handle.
  assert.match(paneTag, /tabindex="-1"/i);
  assert.match(html, /role="tabpanel"[^>]*tabindex="0"/i);
});

test("phone layout: a horizontal tab bar above the scrolling content pane", () => {
  const html = sheet(administrator, { compact: true });
  assert.match(html, /data-layout="compact"/);
  const list = tagWith(html, 'role="tablist"');
  assert.match(list, /aria-orientation="horizontal"/);
  assert.match(list, /data-variant="underline"/);
  const navTag = tagWith(html, 'data-slot="settings-nav"');
  assert.match(navTag, /border-b/);
  assert.ok(
    html.indexOf('data-slot="settings-nav"') <
      html.indexOf("data-settings-pane"),
  );
});

test("Administration joins the tab list for administrators only, under its label", () => {
  const html = sheet(administrator);
  assert.match(
    html,
    /id="settings-admin-label" aria-hidden="true"[^>]*>Administration</,
  );
  for (const [id, name] of [
    ["users", "Users"],
    ["statistics", "Statistics"],
    ["feedback", "Feedback"],
    ["announcements", "Announcements"],
  ]) {
    const tab = tagWith(html, `data-settings-tab="${id}"`);
    assert.match(tab, /role="tab"/);
    assert.match(tab, /aria-describedby="settings-admin-label"/);
    assert.match(html, new RegExp(`>${name}<`));
  }
  // Roles and Folder handover are the Users table's Role column, filter and row actions now
  // (DG-198): no tab of their own, and a request for one lands on Personal.
  assert.doesNotMatch(
    html,
    /data-settings-tab="(?:roles|handover)"|>Roles<|>Folder handover</,
  );
  assert.equal(ui.resolveTab("roles", administrator), "personal");
  assert.equal(ui.resolveTab("handover", administrator), "personal");
  // One tab list: the Administration tabs share the general tabs' keyboard group.
  assert.equal(html.match(/role="tablist"/g).length, 1);
  for (const session of [employee, local, null])
    assert.doesNotMatch(
      sheet(session),
      /settings-admin-label|data-settings-tab="(?:users|statistics|feedback|announcements)"/,
    );
});

test("an administrator section opens only for an administrator", () => {
  assert.match(
    sheet(administrator, { tab: "users" }),
    /data-settings-section="admin-users"/,
  );
  assert.doesNotMatch(
    sheet(administrator, { tab: "roles" }),
    /Company roles|admin-roles/,
  );
  assert.doesNotMatch(
    sheet(administrator, { tab: "handover" }),
    /data-settings-section="admin-handover"/,
  );
  // DG-308: the feedback repository and every submission, for administrators only.
  assert.match(
    sheet(administrator, { tab: "feedback" }),
    /data-settings-section="admin-feedback"/,
  );
  assert.equal(ui.resolveTab("feedback", employee), "personal");
  assert.doesNotMatch(
    sheet(employee, { tab: "feedback" }),
    /data-settings-section="(?:admin-feedback|feedback-settings|feedback-submissions)"/,
  );
  // DG-312: the announcement composer and the sent announcements, for administrators only.
  assert.match(
    sheet(administrator, { tab: "announcements" }),
    /data-settings-section="admin-announcements"/,
  );
  assert.equal(ui.resolveTab("announcements", employee), "personal");
  assert.equal(ui.resolveTab("announcements", local), "personal");
  assert.doesNotMatch(
    sheet(employee, { tab: "announcements" }),
    /data-settings-section="(?:admin-announcements|announcement-[a-z]+)"/,
  );
  // An employee asking for Users lands on Personal.
  const html = sheet(employee, { tab: "users" });
  assert.doesNotMatch(html, /admin-users/);
  assert.match(html, /data-settings-section="appearance"/);
});

test("Personal: the theme for everyone, the API keys for a managed session", () => {
  const localHtml = sheet(local);
  assert.match(localHtml, /data-settings-section="appearance"/);
  assert.match(localHtml, /role="radiogroup" aria-label="Theme"/);
  assert.match(localHtml, /data-settings-section="api-keys-local"/);
  assert.match(localHtml, /needs no key/);
  assert.doesNotMatch(localHtml, /Create key/);
  const managedHtml = sheet(employee);
  assert.match(managedHtml, /id="settings-api-keys"/);
  assert.match(managedHtml, /data-settings-section="api-keys"/);
  assert.doesNotMatch(managedHtml, /api-keys-local/);
  // DG-308: the person's own feedback, on the hosted server only.
  assert.match(managedHtml, /data-settings-section="my-feedback"/);
  assert.match(managedHtml, />My feedback</);
  assert.doesNotMatch(localHtml, /my-feedback/);
});

test("DG-194: Personal offers the editor toolbar, Top bar + bubble by default or Top bar only", () => {
  for (const session of [local, employee]) {
    const html = sheet(session);
    assert.match(html, /data-settings-section="editor-toolbar"/);
    assert.match(html, />Document editor</);
    assert.match(html, /Top bar \+ bubble/);
    assert.match(html, /Top bar only/);
    const both = html.match(
      /<button[^>]*data-toolbar-presentation="both"[^>]*>/,
    )?.[0];
    const fixed = html.match(
      /<button[^>]*data-toolbar-presentation="fixed"[^>]*>/,
    )?.[0];
    assert.match(both ?? "", /aria-checked="true"/);
    assert.match(fixed ?? "", /aria-checked="false"/);
  }
});

test("MCP connection: local mode says it has no endpoint, the hosted endpoint with a key otherwise", () => {
  // DG-113: the local MCP endpoint is gone, so local mode offers no endpoint to copy.
  const localHtml = sheet(local, { tab: "mcp" });
  assert.match(localHtml, /data-slot="local-mcp-unavailable"/);
  assert.match(localHtml, /Local mode has no MCP endpoint/);
  assert.doesNotMatch(localHtml, new RegExp(`${ORIGIN}/mcp`));
  assert.doesNotMatch(localHtml, /Copy server URL/);
  assert.doesNotMatch(localHtml, /Bearer/);
  const managedHtml = sheet(employee, { tab: "mcp" });
  assert.match(managedHtml, /data-slot="hosted-mcp"/);
  assert.match(managedHtml, new RegExp(`${ORIGIN}/mcp`));
  assert.match(managedHtml, /Authorization: Bearer &lt;your-api-key&gt;/);
  assert.match(managedHtml, /Manage API keys/);
  assert.doesNotMatch(managedHtml, /pnpm dev/);
  // docs/managed-mcp.md "Client setup": Claude Code, Claude Desktop (the `mcp-remote` bridge,
  // because its own file refuses a remote server; owner report of 2026-10-07) and a JSON
  // configuration, each with its own copy button.
  for (const name of [
    "Copy server URL",
    "Copy Claude Code command",
    "Copy Claude Desktop config",
    "Copy JSON configuration",
    "Copy authorization header",
  ])
    assert.match(managedHtml, new RegExp(`aria-label="${name}"`), name);
  assert.match(managedHtml, /data-slot="hosted-mcp-claude-code"/);
  assert.match(managedHtml, /data-slot="hosted-mcp-claude-desktop"/);
  assert.match(managedHtml, /data-slot="hosted-mcp-json"/);
  assert.match(managedHtml, /Add this to claude_desktop_config\.json/);
  assert.match(
    managedHtml,
    /Claude Desktop does not; use its configuration above/,
  );
  // The document's wording: at most five keys, a key acts as you until expiry or revocation,
  // OAuth-only clients cannot connect, and where to create a key.
  assert.match(managedHtml, /at most 5 active keys/);
  assert.match(
    managedHtml,
    /anyone holding it acts as you until it expires or you revoke it in Settings/,
  );
  assert.match(managedHtml, /can only sign in with OAuth cannot connect/);
  assert.match(managedHtml, /Personal → API keys/);
});

test("DG-333 Served skill: the MCP tab shows the skills' version and build and one download for all of them", () => {
  // The sheet opens with the listing still loading.
  assert.match(
    sheet(employee, { tab: "mcp" }),
    /data-slot="hosted-mcp-skills"[\s\S]*Loading the skills…/,
  );
  const listing = ui.parseMcpSkills({
    version: "4.9.0",
    build: "2026.11.24",
    skills: [
      {
        name: "atlas",
        description: "Start here for any Atlas work.",
        fileName: "atlas-4.9.0.zip",
        bytes: 1200,
      },
      {
        name: "atlas-diagrams",
        description: "Diagrams in Atlas.",
        fileName: "atlas-diagrams-4.9.0.zip",
        bytes: 3400,
      },
    ],
    bundle: { fileName: "atlas-skills-4.9.0.zip", bytes: 4800 },
  });
  const html = renderToStaticMarkup(
    h(ui.McpSkillsList, { state: { status: "ready", listing } }),
  );
  assert.match(html, /Version 4\.9\.0, build 2026\.11\.24/);
  for (const name of ["atlas", "atlas-diagrams"])
    assert.match(html, new RegExp(`data-mcp-skill="${name}"`));
  // Owner decision 2026-11-24 ("One button for all"): one download, every skill at once,
  // a gray plate (no outline or accent control in the section), no download per skill.
  assert.equal(html.match(/<button/g)?.length, 1);
  assert.equal(
    html.match(/data-slot="hosted-mcp-skills-download"/g)?.length,
    1,
  );
  assert.match(
    html,
    /<button class="[^"]*\bbg-secondary\b[^"]*"[^>]*data-slot="hosted-mcp-skills-download"/,
  );
  assert.match(html, />Download all</);
  assert.doesNotMatch(html, /hosted-mcp-skill-download"|Download the atlas/);
  assert.doesNotMatch(html, /data-variant="(?:outline|default)"/);
  assert.equal(ui.mcpSkillBundleUrl, "/api/v1/mcp-skills-bundle");
  assert.match(
    renderToStaticMarkup(h(ui.McpSkillsList, { state: { status: "failed" } })),
    /The skills could not be loaded/,
  );
  // The guard refuses an answer outside the contract.
  for (const bad of [
    { ...listing, extra: 1 },
    { ...listing, version: "4.8" },
    { ...listing, skills: [{ ...listing.skills[0], name: "Atlas" }] },
    { ...listing, skills: [{ ...listing.skills[0], bytes: 0 }] },
    { ...listing, bundle: undefined },
    { ...listing, bundle: { ...listing.bundle, fileName: "atlas-4.9.0.zip" } },
  ])
    assert.throws(() => ui.parseMcpSkills(bad));
});

test("the hosted MCP snippets carry the endpoint and a placeholder, never a key", () => {
  const c = ui.hostedMcpConnection(ORIGIN);
  assert.equal(c.url, `${ORIGIN}/mcp`);
  assert.equal(c.header, "Authorization: Bearer <your-api-key>");
  assert.equal(
    c.claudeCodeCommand,
    `claude mcp add --transport http atlas ${ORIGIN}/mcp --header "Authorization: Bearer <your-api-key>"`,
  );
  assert.deepEqual(JSON.parse(c.jsonConfig), {
    mcpServers: {
      atlas: {
        type: "http",
        url: `${ORIGIN}/mcp`,
        headers: { Authorization: "Bearer <your-api-key>" },
      },
    },
  });
  assert.equal(c.envHeaderValue, "Bearer ${ATLAS_API_KEY}");
  // Claude Desktop's file starts only local commands: no `type`/`url`, the bridge instead, and
  // no space in any argument (Claude Desktop on Windows does not quote them), so the header
  // value comes from `env`, which mcp-remote expands.
  const desktop = JSON.parse(c.claudeDesktopConfig);
  assert.deepEqual(desktop, {
    mcpServers: {
      atlas: {
        command: "npx",
        args: [
          "-y",
          "mcp-remote",
          `${ORIGIN}/mcp`,
          "--header",
          "Authorization:${AUTH_HEADER}",
        ],
        env: { AUTH_HEADER: "Bearer <your-api-key>" },
      },
    },
  });
  for (const arg of desktop.mcpServers.atlas.args)
    assert.doesNotMatch(arg, /\s/, arg);
  assert.equal(ui.API_KEY_PLACEHOLDER, "<your-api-key>");
  // Nothing in any snippet looks like an issued key (`atlas_` + 64 base64url characters).
  for (const text of Object.values(c))
    assert.doesNotMatch(text, /atlas_[A-Za-z0-9_-]{64}/);
});

test("Access and Shortcuts keep their content", () => {
  const access = sheet(local, { tab: "access" });
  assert.match(access, /Local workspace/);
  assert.match(access, /Planned deployment roles/);
  const managedAccess = sheet(administrator, { tab: "access" });
  assert.match(managedAccess, /<dd>Administrator<\/dd>/);
  const shortcuts = sheet(local, { tab: "shortcuts" });
  assert.match(shortcuts, /Single keys work anywhere outside a text field/);
});

const LIVE = {
  version: "1.261014.134039",
  commit: "c6608ace0123456789abcdef0123456789abcdef",
};
const about = (props) => renderToStaticMarkup(h(ui.AboutTab, props));
/** The `data-release` of each release entry, in order, and the one marked current. */
function entries(html) {
  const items = [...html.matchAll(/<li[^>]*data-release="([^"]+)"[^>]*>/g)];
  return {
    order: items.map((m) => m[1]),
    current: items
      .filter((m) => /aria-current="step"/.test(m[0]))
      .map((m) => m[1]),
  };
}

test("About Atlas: everyone has it; the version box first, then the release notes", () => {
  for (const session of [local, employee, administrator]) {
    const html = sheet(session, { tab: "about" });
    assert.match(tagWith(html, 'data-settings-tab="about"'), /role="tab"/);
    const version = html.indexOf('data-settings-section="version"');
    const notes = html.indexOf('data-settings-section="release-notes"');
    assert.ok(version !== -1 && notes > version);
    // Rendered before `GET /api/version` answers: the notes are there already.
    assert.match(html, /Checking…/);
    assert.equal(entries(html).order.length, ui.RELEASE_NOTES.length);
  }
  assert.equal(ui.resolveTab("about", employee), "about");
});

test("About Atlas: the running release, when it went live, and its entry marked current", () => {
  const html = about({ release: LIVE });
  assert.match(html, /<dd[^>]*>1\.261014\.134039<\/dd>/);
  // Last updated: read from the release name (UTC), shown in the viewer's time zone.
  assert.match(html, /<time datetime="2026-10-14T13:40:39\.000Z">/i);
  assert.match(html, /<dd[^>]*>c6608ac<\/dd>/);
  const { order, current } = entries(html);
  assert.deepEqual(
    order,
    // An entry drafted for the release about to run has no name yet: "next".
    ui.RELEASE_NOTES.map((note) => note.version ?? "next"),
  );
  assert.deepEqual(current, ["1.261014.134039"]);
  // The template's parts: date and version rail, typed badges, the Important callout.
  assert.match(html, />v1\.261014\.134039</);
  for (const label of ["New", "Improved", "Fixed"])
    assert.match(html, new RegExp(`</svg>${label}</span>`));
  assert.match(
    html,
    /role="note"[\s\S]*?Important: The hosted Atlas replaces the local version/,
  );
  // An older release is current on a server that still runs it.
  assert.deepEqual(
    entries(about({ release: { version: "1.0.0", commit: null } })).current,
    ["1.0.0"],
  );
  // A name without a time (the first release): the day from its entry.
  assert.match(
    about({ release: { version: "1.0.0", commit: null } }),
    /<time datetime="2026-10-11">/i,
  );
});

test("DG-389 About Atlas: the semantic version and the build date from GET /api/version's release", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  // Rolled out: the build is the release name, so its time shows once, as the build date.
  const rolled = about({
    release: {
      version: "1.260105.30507",
      commit,
      release: { version: "0.1.0", build: "1.260105.30507", commit },
    },
  });
  assert.match(rolled, /<dd data-slot="about-semver"[^>]*>0\.1\.0<\/dd>/);
  assert.match(
    rolled,
    /<dd data-slot="about-build"><time datetime="2026-01-05T03:05:07\.000Z">/i,
  );
  assert.match(rolled, /<dd[^>]*>1\.260105\.30507<\/dd>/);
  assert.doesNotMatch(rolled, /Last updated/);
  assert.match(rolled, /<dd[^>]*>0123456<\/dd>/);
  // An image never rolled out (no release name): still its version and build date.
  const image = about({
    release: {
      version: null,
      commit: null,
      release: {
        version: "0.0.0-edge.0123456789ab",
        build: "1.261124.90000",
        commit,
      },
    },
  });
  assert.doesNotMatch(image, /Development build/);
  assert.match(
    image,
    /data-slot="about-semver"[^>]*>0\.0\.0-edge\.0123456789ab</,
  );
  assert.match(image, /<time datetime="2026-11-24T09:00:00\.000Z">/i);
  assert.match(image, /<dd[^>]*>0123456<\/dd>/);
  // pnpm dev: the release name "dev" keeps its own row and its update time.
  const dev = about({
    release: {
      version: "dev",
      commit: null,
      release: {
        version: "0.0.0-edge.0123456789ab",
        build: "1.261124.90000",
        commit,
      },
    },
  });
  assert.match(dev, /<dd[^>]*>dev<\/dd>/);
  assert.match(dev, /Last updated/);
  // A build that is not a date name shows as it is.
  assert.match(
    about({
      release: {
        version: null,
        commit: null,
        release: { version: "1.2.3", build: "nightly-7", commit: null },
      },
    }),
    /data-slot="about-build"><span[^>]*>nightly-7<\/span>/,
  );
  // A release name that is no date, equal to the build: its note's day stays the update time.
  const undated = about({
    release: {
      version: "1.0.0",
      commit: null,
      release: { version: "1.0.0", build: "1.0.0", commit: null },
    },
  });
  assert.match(undated, /Last updated/);
  assert.match(undated, /<time datetime="2026-10-11">/i);
  assert.match(undated, /data-slot="about-build"><span[^>]*>1\.0\.0<\/span>/);
});

test("About Atlas: a development build has no release name, no update time, no current entry", () => {
  const html = about({ release: { version: null, commit: null } });
  assert.match(html, /Development build/);
  assert.doesNotMatch(html, /Last updated/);
  assert.equal(
    about({
      release: {
        version: null,
        commit: null,
        release: { version: null, build: null, commit: null },
      },
    }),
    html,
  );
  assert.deepEqual(entries(html).current, []);
});

test("About Atlas: a note drafted before its release is that release's entry", () => {
  const draft = {
    date: "2026-10-20",
    title: "Drafted",
    changes: [{ type: "new", text: "Something new." }],
  };
  const notes = [draft, ...ui.RELEASE_NOTES];
  const running = about({
    notes,
    release: { version: "1.261020.90000", commit: null },
  });
  assert.deepEqual(entries(running).current, ["next"]);
  assert.match(running, />v1\.261020\.90000</);
  // Not yet released (a development build): the next release.
  const dev = about({ notes, release: { version: null, commit: null } });
  assert.deepEqual(entries(dev).current, []);
  assert.match(dev, />Next release</);
});

test("DG-309 About: an entry folds its fixed feedback away by title; a release link opens its fold", () => {
  const fixedNote = {
    date: "2026-11-01",
    version: "1.261101.120000",
    title: "Fixes",
    changes: [{ type: "fixed", text: "A fixed thing." }],
    fixedFeedback: [
      {
        feedbackId: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
        issue: 12,
        kind: "bug",
        title: "Save <button> does nothing",
      },
      {
        feedbackId: "1c9f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31",
        kind: "feature",
        title: "Dark theme for the editor",
      },
    ],
  };
  const notes = [fixedNote, ...ui.RELEASE_NOTES.filter((n) => n.version)];
  const release = { version: "1.261101.120000", commit: null };
  const closed = about({ notes, release });
  // Collapsed by default: the trigger with its count, no titles, no ids, no links.
  assert.match(closed, /Fixed from your feedback \(2\)<\/button>/);
  assert.match(
    closed,
    /data-slot="release-fixed-feedback"[^>]*data-state="closed"|data-state="closed"[^>]*data-slot="release-fixed-feedback"/,
  );
  assert.doesNotMatch(closed, /Dark theme for the editor/);
  assert.doesNotMatch(closed, /0b8f6c1e|#12\b/);
  // Only entries that fixed feedback have the fold (real released entries may have one too).
  const withFeedback = notes.filter((n) => n.fixedFeedback?.length).length;
  assert.ok(withFeedback < notes.length);
  assert.equal(
    closed.match(/data-slot="release-fixed-feedback"/g).length,
    withFeedback,
  );
  // `#settings&release=<v>`: that entry's fold starts open, titles as text, never markup.
  const open = about({ notes, release, focusRelease: "1.261101.120000" });
  assert.match(
    open,
    /data-slot="release-fixed-feedback"[^>]*data-state="open"|data-state="open"[^>]*data-slot="release-fixed-feedback"/,
  );
  assert.match(open, /<li[^>]*>Save &lt;button&gt; does nothing<\/li>/);
  assert.match(open, /<li[^>]*>Dark theme for the editor<\/li>/);
  assert.doesNotMatch(open, /<a /);
  // Another release named: this fold stays closed.
  assert.doesNotMatch(
    about({ notes, release, focusRelease: notes[1].version }),
    /Dark theme for the editor/,
  );
});

test("DG-309: #settings&release=<v> opens Settings on a release; a malformed name is plain #settings", () => {
  assert.deepEqual(ui.parseRoute("#settings&release=1.261101.120000"), {
    kind: "settings",
    release: "1.261101.120000",
  });
  assert.equal(
    ui.toHash({ kind: "settings", release: "1.261101.120000" }),
    "#settings&release=1.261101.120000",
  );
  assert.deepEqual(ui.parseRoute("#settings"), { kind: "settings" });
  assert.equal(ui.toHash({ kind: "settings" }), "#settings");
  for (const hash of [
    "#settings&release=",
    "#settings&release=%3Cb%3E",
    `#settings&release=${"x".repeat(129)}`,
  ])
    assert.deepEqual(ui.parseRoute(hash), { kind: "settings" }, hash);
});

test("DG-309: a release link names the entry with that name, else the running release's draft", () => {
  const named = ui.RELEASE_NOTES.filter((note) => note.version);
  const drafted = [{ date: "2026-10-20", title: "x", changes: [] }, ...named];
  assert.equal(ui.focusedNoteIndex(drafted, named[0].version, null), 1);
  assert.equal(
    ui.focusedNoteIndex(drafted, "1.261020.90000", "1.261020.90000"),
    0,
  );
  assert.equal(ui.focusedNoteIndex(drafted, "1.261020.90000", null), -1);
  assert.equal(ui.focusedNoteIndex(drafted, null, named[0].version), -1);
  assert.equal(ui.focusedNoteIndex(named, "1.299999.0", "1.299999.0"), -1);
});

test("a release name carries its time (UTC); any other name none", () => {
  for (const [name, iso] of [
    ["1.261014.134039", "2026-10-14T13:40:39.000Z"],
    // Leading zeros are dropped from each part.
    ["1.261014.85245", "2026-10-14T08:52:45.000Z"],
    ["1.270101.0", "2027-01-01T00:00:00.000Z"],
  ])
    assert.equal(ui.releaseTime(name)?.toISOString(), iso, name);
  for (const name of [
    null,
    undefined,
    "",
    "1.0.0",
    "1.261314.120000",
    "1.261032.120000",
    "1.261014.250000",
    "1.261014.126000",
    "2.261014.134039",
    "1.261014.134039-rc",
    "1.2610145.1",
  ])
    assert.equal(ui.releaseTime(name), null, String(name));
});

test("the current entry: the one with the running name, else an unnamed newest one", () => {
  // Only released entries: `/release` adds an unnamed draft at the top before it runs.
  const named = ui.RELEASE_NOTES.filter((note) => note.version);
  assert.equal(ui.currentNoteIndex(named, named[1].version), 1);
  assert.equal(ui.currentNoteIndex(named, null), -1);
  assert.equal(ui.currentNoteIndex(named, "1.299999.0"), -1);
  const drafted = [{ date: "2026-10-20", title: "x", changes: [] }, ...named];
  assert.equal(ui.currentNoteIndex(drafted, "1.261020.90000"), 0);
  assert.equal(ui.currentNoteIndex(drafted, named[0].version), 1);
  assert.equal(ui.currentNoteIndex(drafted, null), -1);
});

test("GET /api/version: release fields are names or null; anything else is refused", () => {
  assert.deepEqual(
    ui.parseVersionResponse({
      version: 1,
      mode: "managed",
      releaseVersion: "1.261014.134039",
      releaseCommit: "c6608ace",
    }),
    {
      version: "1.261014.134039",
      commit: "c6608ace",
      // A server before contract 1.22.0 (mid-rollout) names no release.
      release: { version: null, build: null, commit: null },
    },
  );
  assert.deepEqual(
    ui.parseVersionResponse({
      version: 1,
      mode: "managed",
      releaseVersion: null,
      releaseCommit: null,
    }),
    {
      version: null,
      commit: null,
      release: { version: null, build: null, commit: null },
    },
  );
  // DG-389: the semantic version, the build (date name) and the commit.
  const commit = "0123456789abcdef0123456789abcdef01234567";
  assert.deepEqual(
    ui.parseVersionResponse({
      version: 1,
      mode: "managed",
      releaseVersion: "1.260105.30507",
      releaseCommit: commit,
      release: { version: "0.1.0-rc.1", build: "1.260105.30507", commit },
    }),
    {
      version: "1.260105.30507",
      commit,
      release: { version: "0.1.0-rc.1", build: "1.260105.30507", commit },
    },
  );
  // A malformed `release` names none, but keeps the release name feedback keys on.
  const named = {
    version: 1,
    releaseVersion: "1.260105.30507",
    releaseCommit: commit,
  };
  for (const release of [
    null,
    [],
    "0.1.0",
    { version: "0.1.0", build: null },
    { version: "<b>1</b>", build: null, commit: null },
    { version: null, build: 1, commit: null },
    { version: null, build: null, commit: "x".repeat(129) },
  ])
    assert.deepEqual(
      ui.parseVersionResponse({ ...named, release }),
      {
        version: "1.260105.30507",
        commit,
        release: { version: null, build: null, commit: null },
      },
      JSON.stringify(release),
    );
  for (const body of [
    null,
    "<!doctype html>",
    {},
    { version: 2, releaseVersion: null, releaseCommit: null },
    { version: 1, releaseVersion: null },
    { version: 1, releaseVersion: "<b>1</b>", releaseCommit: null },
    { version: 1, releaseVersion: 1, releaseCommit: null },
    { version: 1, releaseVersion: "x".repeat(129), releaseCommit: null },
  ])
    assert.equal(ui.parseVersionResponse(body), null, JSON.stringify(body));
});

test("release notes: newest first, one entry per release, written for the people who use Atlas", () => {
  const notes = ui.RELEASE_NOTES;
  assert.ok(notes.length > 0);
  const versions = notes.flatMap((note) =>
    note.version ? [note.version] : [],
  );
  assert.equal(
    new Set(versions).size,
    versions.length,
    "one entry per release",
  );
  notes.forEach((note, index) => {
    const where = note.version ?? `entry ${index}`;
    assert.match(note.date, /^\d{4}-\d{2}-\d{2}$/, where);
    assert.equal(
      new Date(`${note.date}T00:00:00Z`).toISOString().slice(0, 10),
      note.date,
      where,
    );
    // Only the newest entry may wait for its release name.
    if (index > 0) assert.ok(note.version, `${where}: no release name`);
    if (note.version && note.version !== "1.0.0") {
      const at = ui.releaseTime(note.version);
      assert.ok(at, `${where}: not a release name`);
      assert.equal(at.toISOString().slice(0, 10), note.date, where);
    }
    const next = notes[index + 1];
    if (next) {
      assert.ok(note.date >= next.date, `${where}: out of order`);
      const [a, b] = [
        ui.releaseTime(note.version),
        ui.releaseTime(next.version),
      ];
      if (a && b) assert.ok(a > b, `${where}: out of order`);
    }
    assert.ok(note.title.trim(), where);
    assert.ok(note.changes.length > 0, `${where}: no changes`);
    for (const change of note.changes)
      assert.ok(["new", "improved", "fixed"].includes(change.type), where);
    const texts = [
      note.title,
      note.summary ?? "",
      note.important?.title ?? "",
      note.important?.detail ?? "",
      ...note.changes.map((change) => change.text),
    ];
    for (const text of texts) {
      // No work-item codes, file names, commands or code: plain language only.
      assert.doesNotMatch(text, /\b(?:DG|RS|DC|WP|PR|ADR)-?\d+|#\d+/, where);
      assert.doesNotMatch(
        text,
        /\b[\w-]+\.(?:ts|tsx|mjs|js|md|sh|ya?ml)\b/,
        where,
      );
      assert.doesNotMatch(text, /`|\bpnpm\b|\bgit\b/, where);
    }
    // DG-309: the fixed feedback names real submissions, each once.
    const fixed = note.fixedFeedback ?? [];
    assert.ok(fixed.length <= 1000, where);
    assert.equal(
      new Set(fixed.map((item) => item.feedbackId)).size,
      fixed.length,
      `${where}: a submission fixed twice`,
    );
    for (const item of fixed) {
      assert.match(
        item.feedbackId,
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        where,
      );
      if (item.issue !== undefined)
        assert.ok(Number.isSafeInteger(item.issue) && item.issue > 0, where);
      assert.ok(["bug", "feature"].includes(item.kind), where);
      assert.ok(
        item.title.trim() &&
          item.title.length <= 200 &&
          !/[\r\n]/.test(item.title),
        `${where}: fixed feedback title`,
      );
    }
  });
  // A submission is fixed in one release only.
  const all = notes.flatMap((note) =>
    (note.fixedFeedback ?? []).map((item) => item.feedbackId),
  );
  assert.equal(new Set(all).size, all.length, "a submission in two releases");
});

const target = (doc) => ({ kind: "document", document: doc });
function access(props) {
  return renderToStaticMarkup(
    h(ui.AccessBody, { selfId: SUBJECT, onRetry: () => {}, ...props }),
  );
}

test("Access…: a diagram's access comes from its folder; owners see who has it", () => {
  const team = folder({ name: "Team <Platform>", ownerIds: [SUBJECT] });
  const doc = documentBody({ folderId: team.id, title: "Landscape" });
  const mine = grant(
    { role: "folder-owner" },
    { subjectId: SUBJECT, displayName: "Dana Example" },
  );
  const group = grant(
    { role: "reader" },
    { type: "group", subjectId: null, displayName: "Platform team" },
  );
  for (const body of [mine, group])
    assert.equal(managedValidator("Grant")(body), true);
  const html = access({
    target: target(doc),
    load: { kind: "ready", folder: team, grants: [mine, group] },
  });
  assert.match(html, /This diagram is in “Team &lt;Platform&gt;”/);
  assert.match(html, /People with access/);
  assert.match(html, /Dana Example/);
  // Owner 2026-10-22: no "You" chip and no frame; each person's picture is larger.
  assert.doesNotMatch(html, />You</);
  assert.doesNotMatch(html, /data-slot="managed-grant"[^>]*class="[^"]*border/);
  assert.match(
    html,
    /data-slot="managed-grant"[\s\S]*?data-slot="person-avatar"[^>]*class="[^"]*size-9/,
  );
  assert.match(html, />Co-owner</);
  assert.match(html, /Platform team/);
  assert.match(html, />Group</);
  assert.match(html, />Reader</);
  assert.doesNotMatch(html, /Only the folder’s owners/);
});

test("Access…: everyone else learns who decides; private and restricted are explained", () => {
  const theirs = folder({
    name: "Personal",
    ownerIds: [OTHER],
    ownerDisplay: "Alice Example",
    accessMode: "restricted",
  });
  const draft = documentBody({
    folderId: theirs.id,
    visibility: "private",
  });
  const html = access({
    target: target(draft),
    load: { kind: "ready", folder: theirs, grants: null },
  });
  assert.match(html, /Only the folder’s owners can see who has access/);
  assert.match(html, /Owner: Alice Example/);
  assert.match(html, /private draft/);
  assert.match(html, /Restricted folder/);
  assert.doesNotMatch(html, /People with access/);
  const folderHtml = access({
    target: { kind: "folder", folder: theirs },
    load: { kind: "ready", folder: theirs, grants: null },
  });
  assert.doesNotMatch(folderHtml, /This diagram is in/);
  assert.match(
    access({ target: target(draft), load: { kind: "loading" } }),
    /Checking access…/,
  );
  assert.match(
    access({
      target: target(draft),
      load: { kind: "error", message: "Refused." },
    }),
    /Access could not be checked/,
  );
});

function home(session = employee) {
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: session },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(ui.ManagedHome),
      ),
    ),
  );
}

test("the managed Home has local Home's design: hero, Recently opened, library, then Personal and Shared with me, from the managed API only", () => {
  const rootFolder = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const sub = folder({
    name: "Sketches",
    parentId: rootFolder.id,
    ownerIds: [SUBJECT],
  });
  const own = documentBody({
    folderId: rootFolder.id,
    title: "Root sketch",
    visibility: "private",
  });
  const teamDoc = documentBody({
    folderId: rootFolder.id,
    title: "Checkout flow",
    visibility: "shared",
  });
  const team = folder({ name: "Team Platform", accessMode: "restricted" });
  // A colleague's Personal root (restricted, named "Personal") and, shared on its own, a
  // subfolder of another colleague's Personal area: both arrive with `parentId: null`.
  const colleague = folder({
    name: "Personal",
    accessMode: "restricted",
    ownerDisplay: "Alice Example",
  });
  const lone = folder({
    name: "Deployment designs",
    ownerDisplay: "Bea Author",
  });
  assert.equal(
    managedValidator("PersonalArea")(personalArea(rootFolder, [sub])),
    true,
  );
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: {
      status: "ready",
      error: null,
      area: {
        status: "ready",
        root: rootFolder,
        folders: [sub],
        cursor: null,
        createFolder: async () => sub,
      },
    },
    shared: {
      status: "ready",
      error: null,
      folders: [team, colleague, lone],
      cursor: null,
    },
    documents: {
      [rootFolder.id]: {
        status: "ready",
        error: null,
        items: [own, teamDoc],
        cursors: { mine: null, "shared-drafts": null },
      },
    },
  });
  ui.recentManagedStore.set({ items: [] });
  ui.recordManagedOpen(
    { id: own.id, title: "Root sketch", visibility: "private" },
    Date.UTC(2026, 9, 1),
  );
  ui.recordManagedOpen(teamDoc, Date.UTC(2026, 9, 2));
  const html = home();
  assert.match(html, /data-slot="managed-home"/);
  assert.equal(html.match(/Welcome, Dana Example/g).length, 1);
  assert.match(html, /<h1[^>]*>Welcome, Dana Example<\/h1>/);
  // 01: the welcome with the sign-in screen's blueprint drawn on the sheet as decoration,
  // without the sign-in panel's caption, and never a document (owner request 2026-10-17).
  const hero = html.slice(
    html.indexOf('data-slot="home-hero"'),
    html.indexOf('aria-label="Recently opened"'),
  );
  assert.match(
    hero,
    /data-slot="home-hero-illustration" aria-hidden="true"[^>]*><svg[^>]*data-slot="sign-in-drawing"/,
  );
  assert.doesNotMatch(hero, /One source, every view/);
  assert.doesNotMatch(hero, /data-managed-home-document=/);
  // 02: every recent document as a cover card in a named list; no Examples chip.
  assert.match(html, /aria-label="Recently opened"/);
  assert.match(html, /aria-label="Filter recently opened"/);
  assert.doesNotMatch(html, />Examples</);
  const cards = html.slice(
    html.indexOf('aria-label="Recently opened assets"'),
    html.indexOf('aria-label="Make room for your next idea"'),
  );
  assert.match(cards, new RegExp(`data-managed-home-document="${own.id}"`));
  assert.match(cards, />Root sketch</);
  assert.match(cards, />Private draft</);
  // Owner 2026-10-22: the explorer's card: compact, chips over the cover, the owner's picture
  // and name, "Kind · Opened …", and the item's "…" menu.
  assert.match(cards, /data-slot="item-meta"[^>]*>Diagram · Opened /);
  assert.match(cards, /<div class="h-32 shrink-0 relative">/);
  const ownCard = cards.slice(
    cards.lastIndexOf(
      "<li",
      cards.indexOf(`data-managed-home-document="${own.id}"`),
    ),
  );
  const ownCover = ownCard.slice(
    0,
    ownCard.indexOf("data-managed-home-document"),
  );
  assert.match(
    ownCover,
    /data-slot="cover-badges"[\s\S]*>Draft<[\s\S]*>Private draft</,
  );
  assert.match(ownCard, /data-slot="person-avatar"[\s\S]*?>You</);
  assert.match(
    ownCard,
    /aria-label="More actions for Root sketch"[^>]*data-slot="item-actions"/,
  );
  assert.match(cards, new RegExp(`data-managed-home-document="${teamDoc.id}"`));
  assert.match(cards, />Checkout flow</);
  // 03: the places to go next, Reviews and Trash as the sidebar offers them.
  assert.match(html, /aria-label="Make room for your next idea"/);
  assert.match(html, /href="#m\/trash"/);
  assert.match(html, /href="#m\/reviews"/);
  // 04: the folders, in their own regions.
  assert.match(html, /aria-label="Your folders"/);
  assert.match(html, /aria-label="Personal"/);
  assert.match(html, /aria-label="Shared with me"/);
  assert.match(html, new RegExp(`data-managed-home-folder="${sub.id}"`));
  assert.match(html, /aria-label="Open Sketches in the explorer"/);
  assert.match(html, new RegExp(`href="#m/doc/${own.id}"`));
  assert.match(html, /aria-label="Open Team Platform in the explorer"/);
  assert.match(
    html,
    /aria-label="Open Alice Example’s Personal in the explorer"/,
  );
  // The subfolder reads by its own name, with where it lives (wave-2 review of DG-56).
  assert.match(
    html,
    /aria-label="Open Deployment designs \(in Bea Author’s Personal\) in the explorer"/,
  );
  const tile = html.slice(
    html.indexOf(`data-managed-home-folder="${lone.id}"`),
  );
  assert.match(
    tile.slice(0, tile.indexOf("</button>")),
    /title="Deployment designs">Deployment designs<\/span>.*>in Bea Author’s Personal</,
  );
  assert.doesNotMatch(html, /Open Bea Author’s Personal in the explorer/);
  assert.match(html, /aria-label="Restricted folder"/);
  assert.match(html, />New asset</);
  // DG-111 step 2 (2026-10-10): local Home's collection pages are linked, over hosted data;
  // still nothing of the local workspace.
  assert.doesNotMatch(html, /Your workspace/);
  assert.match(html, />Explore templates</);
  assert.match(html, />Explore the catalog</);
});

test("the managed Home says when there is nothing yet", () => {
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: { status: "ready", error: null, area: { status: "unavailable" } },
    shared: { status: "ready", error: null, folders: [], cursor: null },
  });
  ui.recentManagedStore.set({ items: [] });
  const html = home();
  assert.match(html, /Your Personal area is not available on this server yet/);
  assert.match(html, /Nothing is shared with you yet/);
  assert.match(html, /Assets you open will appear here/);
  // Nothing opened yet: the same welcome and blueprint as every later visit.
  assert.match(html, /data-slot="home-hero-illustration"/);
  assert.match(html, /<h1[^>]*>Welcome, Dana Example<\/h1>/);
  // No Personal area, so no place to create a diagram in.
  assert.doesNotMatch(html, />New asset</);
});

test("the managed Home leaves out Reviews and Trash when the session refuses them", () => {
  ui.configureManaged({});
  ui.managedNavStore.set({
    personal: { status: "ready", error: null, area: { status: "unavailable" } },
    shared: { status: "ready", error: null, folders: [], cursor: null },
  });
  ui.recentManagedStore.set({ items: [] });
  const refused = { allowed: false, reason: "forbidden" };
  const html = home(
    managedSession({
      "proposal.read": refused,
      "document.deleted.read": refused,
    }),
  );
  assert.doesNotMatch(html, /href="#m\/reviews"/);
  assert.doesNotMatch(html, /href="#m\/trash"/);
  assert.match(html, />Shared with me</);
});

test("Recently opened keeps the newest first, once each, and stores only IDs, kinds and times per account", () => {
  const before = storage.size;
  ui.recentManagedStore.set({ items: [] });
  const doc = (n) => ({ id: `id-${n}`, title: `T${n}`, visibility: "shared" });
  ui.recordManagedOpen(doc(1), 1);
  ui.recordManagedOpen(doc(2), 2);
  ui.recordManagedOpen(doc(1), 3);
  assert.deepEqual(
    ui.recentManagedStore.get().items.map((item) => item.id),
    ["id-1", "id-2"],
  );
  for (let n = 3; n < 20; n += 1) ui.recordManagedOpen(doc(n), n);
  assert.equal(ui.recentManagedStore.get().items.length, 12);
  ui.forgetManagedOpen("id-19");
  assert.equal(ui.recentManagedStore.get().items[0].id, "id-18");
  // No signed-in managed account: nothing is stored.
  assert.equal(storage.size, before);

  // A managed account: one key of its own, holding no title and no visibility.
  ui.setStorageAccount({ tenantId: TENANT, id: SUBJECT });
  const id = "00000000-0000-4000-8000-00000000abcd";
  ui.recordManagedOpen(
    { id, title: "Secret plan", visibility: "private", kind: "component" },
    42,
  );
  const key = `atlas.managed.recent.v1:${TENANT}:${SUBJECT}`;
  assert.equal(storage.size, before + 1);
  assert.deepEqual(JSON.parse(storage.get(key)), [
    { id, kind: "component", openedAt: 42 },
  ]);
  assert.doesNotMatch(storage.get(key), /Secret plan|private/);
  ui.setStorageAccount(null);
  storage.delete(key);
  ui.recentManagedStore.set({ items: [] });
});

test("the top bar's local library controls stay out of a managed Home", () => {
  const html = renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value: employee },
      h(ui.BrowserToolbarControls),
    ),
  );
  assert.equal(html, "");
  assert.equal(TENANT.length, 36);
});

test("a managed catalog page keeps the catalog controls and drops New", () => {
  ui.browserStateStore.set({
    ...ui.browserStateStore.get(),
    collection: "catalog",
  });
  try {
    const html = renderToStaticMarkup(
      h(
        ui.GateSessionProvider,
        { value: employee },
        h(ui.TooltipProvider, null, h(ui.BrowserToolbarControls)),
      ),
    );
    assert.match(html, /Search library/);
    assert.match(html, /curated-filter/);
    assert.doesNotMatch(html, /New/);
  } finally {
    ui.browserStateStore.set({
      ...ui.browserStateStore.get(),
      collection: "recent",
    });
  }
});
