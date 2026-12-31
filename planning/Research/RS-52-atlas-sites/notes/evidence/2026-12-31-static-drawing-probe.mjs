// RS-52 probe: can a page tree (the library's surface format) be drawn to static HTML without a
// browser, and what is lost without script?
// Run from the repository root: node planning/Research/RS-52-atlas-sites/notes/evidence/2026-12-31-static-drawing-probe.mjs
// Reads the installed @elabs-ai/components-ai. Writes nothing. Style sheets and pictures the
// bundles import are stubbed, as a bundler would handle them; plain Node refuses them.
import { register } from "node:module";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function load(url, ctx, next){ if(/\\.(css|svg|png|jpe?g|woff2?)$/.test(url.split("?")[0])) return {format:"module", shortCircuit:true, source:"export default {}"}; return next(url, ctx); }`,
    ),
);

const root = process.cwd();
const at = (p) => pathToFileURL(path.join(root, p)).href;
const pkg = "node_modules/@elabs-ai/components-ai";
const version = JSON.parse(readFileSync(path.join(root, pkg, "package.json"), "utf8")).version;
const schema = JSON.parse(readFileSync(path.join(root, pkg, "schemas/a2ui-surface.v1.schema.json"), "utf8"));

// 1. Without the stub, plain Node cannot import the bundle. Checked in a child process, because
// the stub above applies to this whole process.
const child = spawnSync(
  process.execPath,
  ["--input-type=module", "-e", `await import(${JSON.stringify(at(`${pkg}/dist/a2ui/a2ui-surface.js`))})`],
  { cwd: root, encoding: "utf8" },
);
const plain =
  child.status === 0 ? "imported" : ((child.stderr.match(/ERR_[A-Z_]+[^\n]{0,60}/) ?? ["failed"])[0]);

const t0 = Date.now();
const { A2uiSurface } = await import(at(`${pkg}/dist/a2ui/a2ui-surface.js`));
const importMs = Date.now() - t0;
const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");

const draw = (node) =>
  renderToStaticMarkup(React.createElement(A2uiSurface, { surface: { a2ui: "1", root: node } }));
const text = (children) => children;

// 2. One page-like tree.
const page = {
  type: "Stack",
  children: [
    { type: "Heading", props: { level: 1, size: "display" }, children: text(["Partner microsite"]) },
    { type: "Text", children: text(["One reviewed brand change reaches every site."]) },
    {
      type: "Grid",
      children: ["Owned assets", "One brand"].map((title) => ({
        type: "Card",
        children: [
          { type: "CardHeader", children: [{ type: "CardTitle", children: [title] }] },
          { type: "CardContent", children: ["Body text."] },
        ],
      })),
    },
    { type: "Button", children: ["Get started"] },
  ],
};
const t1 = Date.now();
const pageHtml = draw(page);
const drawMs = Date.now() - t1;

// 3. What interactive types keep without script.
const kept = (node, words) => {
  const html = draw(node);
  return Object.fromEntries(words.map((w) => [w, html.includes(w)]));
};
const tabs = kept(
  {
    type: "Tabs",
    props: { defaultValue: "a" },
    children: [
      {
        type: "TabsList",
        children: [
          { type: "TabsTrigger", props: { value: "a" }, children: ["A"] },
          { type: "TabsTrigger", props: { value: "b" }, children: ["B"] },
        ],
      },
      { type: "TabsContent", props: { value: "a" }, children: ["first panel"] },
      { type: "TabsContent", props: { value: "b" }, children: ["second panel"] },
    ],
  },
  ["first panel", "second panel"],
);
const accordion = kept(
  {
    type: "Accordion",
    props: { type: "single" },
    children: [
      {
        type: "AccordionItem",
        props: { value: "a" },
        children: [
          { type: "AccordionTrigger", children: ["question"] },
          { type: "AccordionContent", children: ["answer"] },
        ],
      },
    ],
  },
  ["question", "answer"],
);
const collapsible = kept(
  {
    type: "Collapsible",
    children: [
      { type: "CollapsibleTrigger", children: ["more"] },
      { type: "CollapsibleContent", children: ["collapsed text"] },
    ],
  },
  ["more", "collapsed text"],
);

// 4. Which types write an inline style attribute (matters for a strict content security policy).
const inline = [];
for (const name of ["Checkbox", "Progress", "RadioGroup", "Slider", "Switch", "Button", "Card", "Heading"]) {
  try {
    if (/style=/.test(draw({ type: name, children: schema.$defs[name].properties.children ? ["x"] : undefined })))
      inline.push(name);
  } catch {
    // a type that needs a parent or props is not part of this check
  }
}

console.log(
  JSON.stringify(
    {
      library: version,
      catalogTypes: Object.values(schema.$defs).filter((d) => d.properties?.type?.const).length,
      plainNodeImport: plain,
      importMs,
      page: {
        drawMs,
        bytes: pageHtml.length,
        h1: /<h1/.test(pageHtml),
        button: /<button/.test(pageHtml),
        script: /<script/.test(pageHtml),
        status: (pageHtml.match(/data-status="([^"]+)"/) ?? [])[1],
      },
      withoutScript: { tabs, accordion, collapsible },
      inlineStyleAttribute: inline,
    },
    null,
    2,
  ),
);
