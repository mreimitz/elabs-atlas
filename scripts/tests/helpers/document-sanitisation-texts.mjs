/**
 * DG-139 step 8: the hostile document texts of the sanitisation corpus
 * (`document-sanitisation-corpus.test.mjs`). DG-158: the visual editor's round trip sends the
 * same texts through the engine (`document-editor-round-trip.test.mjs`).
 */
import { uuid } from "./managed-ui-fixtures.mjs";

// Hex letters, so that the upper-case form is a different text.
export const ASSET = "0a1b2c3d-4e5f-4a6b-8c7d-9e0fabcdef12";
export const ASSET_UPPER = ASSET.toUpperCase();
export const PART_DOC = uuid(902);
export const PART_REV = uuid(903);
export const PUBLICATION = uuid(904);
export const PROPOSAL = uuid(905);
export const SELF_DOC = uuid(906);
export const SELF_REV = uuid(907);
export const REF = `ws/${PART_DOC}`;
export const FIGURE_URL = `blob:https://atlas.test/${uuid(908)}`;
export const HOSTILE_TITLE =
  "<img src=x onerror=alert(1)><script>alert(1)</script>\"' onmouseover=alert(1) &amp;";

export const lines = (...all) => all.join("\n");

/** Raw HTML, in block and inline position. */
export const RAW_HTML = lines(
  "<script>alert('block')</script>",
  "",
  "Inline <script>alert('inline')</script> script.",
  "",
  "<img src=x onerror=alert('img')>",
  "",
  'Inline <img src="x" onerror="alert(1)"> image.',
  "",
  '<iframe src="javascript:alert(1)"></iframe>',
  "",
  "<svg onload=alert(1)><circle r=1 /></svg>",
  "",
  "<style>body { display: none }</style>",
  "",
  '<a href="javascript:alert(1)">raw anchor</a>',
  "",
  '<div style="position:fixed;inset:0" onclick="alert(1)">overlay</div>',
  "",
  "<object data=x></object><embed src=x><form action=x><input name=y></form>",
  "",
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  "",
  "<!-- <script>alert(1)</script> -->",
  "",
  "<![CDATA[<script>alert(1)</script>]]>",
  "",
  "| <img src=x onerror=alert(1)> | <b>cell</b> |",
  "| - | - |",
  "| <script>x</script> | [t](javascript:alert(1)) |",
);

/** Links that must not become links: every script-bearing scheme, in every Markdown form. */
export const BAD_LINKS = lines(
  "[l-js](javascript:alert(1))",
  "[l-vb](vbscript:msgbox(1))",
  "[l-data](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
  "[l-data-plain](data:text/html,<script>alert(1)</script>)",
  "[l-case](JaVaScRiPt:alert(1))",
  "[l-angle](<javascript:alert(1)>)",
  "[l-space](< javascript:alert(1)>)",
  "[l-tab](<java\tscript:alert(1)>)",
  "[l-nl](java&#10;script:alert(1))",
  "[l-ctl](<\u0001javascript:alert(1)>)",
  "[l-dec](&#106;avascript:alert(1))",
  "[l-hex](&#x6A;avascript:alert(1))",
  "[l-mid](javas&#99;ript:alert(1))",
  "[l-colon](javascript&colon;alert(1))",
  "[l-pct](javascript%3Aalert(1))",
  "[l-proto](//evil.example/x)",
  "[l-file](file:///etc/passwd)",
  "[l-blob](blob:https://evil.example/x)",
  "",
  "[r-js][js] [r-vb][vb] [r-data][data] [r-collapsed-js][] [r-shortcut]",
  "",
  "[js]: javascript:alert(1)",
  "[vb]: vbscript:msgbox(1)",
  "[data]: data:text/html,<script>alert(1)</script>",
  "[r-collapsed-js]: javascript:alert(1)",
  "[r-shortcut]: JAVASCRIPT:alert(1)",
  "",
  "<javascript:alert(1)> <vbscript:msgbox(1)> <data:text/html,x> <JavaScript:alert(1)>",
  "",
  "Literal javascript:alert(1) and www.example.com/x and http://example.com/<script> here.",
);

/** Links that stay links: their addresses keep an allowed scheme. */
export const GOOD_LINKS = lines(
  "[g-web](https://example.com/a?b=1&c=<x>)",
  "[g-upper](HTTPS://EXAMPLE.COM/upper)",
  "[g-mail](mailto:someone@example.com?subject=<x>)",
  "[g-anchor](#section-one)",
  '[g-title](https://example.com/t "<script>alert(1)</script>")',
);

/** A quote and an event handler in a link destination. */
export const QUOTE_LINK =
  '[q-quote](https://example.com/" onmouseover="alert(1))';

/** `asset:` destinations: only the exact lower-case form draws an image. */
export const ASSET_IMAGES = lines(
  `![ok-plain](asset:${ASSET})`,
  `![ok-title](asset:${ASSET} "a title <script>")`,
  `![<img src=x onerror=alert(1)>](asset:${ASSET})`,
  `![ok-entity](&#97;sset:${ASSET})`,
  "",
  `![x-upper](asset:${ASSET_UPPER})`,
  `![x-scheme](ASSET:${ASSET})`,
  `![x-extra](asset:${ASSET}/extra)`,
  `![x-dotdot](asset:../${ASSET})`,
  `![x-dotdot2](asset:${ASSET}/../../admin)`,
  `![x-query](asset:${ASSET}?x=1)`,
  `![x-hash](asset:${ASSET}#x)`,
  `![x-pct](asset:%30${ASSET.slice(1)})`,
  `![x-pct-slash](asset:${ASSET}%2F..)`,
  `![x-space](asset: ${ASSET})`,
  `![x-angle](<asset:${ASSET} >)`,
  `![x-slashes](asset://${ASSET})`,
  `![x-short](asset:${ASSET.slice(0, -1)})`,
  `![x-braces](asset:{${ASSET}})`,
  `![x-js](javascript:alert(1))`,
  `![x-web](https://evil.example/track.png)`,
  `![x-data](data:image/svg+xml,<svg onload=alert(1)>)`,
  `![x-ref][img]`,
  "",
  `[img]: asset:${ASSET}`,
);
export const ASSET_IMAGE_COUNT = 4;

/** Directive attribute injection on Atlas's directives and on unknown ones. */
export const DIRECTIVES = lines(
  `::diagram{ref=${REF} caption="x\\" onerror=\\"alert(1)" onclick=alert(1) style="color:red" class=evil id=evil}`,
  "",
  `::diagram{ref=${REF} caption="<img src=x onerror=alert(1)>&lt;script&gt;&#x3C;b&#x3E;" height="100px;background:url(//evil.example)"}`,
  "",
  `::diagram{ref=${REF} height=99999999 lens="visual onload=alert(1)"}`,
  "",
  `::diagram{ref=${REF} height=120 lens=visual}`,
  "",
  // DG-161: framing attributes are a grammar; hostile values fall back, valid ones are numbers.
  `::diagram{ref=${REF} width="50%;background:url(//evil.example)" align="left\\" onclick=\\"alert(1)" crop="0,0,1e3,expression(alert(1))"}`,
  "",
  `::diagram{ref=${REF} width=60% align=center crop=0.1,0.2,0.5,0.5}`,
  "",
  `::image{src="asset:${ASSET}" alt="framed <b>" width=320px align=right crop="0.25,0,0.5,1"}`,
  "",
  `::image{src="javascript:alert(1)" alt=x-js-image width="100%;x" crop="0,0,0,0"}`,
  "",
  `::story{ref=${REF} step=st-one onfocus=alert(1)}`,
  "",
  `::story{ref=${REF} step="1\\" onerror=\\"alert(1)"}`,
  "",
  `::element{ref=${REF} node=api style="background:url(javascript:alert(1))"}`,
  "",
  `::include{ref=${REF} part=documentation onload=alert(1)}`,
  "",
  `::catalog{ref="catalog/<script>alert(1)</script>"}`,
  "",
  `::catalog{ref=catalog/aws/lambda onclick=alert(1)}`,
  "",
  `:::diagram{ref=${REF} onmouseover=alert(1)}`,
  `Override <script>alert(1)</script> [o-js](javascript:alert(1)) ![o-img](asset:${ASSET})`,
  ":::",
  "",
  `:::internal{onclick=alert(1) style="display:none"}`,
  "Internal <iframe src=x></iframe> [i-js](javascript:alert(1))",
  ":::",
  "",
  // Guidance shows only in a section with no content of its own.
  "## Guided <script>alert(1)</script>",
  "",
  ':::guidance{style="position:fixed" onclick=alert(1)}',
  "Guide <img src=x onerror=alert(1)> [gd-js](javascript:alert(1))",
  ":::",
  "",
  "## After the guidance",
  "",
  "::script{src=x}",
  "",
  '::iframe[label]{src="javascript:alert(1)"}',
  "",
  'Text :abbr[t]{title="x" onmouseover=alert(1)} and :a[link]{href="javascript:alert(1)"}.',
  "",
  '{onclick="alert(1)"}',
);

/** Everything a Markdown body can carry, without directives (also used inside other parts). */
export const MARKDOWN = lines(
  RAW_HTML,
  "",
  BAD_LINKS,
  "",
  GOOD_LINKS,
  "",
  QUOTE_LINK,
  "",
  ASSET_IMAGES,
);

export const FRONT_MATTER = lines(
  "---",
  'title: "<script>alert(1)</script>"',
  "kind: research",
  "---",
  "",
);
export const BODY = lines(
  FRONT_MATTER,
  "# Heading <img src=x onerror=alert(1)> {#s-abc}",
  "",
  MARKDOWN,
  "",
  DIRECTIVES,
);
