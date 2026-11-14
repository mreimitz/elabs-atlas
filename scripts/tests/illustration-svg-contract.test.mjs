/**
 * DG-183: the shared SVG rules (`server/managed/svg-contract.mjs`) in figure mode, the drawing
 * inside an illustration file. Uploads keep the stricter upload rules
 * (`managed-asset-validation.test.mjs`); a figure may animate shapes, colours and transforms and
 * carry one restricted stylesheet, never script, external references or arbitrary CSS.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkSvgText,
  parseFigureStyle,
  serializeFigureStyle,
} from "../../server/managed/svg-contract.mjs";

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const figure = (body) => `<svg ${NS} viewBox="0 0 100 100">${body}</svg>`;
const check = (text) => checkSvgText(text, { figure: true });
const refused = (body, reason) => {
  const result = check(figure(body));
  assert.equal(result.ok, false, `expected a refusal for ${body}`);
  if (reason) assert.equal(result.reason, reason, body);
  return result;
};

test("a figure with SMIL, a stylesheet and motion markers is admitted, with its parts in order", () => {
  const result = check(
    figure(`
      <style type="text/css">
        @keyframes spin { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }
        [data-part=fan] { animation: spin 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; transform-box: fill-box; transform-origin: center }
        g #blade:hover { opacity: 0.5 }
      </style>
      <g data-part="fan"><rect id="blade" width="10" height="10" fill="var(--accent)"/></g>
      <path data-part="wire" data-motion="draw flow" d="M0 0 L100 100" stroke="var(--ink)"/>
      <circle data-part="led" data-motion="pulse" r="3" cx="50" cy="50">
        <animate attributeName="opacity" values="1;0.2;1" dur="1.5s" repeatCount="indefinite"/>
      </circle>
      <rect id="box" width="5" height="5">
        <animateTransform attributeName="transform" type="rotate" from="0" to="90" dur="1s" begin="blade.click" fill="freeze"/>
      </rect>
      <path id="route" d="M0 0 H50"/>
      <circle r="2"><animateMotion dur="3s" repeatCount="indefinite"><mpath href="#route"/></animateMotion></circle>
    `),
  );
  assert.deepEqual(result, { ok: true, parts: ["fan", "wire", "led"] });
});

test("upload mode still refuses animation and stylesheets", () => {
  for (const body of [
    '<rect><animate attributeName="x" to="5" dur="1s"/></rect>',
    "<style>rect { opacity: 0.5 }</style>",
  ]) {
    const result = checkSvgText(figure(body));
    assert.equal(result.ok, false, body);
  }
});

test("animation that could run script, navigate or reach outside is refused", () => {
  refused('<rect><set attributeName="x" to="5"/></rect>', "svg-element");
  refused(
    '<a><animate attributeName="href" to="javascript:alert(1)"/></a>',
    undefined,
  );
  refused(
    '<rect><animate attributeName="href" to="#x" dur="1s"/></rect>',
    "svg-animation",
  );
  refused(
    '<rect><animate attributeName="onclick" to="x" dur="1s"/></rect>',
    undefined,
  );
  refused(
    '<rect><animate attributeName="style" to="x" dur="1s"/></rect>',
    "svg-animation",
  );
  refused(
    '<rect><animate attributeName="fill" to="url(https://evil.example/x)" dur="1s"/></rect>',
    "svg-external-reference",
  );
  refused(
    '<rect><animate attributeName="fill" values="red;url(data:x)" dur="1s"/></rect>',
    undefined,
  );
  refused(
    '<rect><animateTransform attributeName="opacity" type="rotate" to="1" dur="1s"/></rect>',
    "svg-animation",
  );
  refused(
    '<rect><animate attributeName="x" type="rotate" to="1" dur="1s"/></rect>',
    "svg-animation",
  );
  refused(
    '<rect><animate attributeName="x" to="1" dur="1s" fill="red"/></rect>',
    "svg-animation",
  );
  refused(
    '<rect><animate attributeName="x" to="1" dur="1s" onbegin="alert(1)"/></rect>',
    "svg-event-handler",
  );
});

test("animation attributes belong to animation elements, and mpath to animateMotion", () => {
  refused('<rect dur="1s"/>', "svg-attribute");
  refused('<rect attributeName="x"/>', "svg-attribute");
  refused('<g><mpath href="#a"/></g>', undefined);
  refused(
    '<path id="p" d="M0 0"/><circle><animateMotion dur="1s"><rect/></animateMotion></circle>',
    undefined,
  );
  refused(
    '<circle><animateMotion dur="1s"><mpath href="https://evil.example/#p"/></animateMotion></circle>',
    undefined,
  );
});

test("a stylesheet holds only keyframes and scoped rules over drawing properties", () => {
  for (const sheet of [
    "@import url(https://evil.example/x.css);",
    "@font-face { font-family: x }",
    "@media print { rect { opacity: 0 } }",
    "body { opacity: 0 }",
    "svg { opacity: 0 }",
    "* { opacity: 0 }",
    "rect > g { opacity: 0 }",
    "rect + g { opacity: 0 }",
    "rect ~ g { opacity: 0 }",
    ".x { opacity: 0 }",
    "rect::before { content: 'x' }",
    "rect { content: 'x' }",
    "rect { background: url(#a) }",
    "rect { fill: url(#a) }",
    "rect { behavior: x }",
    "rect { position: fixed }",
    "rect { opacity: 0 !important }",
    "rect { opacity: 0 } /* hidden */",
    "rect { animation: missing 1s }",
    "rect { animation-name: missing }",
    "rect { fill: expression(alert(1)) }",
    "rect { fill: var(--secret) }",
    "rect { opacity: 0 ",
    "rect { opacity: 0 } }",
    "[data-role=x] { opacity: 0 }",
    "[onclick] { opacity: 0 }",
    'rect { fill: "x" }',
    "rect { fill: \\72 ed }",
  ])
    refused(`<style>${sheet}</style>`, "svg-style");
});

test("a stylesheet is plain text: no child elements, comments or foreign type", () => {
  refused("<style><rect/></style>", "svg-style");
  refused("<style><!-- x --></style>", "svg-style");
  refused(
    '<style type="text/javascript">rect { opacity: 0 }</style>',
    undefined,
  );
  refused('<style media="print">rect { opacity: 0 }</style>', undefined);
});

test("motion markers take only the three motions", () => {
  for (const value of ["draw", "flow", "pulse", "draw flow pulse"])
    assert.equal(
      check(figure(`<path data-motion="${value}" d="M0 0"/>`)).ok,
      true,
      value,
    );
  for (const value of [
    "spin",
    "draw  flow",
    " draw",
    "draw flow pulse draw",
    "",
  ])
    refused(`<path data-motion="${value}" d="M0 0"/>`, "svg-value");
});

test("a refusal says where the check stopped", () => {
  const text = figure("<rect/>\n<script>alert(1)</script>");
  const result = check(text);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "svg-element");
  assert.equal(text.slice(result.offset, result.offset + 7), "<script");
  assert.match(result.message, /not allowed/);
});

test("a figure is bounded by size", () => {
  const big = figure(`<path d="M0 0${" L1 1".repeat(60_000)}"/>`);
  assert.equal(check(big).reason, "svg-too-large");
});

test("the stylesheet Atlas emits is scoped, renamed and off under reduced motion", () => {
  const parsed = parseFigureStyle(
    "@keyframes spin { to { transform: rotate(1turn) } } #blade, [data-part=fan] { animation: spin 2s infinite }",
  );
  assert.equal(parsed.ok, true);
  const css = serializeFigureStyle(parsed.sheet, "ill1-");
  assert.match(
    css,
    /^@media screen and \(prefers-reduced-motion: no-preference\) \{/,
  );
  assert.match(
    css,
    /svg\[data-atlas-scope="ill1-"\]:not\(\[data-motion-off\]\) #ill1-blade, svg\[data-atlas-scope="ill1-"\]:not\(\[data-motion-off\]\) \[data-part="fan"\]/,
  );
  assert.match(css, /animation: ill1-spin 2s infinite;/);
  assert.match(
    css,
    /@keyframes ill1-spin \{ to \{ transform: rotate\(1turn\); \} \}/,
  );
  assert.throws(
    () => serializeFigureStyle(parsed.sheet, '"] body {'),
    RangeError,
  );
});
