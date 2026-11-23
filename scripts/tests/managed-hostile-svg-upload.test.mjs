/**
 * DG-64 (managed threat model, step 2 "sanitized SVG uploads"; acceptance "hostile SVG fails
 * safely"): a hostile-SVG corpus for the catalog image check.
 *
 * Every SVG picture uploaded to the catalog (`POST /api/catalog/image` and the explorer's
 * "Upload icon…", `server/managed/catalog-services.mjs`), as theme artwork
 * (`server/managed/theme-artwork-services.mjs`) or copied from a product's published icon into
 * the product catalog (`server/managed/product-catalog.mjs`) is checked by `parseImageUpload`,
 * which runs `svgProblem` on the text. Each hostile case below must be refused by both; every
 * `.svg` the repository ships as catalog or theme content must still pass.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  CatalogError,
  parseImageUpload,
  svgProblem,
} from "../../server/catalog-core.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const svg = (inner, attrs = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 8 8"${attrs}>${inner}</svg>`;

const dataUrl = (text) =>
  `data:image/svg+xml;base64,${Buffer.from(text, "utf8").toString("base64")}`;

/** The upload's refusal message, or null when it is accepted. */
function uploadProblem(text) {
  try {
    parseImageUpload({ name: "probe", data: dataUrl(text) });
    return null;
  } catch (error) {
    assert.ok(error instanceof CatalogError, String(error));
    assert.equal(error.status, 400);
    return error.message;
  }
}

const B64_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
).toString("base64");
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** The ways `javascript:` is spelled so that a plain text match misses it. */
const JAVASCRIPT = {
  plain: "javascript:alert(1)",
  "mixed case": "JaVaScRiPt:alert(1)",
  "decimal reference": "&#106;avascript:alert(1)",
  "decimal reference, leading zeros": "&#0000106;avascript:alert(1)",
  "decimal reference without ;": "&#106avascript:alert(1)",
  "hex reference": "&#x6A;avascript:alert(1)",
  "hex reference, upper X": "&#X6a;avascript:alert(1)",
  "hex reference, leading zeros": "&#x00006a;avascript:alert(1)",
  "hex reference mid-word": "jav&#x61;script:alert(1)",
  "hex reference without ;": "jav&#x61script:alert(1)",
  "encoded colon": "javascript&#58;alert(1)",
  "named colon": "javascript&colon;alert(1)",
  "tab reference": "java&#x09;script:alert(1)",
  "newline reference": "java&#10;script:alert(1)",
  "literal tab": "java\tscript:alert(1)",
  "literal newline": "java\nscript:alert(1)",
  "leading space": " &#x20;javascript:alert(1)",
  "leading control": "&#x01;javascript:alert(1)",
};

const LINKS = {
  "a href": (url) => svg(`<a href="${url}"><rect width="8" height="8"/></a>`),
  "a xlink:href": (url) =>
    svg(`<a xlink:href="${url}"><rect width="8" height="8"/></a>`),
  "use href": (url) => svg(`<use href="${url}"/>`),
  "use xlink:href": (url) => svg(`<use xlink:href="${url}"/>`),
  "image href": (url) => svg(`<image href="${url}" width="8" height="8"/>`),
  "image xlink:href": (url) =>
    svg(`<image xlink:href="${url}" width="8" height="8"/>`),
  "feImage href": (url) =>
    svg(
      `<filter id="f"><feImage href="${url}"/></filter><rect filter="url(#f)" width="8" height="8"/>`,
    ),
};

/** [case name, SVG text]: each must be refused. */
const HOSTILE = [
  // Scripts.
  ["script element", svg("<script>alert(1)</script>")],
  ["script element, upper case", svg("<SCRIPT>alert(1)</SCRIPT>")],
  ["script element, newline before >", svg("<script\n>alert(1)</script>")],
  [
    "script element, namespace prefix",
    svg('<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script>'),
  ],
  [
    "script element, data: source",
    svg('<script href="data:text/javascript,alert(1)"/>'),
  ],
  [
    "handler element (SVG Tiny)",
    svg('<handler type="application/ecmascript">alert(1)</handler>'),
  ],
  ["CDATA script", svg("<script><![CDATA[alert(1)]]></script>")],

  // Event handlers, every case variant and separator.
  ...["onload", "ONLOAD", "OnLoad", "oNlOaD", "onclick", "onmouseover"].map(
    (name) => [`root ${name}`, svg("", ` ${name}="alert(1)"`)],
  ),
  ...[
    ["space", " "],
    ["newline", "\n"],
    ["tab", "\t"],
    ["carriage return", "\r"],
  ].map(([label, sep]) => [
    `rect onclick after a ${label}`,
    svg(`<rect${sep}onclick="alert(1)" width="8" height="8"/>`),
  ]),
  [
    "handler with spaces around =",
    svg('<rect onclick = "alert(1)" width="8" height="8"/>'),
  ],
  [
    "handler with single quotes",
    svg("<rect onclick='alert(1)' width='8' height='8'/>"),
  ],
  [
    "handler with namespace prefix",
    svg(
      '<rect xmlns:x="http://www.w3.org/2000/svg" x:onclick="alert(1)" width="8" height="8"/>',
    ),
  ],
  [
    "animation onbegin",
    svg('<animate onbegin="alert(1)" attributeName="x" dur="1s"/>'),
  ],
  [
    "set onend",
    svg('<set onend="alert(1)" attributeName="x" to="1" dur="1s"/>'),
  ],

  // javascript: in every link attribute and spelling.
  ...Object.entries(LINKS).flatMap(([where, make]) =>
    Object.entries(JAVASCRIPT).map(([spelling, url]) => [
      `javascript: in ${where}, ${spelling}`,
      make(url),
    ]),
  ),

  // Animations that write a link or an event handler.
  [
    "animate href values javascript:",
    svg(
      '<a href="#r"><animate attributeName="href" values="javascript:alert(1)" dur="1s"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  ...Object.entries(JAVASCRIPT).map(([spelling, url]) => [
    `set xlink:href to javascript:, ${spelling}`,
    svg(
      `<a xlink:href="#r"><set attributeName="xlink:href" to="${url}"/><rect id="r" width="8" height="8"/></a>`,
    ),
  ]),
  [
    "animate href values, encoded",
    svg(
      '<a href="#r"><animate attributeName="href" values="#r;&#106;avascript:alert(1)" dur="1s"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  [
    "animate href from/to",
    svg(
      '<a href="#r"><animate attributeName="href" from="#r" to="jav&#x61;script:alert(1)" dur="1s"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  [
    "set href to an external page",
    svg(
      '<a href="#r"><set attributeName="href" to="https://evil.example/"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  [
    "set href to a local fragment (still a link animation)",
    svg(
      '<a href="#r"><set attributeName="href" to="#r"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  [
    "animate attributeName encoded href",
    svg(
      '<a href="#r"><animate attributeName="&#104;ref" values="javascript:alert(1)" dur="1s"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  [
    "animate attributeName HREF with spaces",
    svg(
      '<a href="#r"><animate attributeName=" HREF " values="https://evil.example/" dur="1s"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  [
    "animateTransform attributeName href",
    svg(
      '<a href="#r"><animateTransform attributeName="href" values="https://evil.example/" dur="1s"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  [
    "animateMotion attributeName xlink:href",
    svg(
      '<a href="#r"><animateMotion attributeName="xlink:href" values="https://evil.example/" dur="1s"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],
  [
    "set attributeName onclick",
    svg(
      '<rect width="8" height="8"><set attributeName="onclick" to="alert(1)"/></rect>',
    ),
  ],
  [
    "animate attributeName ONMOUSEOVER",
    svg(
      '<rect width="8" height="8"><animate attributeName="ONMOUSEOVER" values="alert(1)" dur="1s"/></rect>',
    ),
  ],
  [
    "animation with a namespace prefix",
    svg(
      '<a href="#r"><s:set xmlns:s="http://www.w3.org/2000/svg" attributeName="href" to="https://evil.example/"/><rect id="r" width="8" height="8"/></a>',
    ),
  ],

  // Other documents.
  [
    "foreignObject",
    svg(
      '<foreignObject width="8" height="8"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>',
    ),
  ],
  [
    "foreignObject, upper case",
    svg('<FOREIGNOBJECT width="8" height="8"></FOREIGNOBJECT>'),
  ],
  [
    "foreignObject, namespace prefix",
    svg(
      '<s:foreignObject xmlns:s="http://www.w3.org/2000/svg" width="8" height="8"/>',
    ),
  ],
  ["iframe", svg('<iframe src="https://evil.example/"/>')],
  ["embed", svg('<embed src="https://evil.example/"/>')],
  ["object", svg('<object data="https://evil.example/"/>')],

  // DOCTYPE and entity declarations.
  [
    "DOCTYPE with an entity",
    `<!DOCTYPE svg [<!ENTITY x "javascript:alert(1)">]>${svg('<a href="&x;"><rect width="8" height="8"/></a>')}`,
  ],
  [
    "DOCTYPE with an external entity",
    `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${svg("<text>&x;</text>")}`,
  ],
  [
    "DOCTYPE with an ATTLIST default handler",
    `<!DOCTYPE svg [<!ATTLIST svg onload CDATA "alert(1)">]>${svg("")}`,
  ],
  [
    "DOCTYPE with an external DTD",
    `<!DOCTYPE svg SYSTEM "https://evil.example/x.dtd">${svg("")}`,
  ],
  [
    "DOCTYPE with a foreign public DTD",
    `<!DOCTYPE svg PUBLIC "-//EVIL//DTD X//EN" "https://evil.example/x.dtd">${svg("")}`,
  ],
  [
    "DOCTYPE in lower case with a subset",
    `<!doctype svg [<!entity x "y">]>${svg("")}`,
  ],
  ["ENTITY declaration in the body", svg('<!ENTITY x "y">')],
  ["undeclared named reference", svg("<text>&nbsp;</text>")],

  // External links.
  ...Object.entries(LINKS).flatMap(([where, make]) =>
    [
      ["https", "https://evil.example/a.svg#a"],
      ["http", "http://evil.example/a.svg#a"],
      ["protocol-relative", "//evil.example/a.svg#a"],
      ["relative path", "other.svg#a"],
      ["file", "file:///etc/passwd"],
      ["encoded https", "&#104;ttps://evil.example/a.svg#a"],
    ].map(([kind, url]) => [`${kind} in ${where}`, make(url)]),
  ),
  [
    "xml:base",
    svg(
      '<a xml:base="https://evil.example/" href="#r"><rect id="r" width="8" height="8"/></a>',
    ),
  ],

  // data: other than raster images.
  ...Object.entries(LINKS).flatMap(([where, make]) =>
    [
      ["data:image/svg+xml base64", `data:image/svg+xml;base64,${B64_SVG}`],
      [
        "data:image/svg+xml text",
        "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20onload%3D%22alert(1)%22%2F%3E",
      ],
      ["DATA:IMAGE/SVG+XML", `DATA:IMAGE/SVG+XML;base64,${B64_SVG}`],
      ["data:text/html", "data:text/html,%3Cscript%3Ealert(1)%3C/script%3E"],
      ["encoded data:text/html", "data&#58;text/html,x"],
      ["data:application/xml", "data:application/xml,x"],
      ["data: with leading tab", "&#9;data:image/svg+xml,x"],
    ].map(([kind, url]) => [`${kind} in ${where}`, make(url)]),
  ),

  // CSS.
  [
    "style element url(javascript:)",
    svg("<style>rect{fill:url(javascript:alert(1))}</style>"),
  ],
  [
    "style element @import url()",
    svg("<style>@import url(https://evil.example/x.css);</style>"),
  ],
  [
    "style element @import string",
    svg('<style>@import "https://evil.example/x.css";</style>'),
  ],
  [
    "style element encoded @import",
    svg('<style>&#64;import "https://evil.example/x.css";</style>'),
  ],
  [
    "style element CDATA @import",
    svg("<style><![CDATA[@import url(https://evil.example/x.css);]]></style>"),
  ],
  [
    "style element external url()",
    svg("<style>rect{fill:url(https://evil.example/a.png)}</style>"),
  ],
  [
    "style element encoded url()",
    svg("<style>rect{fill:u&#114;l(https://evil.example/a.png)}</style>"),
  ],
  [
    "style element data:image/svg+xml url()",
    svg(
      `<style>rect{fill:url("data:image/svg+xml;base64,${B64_SVG}")}</style>`,
    ),
  ],
  [
    "style element image-set()",
    svg('<style>rect{fill:image-set("https://evil.example/a.png" 1x)}</style>'),
  ],
  [
    "style element @font-face",
    svg(
      "<style>@font-face{font-family:x;src:url(https://evil.example/x.woff)}</style>",
    ),
  ],
  [
    "style element hex escape",
    svg("<style>rect{fill:u\\72l(https://evil.example/a.png)}</style>"),
  ],
  [
    "style element letter escape",
    svg("<style>rect{fill:u\\rl(https://evil.example/a.png)}</style>"),
  ],
  [
    "style attribute url(javascript:)",
    svg('<rect style="fill:url(javascript:alert(1))" width="8" height="8"/>'),
  ],
  [
    "style attribute @import",
    svg(
      '<rect style="@import url(https://evil.example/x.css)" width="8" height="8"/>',
    ),
  ],
  [
    "style attribute external url()",
    svg(
      '<rect style="fill:URL( \'https://evil.example/a.png\' )" width="8" height="8"/>',
    ),
  ],
  [
    "style attribute encoded url()",
    svg(
      '<rect style="fill:&#x75;rl(https://evil.example/a.png)" width="8" height="8"/>',
    ),
  ],
  [
    "style attribute data:text/html url()",
    svg('<rect style="fill:url(data:text/html,x)" width="8" height="8"/>'),
  ],
  [
    "style attribute letter escape",
    svg(
      '<rect style="fill:u\\rl(https://evil.example/a.png)" width="8" height="8"/>',
    ),
  ],
  [
    "presentation attribute external url()",
    svg(
      '<rect fill="url(https://evil.example/a.svg#g)" width="8" height="8"/>',
    ),
  ],

  // Processing instructions.
  [
    "xml-stylesheet before the root",
    `<?xml-stylesheet type="text/css" href="https://evil.example/x.css"?>${svg("")}`,
  ],
  [
    "xml-stylesheet after the declaration",
    `<?xml version="1.0"?><?xml-stylesheet type="text/css" href="#s"?>${svg("")}`,
  ],
  ["processing instruction in the body", svg("<?php echo 1; ?>")],
  ["second XML declaration", svg('<?xml version="1.0"?>')],
];

const E = 'xmlns:\u00e9="http://www.w3.org/2000/svg"';
/** Review round 1 (DG-64): names and sections that hid a tag from the start-tag scan. */
const HIDDEN = [
  [
    "image with a non-ASCII prefix, external href",
    svg(`<\u00e9:image ${E} href="https://evil.example/x.png"/>`),
  ],
  [
    "use with a non-ASCII prefix, external xlink:href",
    svg(`<\u00e9:use ${E} xlink:href="https://evil.example/x.svg#a"/>`),
  ],
  [
    "set with a non-ASCII prefix, attributeName href",
    svg(
      `<a href="#r"><\u00e9:set ${E} attributeName="href" to="https://evil.example/"/><rect id="r" width="8" height="8"/></a>`,
    ),
  ],
  [
    "use with a non-ASCII prefix, data:image/svg+xml",
    svg(`<\u00e9:use ${E} href="data:image/svg+xml;base64,${B64_SVG}"/>`),
  ],
  [
    "tag name starting with a digit",
    svg('<1:image href="https://evil.example/x.png"/>'),
  ],
  [
    "image hidden behind a comment opener in CDATA",
    svg(
      '<style><![CDATA[ /* <!-- */ ]]></style><image href="https://evil.example/x.png" width="8" height="8"/><!-- -->',
    ),
  ],
  [
    "set href hidden behind a comment opener in CDATA",
    svg(
      '<style><![CDATA[ /* <!-- */ ]]></style><a href="#r"><set attributeName="href" to="https://evil.example/"/><rect id="r" width="8" height="8"/></a><!-- -->',
    ),
  ],
  [
    "use data:image/svg+xml hidden behind a comment opener in CDATA",
    svg(
      `<style><![CDATA[ /* <!-- */ ]]></style><use href="data:image/svg+xml;base64,${B64_SVG}"/><!-- -->`,
    ),
  ],
  [
    "style url( split by a comment",
    svg("<style>rect{fill:u<!-- -->rl(https://evil.example/a.png)}</style>"),
  ],
  [
    "style url( split by CDATA",
    svg(
      "<style>rect{fill:u<![CDATA[rl(https://evil.example/a.png)]]>}</style>",
    ),
  ],
  [
    "style @import split by CDATA",
    svg('<style>@im<![CDATA[port "https://evil.example/x.css";]]></style>'),
  ],
  [
    "unclosed comment hiding the rest",
    svg("<!-- ") + '<image href="https://evil.example/x.png"/>',
  ],
];

const refused = (text) => {
  const problem = svgProblem(text);
  assert.equal(typeof problem, "string", `accepted: ${text}`);
  assert.match(problem, /^The (SVG|file)/);
  assert.equal(uploadProblem(text), problem);
};

test("hostile SVG corpus: every case is refused", async (t) => {
  for (const [name, text] of HOSTILE)
    await t.test(`hostile SVG is refused: ${name}`, () => refused(text));
});

test("hidden tags: non-ASCII names, CDATA and split style text are refused", async (t) => {
  for (const [name, text] of HIDDEN)
    await t.test(`hidden tag is refused: ${name}`, () => refused(text));
});

/** Ordinary icon markup that must keep passing. */
const ORDINARY = [
  ["plain shape", svg('<rect width="8" height="8"/>')],
  [
    "XML declaration and comments",
    `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Generator: tool -->\n${svg("<!-- a > b --><rect width='8' height='8'/>")}`,
  ],
  [
    "the W3C SVG 1.1 DOCTYPE",
    `<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n${svg('<rect width="8" height="8"/>')}`,
  ],
  [
    "the W3C SVG 1.0 DOCTYPE",
    `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.0//EN" "http://www.w3.org/TR/2001/REC-SVG-20010904/DTD/svg10.dtd">${svg('<rect width="8" height="8"/>')}`,
  ],
  [
    "style element, gradients, defs, fragment links",
    svg(
      '<defs><style>.a{fill:url(#g);stroke:#000}.b{opacity:.5}</style><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><symbol id="s"><path d="M0 0h8v8z"/></symbol></defs><use href="#s"/><use xlink:href="#s"/><rect class="a" fill="url(#g)" style="fill: url( \'#g\' )" width="8" height="8"/>',
    ),
  ],
  [
    "embedded raster images",
    svg(
      `<image href="data:image/png;base64,${PNG_B64}" width="8" height="8"/><image xlink:href="data:image/jpeg;base64,${PNG_B64}"/><image href="data:image/gif;base64,${PNG_B64}"/><image href="data:image/webp;base64,${PNG_B64}"/>`,
    ),
  ],
  [
    "metadata with external identifiers",
    svg(
      '<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cc="http://creativecommons.org/ns#"><cc:Work rdf:about=""><dc:type rdf:resource="http://purl.org/dc/dcmitype/StillImage"/></cc:Work></rdf:RDF></metadata><title>R&amp;D &lt;team&gt; &#169;</title>',
    ),
  ],
  [
    "a harmless animation",
    svg(
      '<rect width="8" height="8"><animate attributeName="opacity" values="0;1" dur="1s" repeatCount="indefinite"/><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="2s"/></rect>',
    ),
  ],
  [
    "the W3C DOCTYPE in single quotes",
    `<!DOCTYPE svg PUBLIC '-//W3C//DTD SVG 1.1//EN' 'http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd'>${svg('<rect width="8" height="8"/>')}`,
  ],
  [
    "editor attributes and text with backslashes",
    svg(
      '<rect xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" inkscape:export-filename="C:\\Users\\me\\icon.png" width="8" height="8"/><text>C:\\Program Files</text>',
    ),
  ],
  [
    "ampersands in comments and CDATA",
    svg(
      '<!-- Foo&Bar --><style><![CDATA[/* R&D: a<b */ .a{fill:red}]]></style><rect class="a" width="8" height="8"/>',
    ),
  ],
  [
    "text that names a scheme",
    svg(
      "<text>Learn JavaScript : basics</text><title>javascript: basics</title>",
    ),
  ],
];

test("ordinary icon markup passes", async (t) => {
  for (const [name, text] of ORDINARY)
    await t.test(`ordinary SVG passes: ${name}`, () => {
      assert.equal(svgProblem(text), null);
      assert.equal(uploadProblem(text), null);
    });
});

/** 512 KiB inputs shaped to make a backtracking or rescanning check slow. */
const PATHOLOGICAL = (() => {
  const size = 512 * 1024;
  const head = '<svg xmlns="http://www.w3.org/2000/svg">';
  const fill = (piece) =>
    head + piece.repeat(Math.floor((size - head.length) / piece.length));
  return {
    "nested url(#": fill("<style>") + "url(#".repeat(size / 5),
    "nested url(# in an attribute": `${head}<rect fill="${"url(#".repeat(size / 5)}"/>`,
    'unclosed url("': fill('url("'),
    "unclosed quotes in tags": fill('<a "'),
    "repeated DOCTYPE": "<!DOCTYPE".repeat(size / 9),
    "a long attribute name": `${head}<rect ${"a".repeat(size - 60)}`,
    "many attributes": `${head}<rect${' a="1"'.repeat(size / 6)}`,
    "many references": fill("&#106;"),
    "unclosed comments": head + "<!--".repeat(size / 4),
    "many ordinary shapes": `${fill('<rect x="1" y="2" fill="url(#g)"/>')}</svg>`,
    "a long tag name with no >": `${head}<${"a".repeat(size - head.length - 1)}`,
    "40 comments before a non-svg root": `${"<!-- -->".repeat(40)}<x/>`,
  };
})();

test("a 512 KiB nested url( input, and other slow shapes, are checked within 1 s", () => {
  for (const [name, text] of Object.entries(PATHOLOGICAL)) {
    const start = performance.now();
    svgProblem(text);
    const ms = performance.now() - start;
    assert.ok(ms < 1000, `${name} took ${Math.round(ms)} ms`);
  }
});

/** Every `.svg` the repository ships as catalog or theme content. */
function shippedSvgs() {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.toLowerCase().endsWith(".svg")) found.push(path);
    }
  };
  for (const dir of ["catalog", "public", "src/themes", "workspace/starters"])
    if (existsSync(join(ROOT, dir))) walk(join(ROOT, dir));
  return found.sort();
}

test("every SVG the repository ships passes the hardened check", () => {
  const files = shippedSvgs();
  assert.ok(files.length > 600, `only ${files.length} shipped SVGs found`);
  const refused = files
    .map((file) => [
      relative(ROOT, file),
      svgProblem(readFileSync(file, "utf8")),
    ])
    .filter(([, problem]) => problem !== null);
  assert.deepEqual(refused, []);
});
