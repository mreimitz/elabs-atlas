/**
 * DG-383: the API key step offers the tool groups and carries the matching `Atlas-Tool-Groups`
 * header in its Claude Code and Claude Desktop snippets. The UI list (src/settings/tool-groups.ts)
 * must follow the server's TOOL_GROUPS, so a new server group fails here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { TOOL_GROUPS } from "../../server/managed/mcp/groups.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { root })).module;
const { hostedMcpConnection } = await load("src/settings/hosted-mcp.ts");

const ORIGIN = "https://atlas.example.test";
const SECRET = `atlas_${"a".repeat(64)}`;

test("the UI offers every server tool group except core, in the server's order", async () => {
  const { PICKABLE_TOOL_GROUPS } = await load("src/settings/tool-groups.ts");
  assert.deepEqual(
    PICKABLE_TOOL_GROUPS.map((group) => group.name),
    TOOL_GROUPS.filter((name) => name !== "core"),
  );
  for (const group of PICKABLE_TOOL_GROUPS) {
    assert.ok(group.label.trim() && group.purpose.trim(), group.name);
  }
});

test("without groups the snippets carry the Authorization header only", () => {
  const c = hostedMcpConnection(ORIGIN);
  assert.equal(c.groupsHeader, "");
  assert.doesNotMatch(c.claudeCodeCommand, /Atlas-Tool-Groups/);
  assert.doesNotMatch(c.claudeDesktopConfig, /Atlas-Tool-Groups/);
  assert.doesNotMatch(c.jsonConfig, /Atlas-Tool-Groups/);
  assert.deepEqual(JSON.parse(c.claudeDesktopConfig).mcpServers.atlas.args, [
    "-y",
    "mcp-remote",
    `${ORIGIN}/mcp`,
    "--header",
    "Authorization:${AUTH_HEADER}",
  ]);
});

test("with groups the Claude Code command adds one more header", () => {
  const c = hostedMcpConnection(ORIGIN, {
    groups: ["documents", "comments", "documents"],
  });
  assert.equal(c.groupsHeader, "Atlas-Tool-Groups: documents,comments");
  assert.equal(
    c.claudeCodeCommand,
    `claude mcp add --transport http atlas ${ORIGIN}/mcp --header "Authorization: Bearer <your-api-key>" --header "Atlas-Tool-Groups: documents,comments"`,
  );
  assert.equal(
    JSON.parse(c.jsonConfig).mcpServers.atlas.headers["Atlas-Tool-Groups"],
    "documents,comments",
  );
});

test("with groups the Claude Desktop args add the header with no space in any argument", () => {
  const c = hostedMcpConnection(ORIGIN, { groups: ["diagrams", "catalog"] });
  const server = JSON.parse(c.claudeDesktopConfig).mcpServers.atlas;
  assert.deepEqual(server.args, [
    "-y",
    "mcp-remote",
    `${ORIGIN}/mcp`,
    "--header",
    "Authorization:${AUTH_HEADER}",
    "--header",
    "Atlas-Tool-Groups:diagrams,catalog",
  ]);
  for (const arg of server.args) assert.doesNotMatch(arg, /\s/, arg);
});

test("a real key replaces the placeholder in every snippet, only when it is passed", () => {
  const c = hostedMcpConnection(ORIGIN, { secret: SECRET, groups: ["admin"] });
  for (const text of [c.claudeCodeCommand, c.claudeDesktopConfig, c.jsonConfig])
    assert.ok(text.includes(SECRET) && !text.includes("<your-api-key>"));
  assert.doesNotMatch(
    JSON.stringify(hostedMcpConnection(ORIGIN)),
    /atlas_[A-Za-z0-9_-]{64}/,
  );
});

test("the new-key step lists each group with a labelled checkbox and shows both snippets with the key", async () => {
  const { PICKABLE_TOOL_GROUPS } = await load("src/settings/tool-groups.ts");
  const { KeyConnect } = await load("src/settings/key-connect.tsx");
  const html = renderToStaticMarkup(
    h(KeyConnect, { secret: SECRET, origin: ORIGIN }),
  );
  for (const group of PICKABLE_TOOL_GROUPS) {
    assert.match(html, new RegExp(`>${group.label}</label>`), group.name);
    assert.ok(html.includes(group.purpose), group.name);
  }
  assert.equal(
    (html.match(/role="checkbox"/g) ?? []).length,
    PICKABLE_TOOL_GROUPS.length,
  );
  assert.doesNotMatch(html, />Core</i);
  // Stories are opt-in (owner decision pending, 2026-11-24): offered like any other group.
  assert.match(html, />Stories</);
  assert.ok(html.includes(`Authorization: Bearer ${SECRET}`));
  assert.ok(html.includes("Authorization:${AUTH_HEADER}"));
  // Nothing ticked: no groups header yet.
  assert.doesNotMatch(html, /Atlas-Tool-Groups:/);
});
