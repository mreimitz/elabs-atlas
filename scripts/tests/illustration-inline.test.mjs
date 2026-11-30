/**
 * DG-170: a contract SVG is drawn inline from a sanitised copy. Covers the sanitiser (keeps the
 * contract parts, drops script, on* handlers, foreignObject and external references), the
 * plain-SVG test, the seven tokens on screen and in print, slot application, the `::image` slot
 * keys, and a drift check of the mirrored lists against the server's `asset-validation.mjs`.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import * as server from "../../server/managed/asset-validation.mjs";
import * as contract from "../../server/managed/svg-contract.mjs";
import { CORPORATE_THEME } from "../../src/themes/corporate/corporate-theme.mjs";
import { hexColour } from "../../src/themes/drawing-palette.mjs";
import { SHIPPED_BASE } from "../../src/spec/theme-resolution.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const win = installEditorDom();
after(() => win.close());
const M = (
  await runnerImport(
    `${root}/scripts/tests/helpers/illustration-inline-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;
const { module: refs } = await runnerImport(
  `${root}/server/managed/document-references.mjs`,
  { root, configFile: false, logLevel: "error" },
);
// The active organization pack's illustration icon set (null when it has none).
const { packText } = (
  await runnerImport(`${root}/src/themes/base-theme-data.mjs`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const ICON_SET = packText.illustrationIconSet;

const CONTRACT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
  <g data-part="slab" data-role="slab" data-hover="lift"><rect x="10" y="10" width="80" height="60" fill="var(--wash)" stroke="var(--ink)"/></g>
  <g data-part="title" data-slot="label"><text x="20" y="40" fill="var(--ink)"><tspan>Old words</tspan></text></g>
  <g data-part="mark" data-slot="icon"><rect x="120" y="10" width="40" height="40" fill="var(--accent, #009845)"/></g>
</svg>`;

const names = (tree) => {
  const out = [];
  const walk = (n) => {
    if (typeof n === "string") return;
    out.push(n.tag);
    n.children.forEach(walk);
  };
  walk(tree);
  return out;
};

test("a contract SVG is sanitised and keeps its parts", () => {
  const tree = M.sanitiseIllustration(CONTRACT);
  assert.ok(tree);
  assert.equal(tree.tag, "svg");
  const parts = [];
  const walk = (n) => {
    if (typeof n === "string") return;
    if (n.attrs["data-part"]) parts.push(n.attrs["data-part"]);
    n.children.forEach(walk);
  };
  walk(tree);
  assert.deepEqual(parts, ["slab", "title", "mark"]);
  assert.equal(M.ratioOf(tree), 2);
});

test("script, on* handlers, foreignObject and external hrefs never reach the tree", () => {
  const hostile = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" onload="alert(1)">
    <script>alert(1)</script>
    <foreignObject><div>x</div></foreignObject>
    <g data-part="a"><rect width="5" height="5" fill="var(--ink)" onclick="alert(2)"/>
      <use href="https://evil.example/x.svg#a"/>
      <use xlink:href="javascript:alert(3)"/>
      <rect width="5" height="5" fill="url(https://evil.example/p)"/>
      <rect width="5" height="5" style="fill:red"/>
    </g></svg>`;
  const tree = M.sanitiseIllustration(hostile);
  assert.ok(tree, "the contract parts survive");
  const html = renderToStaticMarkup(
    h("div", { dangerouslySetInnerHTML: { __html: "" } }),
  );
  assert.equal(html.includes("alert"), false);
  const tags = names(tree);
  assert.equal(tags.includes("script"), false);
  assert.equal(tags.includes("foreignObject"), false);
  const dump = JSON.stringify(tree);
  for (const bad of [
    "onload",
    "onclick",
    "alert",
    "evil.example",
    "javascript",
  ])
    assert.equal(dump.includes(bad), false, bad);
  // The built DOM holds the same: nothing from the raw upload is parsed as markup.
  const host = document.createElement("div");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const node of M.buildChildren(document, tree)) svg.appendChild(node);
  host.appendChild(svg);
  assert.equal(host.querySelector("script, foreignObject"), null);
  assert.equal(host.innerHTML.toLowerCase().includes("onclick"), false);
});

test("a plain SVG and malformed text are not contract drawings", () => {
  const plain = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="5" height="5" fill="#f00"/></svg>`;
  assert.equal(M.isContractSvg(plain), false);
  assert.equal(M.sanitiseIllustration(plain), null);
  assert.equal(M.isContractSvg("<svg><g data-part='a'>"), false);
  assert.equal(M.isContractSvg(CONTRACT), true);
  // A token with no part still counts as a contract drawing.
  assert.equal(
    M.isContractSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="var(--paper)"/></svg>`,
    ),
    true,
  );
  assert.equal(M.isRasterUrl("/x/pic.png"), true);
  assert.equal(M.isRasterUrl("/x/pic.svg"), false);
});

test("the seven tokens come from the theme on screen and from the design in print", () => {
  const a = M.resolveIllustrationTokens(false);
  const b = M.resolveIllustrationTokens(true);
  assert.deepEqual(Object.keys(a), [...M.ILLUSTRATION_TOKEN_NAMES]);
  // DG-357: the screen tokens follow the active pack's content theme; the literal pack palette is
  // pinned in the pack's illustration-screen-palette check.
  const roles = CORPORATE_THEME.illustration;
  // DG-471: the corporate theme writes the seven; its three line tones follow the screen tokens
  // their roles default to (pack extension defaults), resolved through the base theme.
  const line = {
    "ink-edge": "--muted-foreground",
    "ink-mid": "--border-strong",
    "ink-mark": "--rule-strong",
  };
  assert.deepEqual(
    a,
    Object.fromEntries(
      M.ILLUSTRATION_TOKEN_NAMES.map((name) => [
        name,
        // DG-471 milestone 4b: the hero's side tone is computed from the accent in use.
        name === "accent-side"
          ? "color-mix(in oklab, var(--accent) 85%, black)"
          : (roles[name]?.light ?? SHIPPED_BASE.tokens.light[line[name]]),
      ]),
    ),
  );
  assert.equal(b["accent-2"], roles["accent-2"].dark);
  // DG-182: the right-face side shade follows the theme too. DG-358: the colour behind the
  // variable is the theme's own dark `--muted`, not a toolkit constant.
  assert.equal(
    b.shade,
    `var(--muted, ${hexColour(SHIPPED_BASE.tokens.dark["--muted"])})`,
  );
  assert.notDeepEqual(a, b, "a theme switch recolours the drawing");
  assert.match(b.ink, /^var\(--/);
  // DG-358: a theme whose role names another variable carries that variable's colour behind it,
  // not the toolkit's default for the role.
  const probe = {
    theme: "probe",
    version: "1",
    illustration: { ink: { light: "var(--primary)", dark: "var(--primary)" } },
  };
  assert.equal(
    M.resolveIllustrationTokens(true, undefined, probe).ink,
    `var(--primary, ${hexColour(SHIPPED_BASE.tokens.dark["--primary"])})`,
  );

  const plain = M.resolvePrintTokens("plain");
  const paper = M.resolvePrintTokens("whitepaper");
  assert.deepEqual(Object.keys(plain), [...M.ILLUSTRATION_TOKEN_NAMES]);
  assert.match(paper.accent, /--wp-green/);
  assert.match(paper.ink, /--wp-ink/);
  assert.deepEqual(M.resolvePrintTokens("no-such-design"), plain);

  const style = M.tokenStyle(plain, "navy");
  assert.equal(style["--accent"], M.accentOverride("navy", plain));
  assert.equal(style["--ink"], plain.ink);
  assert.equal(M.accentOverride("purple", plain), null);
  assert.equal(M.accentOverride("green", plain), plain.accent);
  assert.equal(M.accentOverride("teal", plain), plain["accent-2"]);
});

test("slots set the label, the icon box, the highlight and read from directive attributes", () => {
  const tree = M.sanitiseIllustration(CONTRACT);
  const icon = M.sanitiseIllustration(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="var(--ink)"/></svg>`,
  );
  const out = M.applySlots(
    tree,
    { label: "New words", icon: "lucide/box", highlight: "slab" },
    icon,
  );
  const dump = JSON.stringify(out);
  assert.ok(dump.includes("New words"));
  assert.equal(dump.includes("Old words"), false);
  assert.ok(dump.includes('"data-highlight":"true"'));
  assert.ok(names(out).includes("path"), "the icon is drawn in the icon slot");
  assert.ok(
    JSON.stringify(tree).includes("Old words"),
    "the input is not mutated",
  );
  assert.equal(M.applySlots(tree, undefined), tree);

  assert.deepEqual(
    M.slotsOf({ label: " Hi ", icon: "", accent: "teal", src: "x" }),
    { label: "Hi", accent: "teal" },
  );
  assert.equal(M.slotsOf({ src: "x" }), undefined);
});

test("::image accepts the slot keys and refuses a bad label or highlight", () => {
  assert.deepEqual(M.SLOT_KEYS, ["label", "icon", "accent", "highlight"]);
  const spec = refs.directiveSpecOf("image");
  for (const key of M.SLOT_KEYS) assert.ok(spec.keys.includes(key), key);
  assert.deepEqual(spec.enums.accent, ["green", "teal", "navy"]);
  const codes = (line) =>
    refs.parseDocumentBody(line + "\n", 0).diagnostics.map((d) => d.code);
  const plain =
    '::image{src="ws/00000000-0000-4000-8000-000000000001" label="Hi" accent="teal" highlight="slab"}';
  const withIcon = plain.replace(
    'label="Hi"',
    `label="Hi" icon="${ICON_SET ?? "any-set"}/cloud"`,
  );
  // An icon of the pack's illustration set is accepted; without a set, every icon is refused.
  if (ICON_SET) assert.deepEqual(codes(withIcon), []);
  else assert.deepEqual(codes(withIcon), ["bad-ref"]);
  const ok = ICON_SET ? withIcon : plain;
  assert.deepEqual(codes(ok), []);
  assert.ok(
    codes(ok.replace('accent="teal"', 'accent="pink"')).includes("not-in-enum"),
  );
  assert.notDeepEqual(
    codes(ok.replace('highlight="slab"', 'highlight="1 bad"')),
    [],
  );
  assert.notDeepEqual(codes(ok.replace('label="Hi"', 'label=""')), []);
});

test("the mirrored lists match the server's asset-validation exports", () => {
  assert.deepEqual(
    [...M.ILLUSTRATION_TOKEN_NAMES],
    [...server.ILLUSTRATION_TOKENS],
  );
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(M.ILLUSTRATION_PART_ATTRIBUTES).map(([k, v]) => [
        k,
        v.source,
      ]),
    ),
    Object.fromEntries(
      Object.entries(server.ILLUSTRATION_ATTRIBUTES).map(([k, v]) => [
        k,
        v.source,
      ]),
    ),
  );
  const same = (client, serverList, label) =>
    assert.deepEqual([...client].sort(), [...serverList].sort(), label);
  same(M.ALLOWED_ELEMENTS, server.SVG_ELEMENTS, "elements");
  same(
    M.PRESENTATION_ATTRIBUTES,
    server.SVG_PRESENTATION_ATTRIBUTES,
    "presentation",
  );
  same(M.ALLOWED_FUNCTIONS, server.SVG_VALUE_FUNCTIONS, "functions");
  // The client is stricter by exactly these: nothing in a contract drawing needs them to draw.
  const OMITTED = ["class", "version", "baseProfile"];
  for (const name of server.SVG_ATTRIBUTES)
    if (!OMITTED.includes(name))
      assert.ok(
        M.ALLOWED_ATTRIBUTES.has(name) ||
          name in M.ILLUSTRATION_PART_ATTRIBUTES,
        `attribute ${name}`,
      );
  for (const name of M.ALLOWED_ATTRIBUTES)
    assert.ok(server.SVG_ATTRIBUTES.includes(name), `client-only ${name}`);
  assert.equal(M.ILLUSTRATION_LIMITS.maxDepth, server.SVG_LIMITS.maxDepth);
  assert.ok(M.ILLUSTRATION_LIMITS.maxElements <= server.SVG_LIMITS.maxElements);
  // DG-183: the figure lists mirror the shared contract's, and so do the figure limits.
  same(
    M.FIGURE_ANIMATION_ELEMENTS,
    contract.FIGURE_ANIMATION_ELEMENTS,
    "figure animation elements",
  );
  same(
    M.FIGURE_ANIMATION_ATTRIBUTES,
    contract.FIGURE_ANIMATION_ATTRIBUTES,
    "figure animation attributes",
  );
  same(M.FIGURE_ANIMATABLE, contract.FIGURE_ANIMATABLE, "figure animatable");
  for (const name of M.FIGURE_ANIMATION_ATTRIBUTES)
    assert.equal(
      M.ALLOWED_ATTRIBUTES.has(name),
      false,
      `${name} is only ever kept on an animation element`,
    );
  assert.equal(
    M.ILLUSTRATION_LIMITS.maxChars,
    contract.FIGURE_LIMITS.maxChars,
    "figure text limit",
  );
  assert.equal(
    M.ILLUSTRATION_LIMITS.maxElements,
    contract.FIGURE_LIMITS.maxElements,
    "figure element limit",
  );
});
