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
import { Worker } from "node:worker_threads";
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

const XHTML = 'xmlns="http://www.w3.org/1999/xhtml"';
const H = 'xmlns:h="http://www.w3.org/1999/xhtml"';
const NO_HTML = "The SVG may not contain HTML elements.";
const ONLY_LOCAL =
  "The SVG may only link to its own elements or embedded images.";
const XML_REFS = "The SVG may only use XML character references.";
const NOT_WELL_FORMED = "The SVG is not well-formed.";
const HIDDEN_MARKUP =
  "The SVG may not hide markup in a comment or CDATA section.";
const EVIL_IMG = "<img src=https://evil.example/x.png>";
/**
 * DG-440 review gaps: [case name, SVG text, the exact refusal]. HTML elements that load or run
 * something, the XHTML namespace, HTML URL attributes on any element, and `&` names read by the
 * XML NameStartChar and NameChar rules. Each was accepted before DG-440.
 */
const HTML_AND_NAMES = [
  // HTML elements, with no namespace, the XHTML namespace, a prefix or upper case.
  ["img src", svg('<img src="https://evil.example/x.png"/>'), NO_HTML],
  [
    "img in the XHTML namespace",
    svg(`<img ${XHTML} src="https://evil.example/x.png"/>`),
    NO_HTML,
  ],
  [
    "h:img with an XHTML prefix",
    svg(`<h:img ${H} src="https://evil.example/x.png"/>`),
    NO_HTML,
  ],
  ["IMG upper case", svg('<IMG SRC="https://evil.example/x.png"/>'), NO_HTML],
  [
    "video poster",
    svg('<video poster="https://evil.example/x.png"/>'),
    NO_HTML,
  ],
  ["video src", svg('<video src="https://evil.example/x.mp4"/>'), NO_HTML],
  ["audio src", svg('<audio src="https://evil.example/x.mp3"/>'), NO_HTML],
  [
    "picture source srcset",
    svg(
      `<picture ${XHTML}><source srcset="https://evil.example/x.png 1x"/></picture>`,
    ),
    NO_HTML,
  ],
  [
    "source srcset",
    svg('<source srcset="https://evil.example/x.png"/>'),
    NO_HTML,
  ],
  ["track src", svg('<track src="https://evil.example/x.vtt"/>'), NO_HTML],
  [
    "form action",
    svg('<form action="https://evil.example/"><input name="q"/></form>'),
    NO_HTML,
  ],
  [
    "input type=image src",
    svg('<input type="image" src="https://evil.example/x.png"/>'),
    NO_HTML,
  ],
  [
    "button formaction",
    svg('<button formaction="https://evil.example/">x</button>'),
    NO_HTML,
  ],
  [
    "meta refresh",
    svg('<meta http-equiv="refresh" content="0;url=https://evil.example/"/>'),
    NO_HTML,
  ],
  [
    "link stylesheet to a fragment",
    svg('<link rel="stylesheet" href="#s"/>'),
    NO_HTML,
  ],
  ["base element", svg('<base target="_top"/>'), NO_HTML],

  // The XHTML namespace declared on a harmless element.
  ["XHTML default namespace on g", svg(`<g ${XHTML}/>`), NO_HTML],
  ["XHTML prefix on the root", svg("", ` ${H}`), NO_HTML],
  [
    "XHTML namespace, encoded",
    svg('<g xmlns="http://www.w3.org/1999/&#120;html"/>'),
    NO_HTML,
  ],

  // HTML URL attributes on any element, with any prefix or encoding.
  ["rect src", svg('<rect src="https://evil.example/x.png"/>'), ONLY_LOCAL],
  [
    "rect src, encoded",
    svg('<rect src="&#104;ttps://evil.example/x.png"/>'),
    ONLY_LOCAL,
  ],
  [
    "rect src, data:image/svg+xml",
    svg(`<rect src="data:image/svg+xml;base64,${B64_SVG}"/>`),
    ONLY_LOCAL,
  ],
  ["g data", svg('<g data="https://evil.example/x.svg"/>'), ONLY_LOCAL],
  ["g poster", svg('<g poster="https://evil.example/x.png"/>'), ONLY_LOCAL],
  [
    "a action",
    svg('<a href="#r" action="https://evil.example/"/>'),
    ONLY_LOCAL,
  ],
  ["g formaction", svg('<g formaction="https://evil.example/"/>'), ONLY_LOCAL],
  [
    "g background",
    svg('<g background="https://evil.example/x.png"/>'),
    ONLY_LOCAL,
  ],
  [
    "srcset, external second candidate",
    svg('<g srcset="#a 1x, https://evil.example/x.png 2x"/>'),
    ONLY_LOCAL,
  ],
  [
    "srcset, external after a descriptor comma",
    svg('<g srcset="#a 1x,https://evil.example/x.png"/>'),
    ONLY_LOCAL,
  ],
  [
    "srcset, external after trailing commas",
    svg('<g srcset="#a,,, https://evil.example/x.png"/>'),
    ONLY_LOCAL,
  ],
  [
    "srcset, data:image/svg+xml",
    svg(`<g srcset="data:image/svg+xml;base64,${B64_SVG} 1x"/>`),
    ONLY_LOCAL,
  ],
  [
    "imagesrcset",
    svg('<g imagesrcset="https://evil.example/x.png 1x"/>'),
    ONLY_LOCAL,
  ],
  ["a ping", svg('<a href="#r" ping="#r https://evil.example/"/>'), ONLY_LOCAL],
  // Review round 1 (DG-440): a comma inside parentheses continues HTML's descriptors and hid
  // the next candidate; a srcset with a parenthesis is refused.
  [
    "srcset, external after a comma in parentheses",
    svg('<g srcset="#a 1x (a,#b),https://evil.example/x.png 2x"/>'),
    ONLY_LOCAL,
  ],
  [
    "image srcset, external after a comma in parentheses",
    svg(
      '<image href="#a" srcset="#a 1x (a,#b),https://evil.example/x.png 2x"/>',
    ),
    ONLY_LOCAL,
  ],
  [
    "srcset, encoded parenthesis",
    svg('<g srcset="#a 1x &#40;a,#b),https://evil.example/x.png 2x"/>'),
    ONLY_LOCAL,
  ],
  [
    "a attributionsrc",
    svg('<a href="#r" attributionsrc="#r https://evil.example/"/>'),
    ONLY_LOCAL,
  ],
  [
    "prefixed img, unprefixed external src",
    svg('<x:img xmlns:x="urn:x" src="https://evil.example/x.png"/>'),
    ONLY_LOCAL,
  ],

  // DG-440 C2: comments and CDATA that an HTML parser, having left the SVG at `<p>`, ends
  // earlier than XML does, so the `<img>` after the early end is real markup there.
  [
    "comment closed by --!>",
    svg(`<p/><!-- --!>${EVIL_IMG} -->`),
    NOT_WELL_FORMED,
  ],
  ["comment holding --", svg("<!-- a -- b --><rect/>"), NOT_WELL_FORMED],
  [
    "comment holding -- before the root",
    `<!-- Generator: x -- y -->${svg("")}`,
    NOT_WELL_FORMED,
  ],
  [
    "abrupt empty comment <!-->",
    svg(`<p/><!-->${EVIL_IMG} -->`),
    HIDDEN_MARKUP,
  ],
  [
    "abrupt empty comment <!--->",
    svg(`<p/><!--->${EVIL_IMG} -->`),
    HIDDEN_MARKUP,
  ],
  [
    "comment hiding the end of a title",
    svg(`<p/><title><!-- </title>${EVIL_IMG} --></title>`),
    HIDDEN_MARKUP,
  ],
  [
    "comment hiding the end of a style",
    svg(`<p/><style><!-- </STYLE>${EVIL_IMG} --></style>`),
    HIDDEN_MARKUP,
  ],
  [
    "CDATA holding markup outside style",
    svg(`<p/><![CDATA[>${EVIL_IMG}]]>`),
    HIDDEN_MARKUP,
  ],
  [
    "CDATA holding markup in text",
    svg(`<p/><text><![CDATA[a >${EVIL_IMG}]]></text>`),
    HIDDEN_MARKUP,
  ],
  [
    "CDATA holding markup in a prefixed style",
    svg(`<p/><x:style xmlns:x="urn:x"><![CDATA[>${EVIL_IMG}]]></x:style>`),
    HIDDEN_MARKUP,
  ],
  [
    "CDATA hiding the end of a style",
    svg(`<p/><style><![CDATA[</style>${EVIL_IMG}]]></style>`),
    HIDDEN_MARKUP,
  ],
  // DG-440 C2 review: inside `<select>` under the older HTML parse rules (parse5 7.3) a
  // `<style>` is not raw text, so its CDATA is a bogus comment ending at the first `>`. Any `<`
  // in CDATA is refused, style included.
  [
    "CDATA in a style inside select, after a breakout",
    svg(
      "<p/><select><style><![CDATA[><input type=image src=https://evil.example/x.png>]]></style></select>",
    ),
    HIDDEN_MARKUP,
  ],
  [
    "CDATA in a style inside select, inside desc",
    svg(
      "<desc><select><style><![CDATA[><input type=image src=https://evil.example/x.png>]]></style></select></desc>",
    ),
    HIDDEN_MARKUP,
  ],
  [
    "CDATA style holding a<b (an HTML b tag)",
    svg(
      '<!-- Foo&Bar --><style><![CDATA[/* R&D: a<b */ .a{fill:red}]]></style><rect class="a" width="8" height="8"/>',
    ),
    HIDDEN_MARKUP,
  ],

  // `&` names by the XML NameStartChar and NameChar rules, in text and in attribute values.
  ["non-ASCII name in text", svg("<text>&\u00e9;</text>"), XML_REFS],
  ["underscore name in text", svg("<text>&_x;</text>"), XML_REFS],
  ["colon name in text", svg("<text>&:x;</text>"), XML_REFS],
  ["name above the BMP in text", svg("<text>&\u{10000}x;</text>"), XML_REFS],
  ["name starting with a digit", svg("<text>&1x;</text>"), XML_REFS],
  ["name starting with -", svg("<text>&-x;</text>"), XML_REFS],
  ["name starting with .", svg("<text>&.x;</text>"), XML_REFS],
  ["non-ASCII name in an attribute", svg('<g class="&\u00e9;"/>'), XML_REFS],
  ["underscore name in an attribute", svg('<g class="&_x;"/>'), XML_REFS],
  [
    "non-ASCII name in style text",
    svg("<style>.a{fill:red}&\u00e9;</style>"),
    XML_REFS,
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

test("HTML elements, URL attributes and XML names are refused with their reason", async (t) => {
  for (const [name, text, problem] of HTML_AND_NAMES)
    await t.test(`refused: ${name}`, () => {
      assert.equal(
        svgProblem(text),
        problem,
        `accepted or other reason: ${text}`,
      );
      assert.equal(uploadProblem(text), problem);
    });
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
      '<!-- Foo&Bar --><style><![CDATA[/* R&D: a>b */ .a{fill:red}]]></style><rect class="a" width="8" height="8"/>',
    ),
  ],
  [
    "an editor's data-name and a bare ampersand",
    svg(
      '<g data-name="Layer 1" id="layer-1"><rect width="8" height="8"/></g><text>Tom &amp; Jerry, R & D</text>',
    ),
  ],
  [
    "local URL attributes",
    svg(
      `<g src="#a" data="data:image/png;base64,${PNG_B64}" srcset="data:image/png;base64,${PNG_B64} 1x, #a 2x" id="a"/><a href="#a" ping=" #a  #a "/>`,
    ),
  ],
  // Review round 1 (DG-440): prefixed names are no HTML element or attribute to an HTML parser
  // and XHTML only through a refused namespace declaration; metadata uses them.
  [
    "Atlas's stamped download metadata (dc:source)",
    svg(
      '<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/"><rdf:Description><dc:title>Icon</dc:title><dc:source>https://atlas.example/d/doc-1</dc:source><dc:identifier>r1</dc:identifier><dc:description>v1</dc:description><dc:date>2026-11-23</dc:date><dc:rights>Uncontrolled copy</dc:rights></rdf:Description></rdf:RDF></metadata><rect width="8" height="8"/>',
    ),
  ],
  [
    "Inkscape work metadata (dc:source)",
    svg(
      '<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cc="http://creativecommons.org/ns#"><cc:Work rdf:about=""><dc:format>image/svg+xml</dc:format><dc:source>https://example.com/original.svg</dc:source></cc:Work></rdf:RDF></metadata>',
    ),
  ],
  [
    "Illustrator XMP (stEvt:action, photoshop:Source)",
    svg(
      '<metadata><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"><photoshop:Source>scan.tif</photoshop:Source><xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:instanceID="xmp.iid:1" stEvt:when="2026-11-23T10:00:00Z" stEvt:softwareAgent="Adobe Illustrator"/></rdf:Seq></xmpMM:History></rdf:Description></rdf:RDF></x:xmpmeta></metadata>',
    ),
  ],
  [
    "a namespace prefix named data",
    svg('<g xmlns:data="urn:x" data:kind="icon"/>'),
  ],
  // Moved from the refused cases: they encoded the over-broad any-prefix rule (DG-440 round 1).
  // The image check still refuses an unprefixed external `src`, so this copy carries none.
  ["img with a non-ASCII prefix", svg(`<\u00e9:img ${E} width="8"/>`)],
  [
    "rect x:src with a prefix",
    svg('<rect xmlns:x="urn:x" x:src="https://evil.example/x.png"/>'),
  ],
  // DG-440 C2: design tool exports, with generator comments and CDATA-wrapped style.
  [
    "Illustrator export with a generator comment",
    `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generator: Adobe Illustrator 29.6.1, SVG Export Plug-In . SVG Version: 9.03 Build 0)  -->\n<svg version="1.1" id="Layer_1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" viewBox="0 0 24 24" style="enable-background:new 0 0 24 24;" xml:space="preserve">\n<style type="text/css">\n\t.st0{fill:#FFFFFF;}\n</style>\n<path class="st0" d="M0 0h24v24H0z"/>\n</svg>\n`,
  ],
  [
    "Illustrator export with CDATA style",
    `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generator: Adobe Illustrator 24.0.2, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style type="text/css"><![CDATA[\n\t.st0{fill:#FFFFFF;}\n]]></style><path class="st0" d="M0 0h24v24H0z"/></svg>`,
  ],
  [
    "Inkscape export",
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<!-- Created with Inkscape (http://www.inkscape.org/) -->\n\n<svg width="24" height="24" viewBox="0 0 24 24" version="1.1" id="svg1" inkscape:version="1.3 (0e150ed6c4, 2023-07-21)" sodipodi:docname="icon.svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg">\n  <sodipodi:namedview id="namedview1" pagecolor="#ffffff" inkscape:zoom="1"/>\n  <defs id="defs1"/>\n  <g inkscape:label="Layer 1" inkscape:groupmode="layer" id="layer1"><rect style="fill:#000000;stroke-width:1" width="8" height="8"/></g>\n</svg>\n`,
  ],
  [
    "Sketch export",
    `<?xml version="1.0" encoding="UTF-8"?>\n<svg width="24px" height="24px" viewBox="0 0 24 24" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">\n    <!-- Generator: Sketch 64 (93537) - https://sketch.com -->\n    <title>icon</title>\n    <desc>Created with Sketch.</desc>\n    <g id="Page-1" stroke="none" fill="none" fill-rule="evenodd"><rect fill="#000" width="8" height="8"/></g>\n</svg>`,
  ],
  [
    "Figma export",
    `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">\n<g clip-path="url(#clip0_1_2)">\n<path d="M0 0h24v24H0z" fill="#000"/>\n</g>\n<defs>\n<clipPath id="clip0_1_2">\n<rect width="24" height="24" fill="white"/>\n</clipPath>\n</defs>\n</svg>\n`,
  ],
  [
    "CDATA style with child combinators, comments with > and an empty comment",
    svg(
      '<!-- a > b --><!----><!-- x ---><style type="text/css"><![CDATA[ svg > g .a{fill:red} g>path{stroke:#000} ]]></style><g><path class="a" d="M0 0h8"/></g>',
    ),
  ],
  ["CDATA text with > and no <", svg("<text><![CDATA[a > b && c]]></text>")],
  [
    "a bare xmlns on a child",
    svg(
      '<g xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8"/></g>',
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

/**
 * 512 KiB inputs shaped to make a backtracking or rescanning check slow: [input, the exact
 * result (refusal or null)].
 */
const PATHOLOGICAL = (() => {
  const size = 512 * 1024;
  const head = '<svg xmlns="http://www.w3.org/2000/svg">';
  const fill = (piece) =>
    head + piece.repeat(Math.floor((size - head.length) / piece.length));
  return {
    "nested url(#": [fill("<style>") + "url(#".repeat(size / 5), null],
    "nested url(# in an attribute": [
      `${head}<rect fill="${"url(#".repeat(size / 5)}"/>`,
      null,
    ],
    'unclosed url("': [fill('url("'), null],
    "unclosed quotes in tags": [fill('<a "'), NOT_WELL_FORMED],
    "repeated DOCTYPE": [
      "<!DOCTYPE".repeat(size / 9),
      "The SVG may only use the standard SVG DOCTYPE.",
    ],
    "a long attribute name": [
      `${head}<rect ${"a".repeat(size - 60)}`,
      NOT_WELL_FORMED,
    ],
    "many attributes": [
      `${head}<rect${' a="1"'.repeat(size / 6)}`,
      NOT_WELL_FORMED,
    ],
    "many references": [fill("&#106;"), null],
    "unclosed comments": [head + "<!--".repeat(size / 4), NOT_WELL_FORMED],
    "many ordinary shapes": [
      `${fill('<rect x="1" y="2" fill="url(#g)"/>')}</svg>`,
      null,
    ],
    "a long tag name with no >": [
      `${head}<${"a".repeat(size - head.length - 1)}`,
      NOT_WELL_FORMED,
    ],
    "40 comments before a non-svg root": [
      `${"<!-- -->".repeat(40)}<x/>`,
      "The file is not an SVG image.",
    ],
    // DG-440: the srcset, ping and XML name readers.
    "a long srcset of local candidates": [
      `${head}<g srcset="${"#a 1x,".repeat(size / 6 - 10)}"/></svg>`,
      null,
    ],
    "a srcset of commas": [
      `${head}<g srcset="#a${",".repeat(size - 80)} x"/></svg>`,
      ONLY_LOCAL,
    ],
    "a long ping list": [
      `${head}<a href="#a" ping="${"#a ".repeat(size / 3 - 30)}"/></svg>`,
      null,
    ],
    "a long non-ASCII reference name": [
      `${head}<text>&${"\u00e9".repeat(size - 80)};</text></svg>`,
      XML_REFS,
    ],
    "many ampersands before digits": [fill("&1"), XML_REFS],
    "many known references": [`${fill("&amp;")}</svg>`, null],
    // DG-440 C2: the comment and CDATA checks.
    "many comments": [`${fill("<!-- a > b -->")}</svg>`, null],
    "a long CDATA style": [
      `${head}<style><![CDATA[${"g > a{}".repeat(size / 7 - 20)}]]></style></svg>`,
      null,
    ],
    "a long comment of dashes": [
      `${head}<!--${"-".repeat(size - 60)}--></svg>`,
      NOT_WELL_FORMED,
    ],
  };
})();

// The worker that runs one slow case. A check that does not answer within the deadline is
// terminated and its case fails by name, so a catastrophic regression fails instead of hanging
// the run. The deadline only guards against a hang; the check's own time is still held to
// the 1 s bound below.
const SLOW_WORKER = new URL(
  "./managed-hostile-svg-worker.mjs",
  import.meta.url,
);
const WORKER_START_MS = 30_000;
const CHECK_DEADLINE_MS = 5_000;

/** `svgProblem(text)` run in a fresh worker: `{ problem, ms }`, or a rejection on a deadline. */
function checkInWorker(name, text) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(SLOW_WORKER, { stdout: true });
    worker.stdout.resume();
    let timer;
    const arm = (ms, what) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        worker.terminate();
        reject(new Error(`${name}: ${what} did not finish within ${ms} ms`));
      }, ms);
    };
    const settle = (fn, value) => {
      clearTimeout(timer);
      worker.terminate();
      fn(value);
    };
    arm(WORKER_START_MS, "the worker start");
    worker.on("message", (message) => {
      if (message === "ready") {
        arm(CHECK_DEADLINE_MS, "the check");
        worker.postMessage(text);
      } else settle(resolve, message);
    });
    worker.on("error", (error) => settle(reject, error));
    worker.on("exit", (code) =>
      settle(
        reject,
        new Error(`${name}: worker exited (${code}) without a result`),
      ),
    );
  });
}

test("a 512 KiB nested url( input, and other slow shapes, are checked within 1 s", async (t) => {
  for (const [name, [text, expected]] of Object.entries(PATHOLOGICAL))
    await t.test(`slow shape: ${name}`, async () => {
      const { problem, ms } = await checkInWorker(name, text);
      assert.equal(problem, expected, `${name}: unexpected result`);
      assert.ok(ms < 1000, `${name} took ${Math.round(ms)} ms`);
    });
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
