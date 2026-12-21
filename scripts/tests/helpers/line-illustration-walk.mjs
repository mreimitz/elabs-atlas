/**
 * DG-471 milestone 7: the one browser proof of the line look profile (`atlas-line/1`). The three
 * line fixtures of the illustration skill (`line-compute-store`, an accent line hero; `line-crate`,
 * a dark line hero; `line-gauge`, a solid accent hero) and one existing shaded fixture
 * (`data-warehouse`, no profile of its own) are uploaded into a document's Media, as a paste files
 * them, and then read on every surface that shows an illustration asset:
 *
 * 1. the canvas: an architecture diagram whose four nodes draw the assets (`art: ws/<id>`);
 * 2. the document: the four assets linked from its text, drawn inline in the preview, light and dark;
 * 3. the print capture: the document's PDF export (the print dialog stubbed) under print media, in
 *    the plain design: a line figure's accent is the darker line print accent, at least 4.5:1 on
 *    the paper, while the shaded figure on the same paper keeps the theme's `--primary`;
 * 4. the published viewer: each fixture saved as an illustration diagram (its own SVG), drawn on
 *    the canvas and in Export > Interactive HTML opened as a file, with the same colours (the
 *    offline viewer cannot fetch a workspace asset, so a `ws/` node draws its icon there);
 * 5. the shaded fixture on every surface: no element paints a line tone, and its accent is the
 *    accent it always had;
 * 6. the theme editor's preview: its illustration sample draws the three line tones;
 * 7. the solid hero's side tone, `color-mix(in oklab, var(--accent) 85%, black)` on screen, is the
 *    side tone computed from the theme's accent as a hex (`sideTone`), within 1 per channel.
 *
 * Every colour is read back through a canvas as sRGB bytes, so any CSS colour form compares.
 * Called from managed-e2e-browser.mjs with the walk's own helpers in `deps`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import {
  LINE_ROLES,
  LINE_SCREEN_VARIABLES,
  sideTone,
} from "../../../src/illustration/kit/file-palette.mjs";
import { contrastRatio } from "../../../src/spec/colour-contrast.mjs";
import { hexColour } from "../../../src/themes/drawing-palette.mjs";

const FIXTURES = ".claude/skills/atlas-illustration/fixtures";
/** Each figure with a part id no other of the four has, to find its drawing on a page. */
const FIGURES = [
  { name: "line-compute-store", part: "compute", line: true },
  { name: "line-crate", part: "latches", line: true },
  { name: "line-gauge", part: "pointer", line: true },
  { name: "data-warehouse", part: "warehouse", line: false },
];
/** Every token a drawing's root carries that this step reads. */
const TOKENS = ["ink", "paper", "accent", "accent-side", ...LINE_ROLES];
/** The theme variables a line tone and the print accent come from, read in the drawing's place. */
const CONTEXT = [...Object.values(LINE_SCREEN_VARIABLES), "primary"];
/** The line print accent's share of the theme's accent (`LINE_PRINT_ACCENT_MIX`, print-tokens.ts). */
const LINE_PRINT_MIX = 0.6;
const MIN_PRINT_CONTRAST = 4.5;
const PLAIN_PAPER = "#FFFFFF";
const DRAWING = "svg[data-atlas-illustration]";

/** The tones a file paints, by its own text. */
const tonesOf = (text) =>
  LINE_ROLES.filter((tone) =>
    new RegExp(`var\\(--${tone}[,)]`).test(String(text)),
  );

/** `#RRGGBB` as bytes. */
const bytes = (hex) =>
  hex ? [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) : null;
/** Bytes as `#RRGGBB`. */
const hexOf = (rgb) =>
  rgb
    ? `#${rgb
        .slice(0, 3)
        .map((one) => one.toString(16).padStart(2, "0"))
        .join("")}`.toUpperCase()
    : null;
/** Two colours within 1 per channel. */
const near = (a, b) =>
  Array.isArray(a) &&
  Array.isArray(b) &&
  a.slice(0, 3).every((one, at) => Math.abs(one - b[at]) <= 1);
const linear = (unit) =>
  unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
const gamma = (unit) =>
  unit <= 0.0031308 ? unit * 12.92 : 1.055 * unit ** (1 / 2.4) - 0.055;
/**
 * A colour mixed with black in OKLab, `mix` of it: OKLab scales with the cube root of linear
 * light, so each linear sRGB channel scales by `mix` cubed (the same form as `sideTone`).
 */
const darkened = (rgb, mix) =>
  rgb
    .slice(0, 3)
    .map((one) =>
      Math.round(
        Math.min(1, Math.max(0, gamma(linear(one / 255) * mix ** 3))) * 255,
      ),
    );

/**
 * In the page: what a drawing paints. Every colour is resolved by the browser (a probe element in
 * the drawing for a token or a theme variable, the computed fill or stroke for a painted element)
 * and read back through a canvas as bytes.
 */
function readDrawing(svg, { tokens, context }) {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const paint = (css, base) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = base;
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  };
  const rgb = (css) => {
    if (!css || css === "none") return null;
    const one = paint(css, "#000000");
    return one.join() === paint(css, "#ffffff").join() ? one : null;
  };
  const probe = (expression) => {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.style.fill = expression;
    svg.appendChild(rect);
    const value = getComputedStyle(rect).fill;
    rect.remove();
    return { css: value, rgb: rgb(value) };
  };
  const own = getComputedStyle(svg);
  const out = { tokens: {}, raw: {}, context: {}, painted: {} };
  for (const name of tokens) {
    out.raw[name] = own.getPropertyValue(`--${name}`).trim();
    out.tokens[name] = probe(`var(--${name})`).rgb;
    const seen = new Map();
    for (const element of svg.querySelectorAll("*"))
      for (const property of ["fill", "stroke"]) {
        const written = element.getAttribute(property) ?? "";
        if (!new RegExp(`^var\\(--${name}[,)]`).test(written)) continue;
        const value = getComputedStyle(element)[property];
        const colour = rgb(value);
        seen.set(colour ? colour.join() : `unread ${value}`, colour);
      }
    out.painted[name] = [...seen.entries()].map(([key, colour]) =>
      colour ? colour : key,
    );
  }
  for (const name of context) out.context[name] = probe(`var(--${name})`).rgb;
  const box = svg.getBoundingClientRect();
  out.size = [Math.round(box.width), Math.round(box.height)];
  return out;
}

export async function runLineIllustrationWalk(
  origin,
  { admin, adminName },
  deps,
) {
  const {
    api,
    apiAgain,
    check,
    record,
    verify,
    shot,
    root,
    out,
    openDocumentEditor,
    preferTheme,
    keepTheme,
    restoreTheme,
    appliedTheme,
    LIGHT,
    DARK,
    PACK_ILLUSTRATION,
    PACK_ILLUSTRATION_DARK,
  } = deps;
  const who = `${adminName}: line figures (DG-471)`;
  const errorsBefore = admin.errors.length;
  const serverErrorsBefore = admin.serverErrors.length;
  const themeBefore = await keepTheme(admin);
  const suffix = randomUUID().slice(0, 8);
  const figures = FIGURES.map((figure) => {
    const text = readFileSync(
      resolve(root, FIXTURES, `${figure.name}.svg`),
      "utf8",
    );
    return {
      ...figure,
      text,
      tones: tonesOf(text),
      accented: /var\(--accent[,)]/.test(text),
      sided: /var\(--accent-side[,)]/.test(text),
    };
  });
  const lines = figures.filter((figure) => figure.line);
  const shaded = figures.find((figure) => !figure.line);
  check(
    `Setup: ${who}: the three line fixtures paint ink-edge and ink-mid, two of them the flat-mark tone, and the shaded fixture no line tone`,
    lines.every(
      (figure) =>
        figure.tones.includes("ink-edge") && figure.tones.includes("ink-mid"),
    ) &&
      lines.filter((figure) => figure.tones.includes("ink-mark")).length >= 2 &&
      shaded.tones.length === 0 &&
      lines.find((figure) => figure.name === "line-gauge").sided,
    JSON.stringify(figures.map(({ name, tones }) => ({ name, tones }))),
  );

  // The saved theme's accent as a hex, per scheme; the side tone is computed from it.
  const themeAccent = {
    [LIGHT]: hexColour(PACK_ILLUSTRATION.accent),
    [DARK]: hexColour(PACK_ILLUSTRATION_DARK.accent),
  };

  /** Reads every figure's drawing inside `scope`, once each is drawn. */
  const readAll = async (scope, where) => {
    const read = {};
    for (const figure of figures) {
      const drawing = scope
        .locator(`${DRAWING}:has([data-part="${figure.part}"])`)
        .first();
      await verify(
        `${who} (${where}): ${figure.name} is drawn inline as an illustration`,
        () => expect(drawing).toBeAttached({ timeout: 120000 }),
      );
      read[figure.name] = await drawing.evaluate(readDrawing, {
        tokens: TOKENS,
        context: CONTEXT,
      });
    }
    return read;
  };

  /**
   * The line tones of every line figure are the theme's line tones (`LINE_SCREEN_VARIABLES`, in
   * the drawing's place), three apart from each other and from the paper; the shaded figure
   * paints none. `accent` gives each figure's expected accent bytes.
   */
  const toneChecks = (where, read, { accent, pack }) => {
    for (const figure of lines) {
      const drawn = read[figure.name];
      const expected = Object.fromEntries(
        LINE_ROLES.map((tone) => [
          tone,
          drawn.context[LINE_SCREEN_VARIABLES[tone]],
        ]),
      );
      const painted = figure.tones.map((tone) => ({
        tone,
        expected: hexOf(expected[tone]),
        pack: pack ? hexColour(pack[tone]) : undefined,
        painted: drawn.painted[tone].map((one) =>
          Array.isArray(one) ? hexOf(one) : one,
        ),
      }));
      check(
        `${who} (${where}): ${figure.name} paints ${figure.tones.join(", ")} in the theme's line tones (--muted-foreground, --border-strong, --rule-strong)`,
        figure.tones.every(
          (tone) =>
            drawn.painted[tone].length > 0 &&
            drawn.painted[tone].every((one) => near(one, expected[tone])) &&
            (!pack || near(expected[tone], bytes(hexColour(pack[tone])))),
        ),
        JSON.stringify(painted),
      );
      const distinct = [
        ...LINE_ROLES.map((tone) => expected[tone]),
        drawn.tokens.paper,
      ];
      check(
        `${who} (${where}): ${figure.name}'s three line tones differ from each other and from the paper`,
        distinct.every(Boolean) &&
          distinct.every((one, at) =>
            distinct.every((other, to) => at === to || !near(one, other)),
          ),
        JSON.stringify(distinct.map(hexOf)),
      );
      const accentWanted = accent(figure, drawn);
      if (figure.accented)
        check(
          `${who} (${where}): ${figure.name}'s hero accent is ${hexOf(accentWanted)}`,
          drawn.painted.accent.length > 0 &&
            drawn.painted.accent.every((one) => near(one, accentWanted)),
          JSON.stringify({
            painted: drawn.painted.accent.map((one) =>
              Array.isArray(one) ? hexOf(one) : one,
            ),
            token: drawn.raw.accent,
          }),
        );
    }
    const old = read[shaded.name];
    const oldAccent = accent(shaded, old);
    check(
      `${who} (${where}): the shaded ${shaded.name} paints no line tone and keeps its accent ${hexOf(oldAccent)}`,
      LINE_ROLES.every((tone) => old.painted[tone].length === 0) &&
        old.painted["accent-side"].length === 0 &&
        old.painted.accent.length > 0 &&
        old.painted.accent.every((one) => near(one, oldAccent)),
      JSON.stringify({
        lineTones: LINE_ROLES.map((tone) => old.painted[tone].length),
        accent: old.painted.accent.map((one) =>
          Array.isArray(one) ? hexOf(one) : one,
        ),
      }),
    );
  };

  /** Check 7: the solid hero's side tone on screen is `sideTone` of the theme's accent hex. */
  const sideCheck = (where, read, theme) => {
    const gauge = read["line-gauge"];
    const fromTheme = themeAccent[theme]
      ? bytes(sideTone(themeAccent[theme]))
      : null;
    const fromDrawn = gauge.tokens.accent
      ? bytes(sideTone(hexOf(gauge.tokens.accent)))
      : null;
    check(
      `${who} (${where}): the gauge's side faces (color-mix of the accent) are sideTone(${themeAccent[theme]}) = ${hexOf(fromTheme)}, within 1 per channel`,
      Boolean(fromTheme) &&
        near(gauge.tokens.accent, bytes(themeAccent[theme])) &&
        gauge.painted["accent-side"].length > 0 &&
        gauge.painted["accent-side"].every(
          (one) => near(one, fromTheme) && near(one, fromDrawn),
        ),
      JSON.stringify({
        token: gauge.raw["accent-side"],
        accent: hexOf(gauge.tokens.accent),
        painted: gauge.painted["accent-side"].map((one) =>
          Array.isArray(one) ? hexOf(one) : one,
        ),
        fromTheme: hexOf(fromTheme),
        fromDrawn: hexOf(fromDrawn),
      }),
    );
  };

  // Setup: the document, its four assets in its Media, linked from its text.
  const personal = await apiAgain(admin, "GET", "/api/v1/personal?limit=50");
  const diagramsFolder = (personal.body?.children?.items ?? []).find(
    (folder) => folder.slot === "personal-diagrams",
  );
  const title = `E2E line figures ${suffix}`;
  const made = await apiAgain(admin, "POST", "/api/v1/documents", {
    folderId: diagramsFolder?.id,
    title,
    kind: "doc",
    yaml: `# ${title}\n\nThe line figures start here ${suffix}.\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const docId = made.body?.id;
  const assets = {};
  const filed = [];
  for (const figure of figures) {
    const answer = await admin.evaluate(
      async ({ path, text, name }) => {
        const csrf = (
          await (await fetch("/api/auth/csrf", { cache: "no-store" })).json()
        ).token;
        const form = new FormData();
        form.append("contentType", "image/svg+xml");
        form.append("name", name);
        form.append(
          "file",
          new Blob([text], { type: "image/svg+xml" }),
          `${name}.svg`,
        );
        const response = await fetch(path, {
          method: "POST",
          headers: { "X-CSRF-Token": csrf },
          body: form,
        });
        return { status: response.status, body: await response.json() };
      },
      {
        path: `/api/v1/documents/${docId}/media/items`,
        text: figure.text,
        name: figure.name,
      },
    );
    filed.push(`${figure.name} ${answer.status} ${answer.body?.code ?? ""}`);
    assets[figure.name] = answer.body?.assetId;
  }
  const head = await api(admin, "GET", `/api/v1/documents/${docId}`);
  const linked = await apiAgain(
    admin,
    "POST",
    `/api/v1/documents/${docId}/revisions`,
    {
      expectedRevisionId: head.body?.headRevisionId,
      yaml: [
        `# ${title}`,
        "",
        `The line figures start here ${suffix}.`,
        "",
        ...figures.flatMap((figure) => [
          `![${figure.name}](asset:${assets[figure.name]})`,
          "",
        ]),
      ].join("\n"),
      schemaVersion: "1",
      summary: "Three line figures and a shaded one.",
    },
    { "If-Match": head.etag },
  );
  check(
    `Setup: ${who}: the four fixtures upload as contract SVGs (201) and are linked from the document's text`,
    made.status === 201 &&
      figures.every((figure) =>
        /^[0-9a-f-]{36}$/.test(String(assets[figure.name])),
      ) &&
      linked.status === 201,
    `${made.status} ${filed.join(", ")} ${linked.status} ${linked.body?.code ?? ""}`,
  );

  // 1. The canvas: a diagram whose four nodes draw the four assets.
  const ids = {
    "line-compute-store": "store",
    "line-crate": "crate",
    "line-gauge": "gauge",
    "data-warehouse": "warehouse",
  };
  const diagram = await apiAgain(admin, "POST", "/api/v1/documents", {
    folderId: diagramsFolder?.id,
    title: `E2E line figure nodes ${suffix}`,
    kind: "diagram",
    yaml: [
      'diagram: "1"',
      `title: E2E line figure nodes ${suffix}`,
      "direction: LR",
      "nodes:",
      ...figures.map(
        (figure) =>
          `  - { id: ${ids[figure.name]}, title: ${figure.name}, art: ws/${assets[figure.name]} }`,
      ),
      "flows:",
      "  - store -> crate",
      "  - crate -> gauge",
      "  - gauge -> warehouse",
      "",
    ].join("\n"),
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who}: a diagram whose four nodes draw the assets is saved without errors`,
    diagram.status === 201 &&
      !(diagram.body?.diagnostics ?? []).some(
        (one) => one.severity === "error",
      ),
    `${diagram.status} ${JSON.stringify(diagram.body?.diagnostics ?? diagram.body?.code ?? "")}`,
  );
  await preferTheme(admin, LIGHT);
  await admin.goto(`${origin}/#m/doc/${diagram.body?.id}`, {
    waitUntil: "domcontentloaded",
  });
  await admin.reload({ waitUntil: "domcontentloaded" });
  const nodes = admin.locator(".react-flow__renderer");
  await verify(`${who} (canvas): every node draws its asset inline`, () =>
    expect(admin.locator(`.react-flow__node ${DRAWING}`)).toHaveCount(
      figures.length,
      { timeout: 120000 },
    ),
  );
  const canvas = await readAll(nodes, "canvas");
  toneChecks("canvas", canvas, {
    accent: () => bytes(themeAccent[LIGHT]),
    pack: PACK_ILLUSTRATION,
  });
  sideCheck("canvas", canvas, LIGHT);
  await shot(admin, "line-figures-canvas");

  // 2. The document: the four assets drawn inline in the preview, light and dark.
  const preview = admin.locator('[data-slot="markdown-preview"]');
  const openDoc = async (theme) => {
    await preferTheme(admin, theme);
    await admin.goto(`${origin}/#m/doc/${docId}`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    await openDocumentEditor(admin);
    const choice = admin
      .locator('[data-slot="document-view-controls"] [data-editor="visual"]')
      .first();
    await expect(choice).toBeVisible({ timeout: 60000 });
    if ((await choice.getAttribute("aria-checked")) !== "true")
      await choice.click();
    const split = admin
      .locator('[data-slot="document-view-controls"] [data-layout="split"]')
      .first();
    if ((await split.getAttribute("aria-checked")) !== "true")
      await split.click();
    check(
      `${who} (document, ${theme}): the page applies the theme`,
      (await appliedTheme(admin)) === theme,
      await appliedTheme(admin),
    );
    await verify(
      `${who} (document, ${theme}): the preview draws the four assets inline, none as a picture`,
      async () => {
        await expect(preview.locator(DRAWING)).toHaveCount(figures.length, {
          timeout: 120000,
        });
        await expect(preview.locator('img[src*="/assets/"]')).toHaveCount(0);
      },
    );
  };
  await openDoc(DARK);
  const docDark = await readAll(preview, `document, ${DARK}`);
  toneChecks(`document, ${DARK}`, docDark, {
    accent: () => bytes(themeAccent[DARK]),
  });
  sideCheck(`document, ${DARK}`, docDark, DARK);
  await shot(admin, "line-figures-document-dark");
  check(
    `${who} (document): the line tones follow the theme (dark differs from the canvas's light)`,
    LINE_ROLES.every(
      (tone) =>
        !near(
          docDark["line-gauge"].tokens[tone],
          canvas["line-gauge"].tokens[tone],
        ),
    ),
    JSON.stringify(
      LINE_ROLES.map((tone) => [
        tone,
        hexOf(canvas["line-gauge"].tokens[tone]),
        hexOf(docDark["line-gauge"].tokens[tone]),
      ]),
    ),
  );
  await openDoc(LIGHT);
  const docLight = await readAll(preview, `document, ${LIGHT}`);
  toneChecks(`document, ${LIGHT}`, docLight, {
    accent: () => bytes(themeAccent[LIGHT]),
    pack: PACK_ILLUSTRATION,
  });
  sideCheck(`document, ${LIGHT}`, docLight, LIGHT);
  await preview.locator(DRAWING).first().scrollIntoViewIfNeeded();
  await shot(admin, "line-figures-document-light");

  // 3. The print capture: the PDF export (print dialog stubbed), read under print media.
  await admin.evaluate(() => {
    window.__e2eLinePrint = { printBefore: window.print, paper: null };
    window.print = () => {
      window.__e2eLinePrint.paper = "asked";
    };
  });
  const exportButton = admin
    .locator('[data-slot="diagram-toolbar"]')
    .getByRole("button", { name: "Export", exact: true });
  if (await exportButton.isVisible()) await exportButton.click();
  else {
    await admin.getByRole("button", { name: "Document options" }).click();
    await admin.getByRole("menuitem", { name: "Export", exact: true }).click();
  }
  const pdf = admin.getByRole("menuitem", { name: "PDF", exact: true });
  await expect(pdf).toBeEnabled({ timeout: 60000 });
  await pdf.click();
  await verify(`${who} (print): the PDF export asks for the print dialog`, () =>
    admin.waitForFunction(() => window.__e2eLinePrint.paper === "asked", null, {
      timeout: 120000,
    }),
  );
  await admin.emulateMedia({ media: "print" });
  let printed = null;
  try {
    const sheets = admin.locator(
      '[data-slot="document-print-surface"] .pagedjs_page',
    );
    const design = await admin
      .locator(
        '[data-slot="document-print-surface"] [data-slot="document-print"]',
      )
      .first()
      .getAttribute("data-design", { timeout: 60000 })
      .catch(() => null);
    record(
      `${who} (print): the document prints in the plain design`,
      design === "plain",
      String(design),
    );
    printed = await readAll(sheets, "print");
    await sheets
      .locator(`${DRAWING}:has([data-part="pointer"])`)
      .first()
      .scrollIntoViewIfNeeded()
      .catch(() => {});
    await shot(admin, "line-figures-print");
  } finally {
    await admin.emulateMedia({ media: null });
    await admin.evaluate(() => {
      window.dispatchEvent(new Event("afterprint"));
      window.print = window.__e2eLinePrint.printBefore;
      delete window.__e2eLinePrint;
    });
  }
  toneChecks("print", printed, {
    // A line figure prints the accent mixed with black (60 % of it); the shaded one --primary.
    accent: (figure, drawn) =>
      figure.line
        ? darkened(drawn.context.primary, LINE_PRINT_MIX)
        : drawn.context.primary,
  });
  for (const figure of lines.filter((one) => one.accented)) {
    const drawn = printed[figure.name];
    const accent = drawn.painted.accent.find(Array.isArray);
    const onPaper = contrastRatio(hexOf(accent), hexOf(drawn.tokens.paper));
    const onWhite = contrastRatio(hexOf(accent), PLAIN_PAPER);
    check(
      `${who} (print): ${figure.name}'s hero accent ${hexOf(accent)} is at least ${MIN_PRINT_CONTRAST}:1 on the paper ${hexOf(drawn.tokens.paper)} and on white`,
      onPaper !== null &&
        onWhite !== null &&
        onPaper >= MIN_PRINT_CONTRAST &&
        onWhite >= MIN_PRINT_CONTRAST,
      JSON.stringify({
        onPaper: onPaper?.toFixed(2),
        onWhite: onWhite?.toFixed(2),
        primary: hexOf(drawn.context.primary),
        primaryOnWhite: contrastRatio(
          hexOf(drawn.context.primary),
          PLAIN_PAPER,
        )?.toFixed(2),
      }),
    );
  }
  check(
    `${who} (print): the line figures' accent differs from the shaded figure's on the same paper`,
    !near(
      printed["line-gauge"].tokens.accent,
      printed[shaded.name].tokens.accent,
    ),
    `${hexOf(printed["line-gauge"].tokens.accent)} vs ${hexOf(printed[shaded.name].tokens.accent)}`,
  );
  // The side tone follows the line print accent (it is computed from --accent).
  record(
    `${who} (print): the gauge's side faces are sideTone of the line print accent`,
    printed["line-gauge"].painted["accent-side"].length > 0 &&
      printed["line-gauge"].painted["accent-side"].every((one) =>
        near(one, bytes(sideTone(hexOf(printed["line-gauge"].tokens.accent)))),
      ),
    JSON.stringify({
      accent: hexOf(printed["line-gauge"].tokens.accent),
      painted: printed["line-gauge"].painted["accent-side"].map((one) =>
        Array.isArray(one) ? hexOf(one) : one,
      ),
    }),
  );

  // 4. The published viewer: each fixture as an illustration diagram, canvas then the file.
  const FIGURE_DRAWING = `[data-slot="illustration-figure"] ${DRAWING}`;
  for (const figure of figures) {
    const name = `E2E ${figure.name} ${suffix}`;
    const yaml = [
      'diagram: "2"',
      "kind: illustration",
      `title: ${name}`,
      "svg: |",
      ...figure.text
        .trimEnd()
        .split("\n")
        .map((line) => `  ${line}`),
      "",
    ].join("\n");
    const saved = await apiAgain(admin, "POST", "/api/v1/documents", {
      folderId: diagramsFolder?.id,
      title: name,
      kind: "diagram",
      yaml,
      schemaVersion: "2",
      dependencySelections: [],
    });
    check(
      `Setup: ${who}: ${figure.name} saves as an illustration diagram without errors`,
      saved.status === 201 &&
        !(saved.body?.diagnostics ?? []).some(
          (one) => one.severity === "error",
        ),
      `${saved.status} ${JSON.stringify(saved.body?.diagnostics ?? saved.body?.code ?? "")}`,
    );
    await preferTheme(admin, LIGHT);
    await admin.goto(`${origin}/#m/doc/${saved.body?.id}`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    const onCanvas = admin.locator(FIGURE_DRAWING).first();
    await verify(
      `${who} (illustration canvas): ${figure.name} draws as the figure`,
      () => expect(onCanvas).toBeVisible({ timeout: 120000 }),
    );
    const canvasRead = await onCanvas.evaluate(readDrawing, {
      tokens: TOKENS,
      context: CONTEXT,
    });
    await shot(admin, `line-figures-illustration-${figure.name}`);

    const wide = admin
      .locator('[data-slot="diagram-toolbar"]')
      .getByRole("button", { name: "Export", exact: true });
    if (await wide.isVisible()) {
      await expect(wide).toBeEnabled({ timeout: 60000 });
      await wide.click();
    } else {
      await admin.getByRole("button", { name: "Diagram options" }).click();
      await admin
        .getByRole("menuitem", { name: "Export", exact: true })
        .click();
    }
    const published = join(out, `line-figures-${figure.name}-viewer.html`);
    const [download] = await Promise.all([
      admin.waitForEvent("download", { timeout: 120000 }),
      admin
        .getByRole("menuitem", { name: "Interactive HTML", exact: true })
        .click(),
    ]);
    await download.saveAs(published);
    const view = await admin.context().newPage();
    const viewErrors = [];
    view.on("pageerror", (error) => viewErrors.push(error.message));
    let viewerRead = null;
    try {
      await view.goto(pathToFileURL(published).href);
      const inViewer = view.locator(FIGURE_DRAWING).first();
      await verify(
        `${who} (viewer): ${figure.name} draws in the published viewer`,
        async () => {
          await expect(inViewer).toBeVisible({ timeout: 60000 });
          await expect(
            inViewer.locator(`[data-part="${figure.part}"]`).first(),
          ).toBeAttached();
        },
      );
      viewerRead = await inViewer.evaluate(readDrawing, {
        tokens: TOKENS,
        context: CONTEXT,
      });
      await shot(view, `line-figures-viewer-${figure.name}`);
    } finally {
      await view.close();
    }
    check(
      `${who} (viewer): ${figure.name} opens with no page error`,
      viewErrors.length === 0,
      viewErrors.join(" | "),
    );
    const both = { canvas: canvasRead, viewer: viewerRead };
    for (const [where, drawn] of Object.entries(both)) {
      if (figure.line) {
        const expected = Object.fromEntries(
          LINE_ROLES.map((tone) => [
            tone,
            drawn.context[LINE_SCREEN_VARIABLES[tone]],
          ]),
        );
        check(
          `${who} (illustration ${where}): ${figure.name} paints ${figure.tones.join(", ")} in the theme's line tones`,
          figure.tones.every(
            (tone) =>
              drawn.painted[tone].length > 0 &&
              drawn.painted[tone].every((one) => near(one, expected[tone])) &&
              near(expected[tone], bytes(hexColour(PACK_ILLUSTRATION[tone]))),
          ),
          JSON.stringify(
            figure.tones.map((tone) => ({
              tone,
              expected: hexOf(expected[tone]),
              painted: drawn.painted[tone].map((one) =>
                Array.isArray(one) ? hexOf(one) : one,
              ),
            })),
          ),
        );
      } else
        check(
          `${who} (illustration ${where}): the shaded ${figure.name} paints no line tone`,
          LINE_ROLES.every((tone) => drawn.painted[tone].length === 0) &&
            drawn.painted["accent-side"].length === 0,
          JSON.stringify(LINE_ROLES.map((tone) => drawn.painted[tone].length)),
        );
      if (figure.accented)
        check(
          `${who} (illustration ${where}): ${figure.name}'s accent is the theme's ${themeAccent[LIGHT]}`,
          drawn.painted.accent.length > 0 &&
            drawn.painted.accent.every((one) =>
              near(one, bytes(themeAccent[LIGHT])),
            ),
          JSON.stringify(
            drawn.painted.accent.map((one) =>
              Array.isArray(one) ? hexOf(one) : one,
            ),
          ),
        );
      if (figure.sided)
        sideCheck(`illustration ${where}`, { [figure.name]: drawn }, LIGHT);
    }
    const parity = [...TOKENS].filter(
      (name) =>
        !(
          (canvasRead.tokens[name] === null &&
            viewerRead.tokens[name] === null) ||
          near(canvasRead.tokens[name], viewerRead.tokens[name])
        ),
    );
    check(
      `${who} (viewer): ${figure.name}'s tokens in the viewer are the canvas's`,
      parity.length === 0,
      JSON.stringify(
        parity.map((name) => [
          name,
          hexOf(canvasRead.tokens[name]),
          hexOf(viewerRead.tokens[name]),
        ]),
      ),
    );
  }

  // 6. The theme editor's preview draws the three line tones: a fresh theme draft
  // (New theme on Design › Themes, as themeEditorWalk starts one), deleted afterwards.
  // DG-603: themes live on the colours page of the design system that holds the corporate
  // theme (as themeEditorWalk finds it), or `unfiled` when no system holds it.
  let themesAddress = "#m/design/unfiled/colours";
  const systems = await api(admin, "GET", "/api/v1/design-systems");
  const systemItems = Array.isArray(systems.body)
    ? systems.body
    : (systems.body?.items ?? systems.body?.systems ?? []);
  for (const system of systemItems) {
    const id = system.documentId ?? system.id;
    const detail = await api(admin, "GET", `/api/v1/design-systems/${id}`);
    if (
      (detail.body?.members ?? []).some(
        (member) => member.kind === "theme" && /corporate/i.test(member.name),
      )
    ) {
      themesAddress = `#m/design/${id}/colours`;
      break;
    }
  }
  await admin.goto(`${origin}/${themesAddress}`, {
    waitUntil: "domcontentloaded",
  });
  await admin.reload({ waitUntil: "domcontentloaded" });
  await admin
    .locator("[data-design-hosted][data-design-ready]")
    .waitFor({ timeout: 30000 });
  await admin
    .locator(
      '[data-design-hosted] [data-surface="system"]:not([data-system-ready])',
    )
    .waitFor({ state: "detached", timeout: 30000 });
  const themeName = `E2E line theme ${suffix}`;
  // DG-604: a system's Colours page holds New theme in its More menu (`[data-colours-more]`);
  // only the unfiled list keeps it as a bar button. Run alone, no system holds the corporate
  // theme yet; after the design steps one does, so the menu is opened when there is one (as
  // themeEditorWalk's openColoursMore does).
  const coloursMore = admin.locator("[data-colours-more]");
  if ((await coloursMore.count()) > 0) {
    await coloursMore.first().click();
    await admin.getByRole("menu").waitFor({ timeout: 10000 });
  }
  const newTheme = admin.locator("[data-create-theme]").first();
  await verify(`${who} (theme preview): Design › Themes offers New theme`, () =>
    expect(newTheme).toBeVisible({ timeout: 30000 }),
  );
  await expect(newTheme).toHaveText(/New theme/);
  await newTheme.click();
  const dialog = admin.getByRole("dialog", { name: "New theme", exact: true });
  await verify(`${who} (theme preview): New theme opens its dialog`, () =>
    expect(dialog).toBeVisible({ timeout: 15000 }),
  );
  await dialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill(themeName);
  await dialog
    .getByRole("button", { name: "Start theme", exact: true })
    .click();
  await admin.waitForURL(/#m\/doc\//, { timeout: 30000 });
  await expect(
    admin.locator('[data-design-draft="theme"][data-design-ready]'),
  ).toBeVisible({ timeout: 30000 });
  const themeDraft = decodeURIComponent(admin.url().split("#m/doc/")[1] ?? "");
  const sample = admin.locator(
    '[data-surface="theme-editor"] [data-theme-preview]',
  );
  await verify(
    `${who} (theme preview): the theme editor shows its preview`,
    () => expect(sample).toBeVisible({ timeout: 60000 }),
  );
  const previewTones = await sample.evaluate((root, tones) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const paint = (css, base) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = base;
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const rgb = (css) => {
      if (!css || css === "none") return null;
      const one = paint(css, "#000000");
      return one.join() === paint(css, "#ffffff").join() ? one : null;
    };
    return Object.fromEntries(
      tones.map((tone) => {
        const variable = `--atlas-brand-illustration-${tone}`;
        const paths = [
          ...root.querySelectorAll(`[style*="illustration-${tone})"]`),
        ];
        const probe = document.createElement("span");
        probe.style.color = `var(${variable})`;
        root.appendChild(probe);
        const value = rgb(getComputedStyle(probe).color);
        probe.remove();
        return [
          tone,
          {
            variable: value,
            strokes: paths.map((path) => rgb(getComputedStyle(path).stroke)),
            visible: paths.some((path) => {
              const box = path.getBoundingClientRect();
              return box.width > 0 || box.height > 0;
            }),
          },
        ];
      }),
    );
  }, LINE_ROLES);
  const toneValues = LINE_ROLES.map((tone) => previewTones[tone].variable);
  check(
    `${who} (theme preview, ${themeName}): the illustration sample strokes ink-edge, ink-mid and ink-mark in the theme's three line tones, opaque and apart`,
    LINE_ROLES.every(
      (tone) =>
        previewTones[tone].strokes.length > 0 &&
        previewTones[tone].visible &&
        previewTones[tone].strokes.every(
          (one) => near(one, previewTones[tone].variable) && one?.[3] === 255,
        ),
    ) &&
      toneValues.every((one, at) =>
        toneValues.every((other, to) => at === to || !near(one, other)),
      ),
    JSON.stringify(
      Object.fromEntries(
        LINE_ROLES.map((tone) => [
          tone,
          {
            variable: hexOf(previewTones[tone].variable),
            strokes: previewTones[tone].strokes.map(hexOf),
          },
        ]),
      ),
    ),
  );
  await sample.scrollIntoViewIfNeeded();
  await shot(admin, "line-figures-theme-preview");
  if (themeDraft) {
    const current = await api(admin, "GET", `/api/v1/documents/${themeDraft}`);
    const removed =
      current.status === 404
        ? 404
        : (
            await api(
              admin,
              "DELETE",
              `/api/v1/documents/${themeDraft}`,
              undefined,
              { "If-Match": current.etag ?? "" },
            )
          ).status;
    check(
      `Cleanup: ${who}: the theme draft is deleted`,
      removed === 204 || removed === 404,
      String(removed),
    );
  }

  await restoreTheme(admin, themeBefore);
  await admin.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
  const fresh = admin.errors.slice(errorsBefore);
  check(`${who}: no page error`, fresh.length === 0, fresh.join(" | "));
  const failed = admin.serverErrors.slice(serverErrorsBefore);
  check(
    `${who}: no server error (5xx)`,
    failed.length === 0,
    failed.join(", "),
  );
}
