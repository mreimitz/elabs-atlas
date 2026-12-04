/**
 * DG-472 milestone 7: the hosted proof of a figure model (`atlas-figure/1`, dialect v2 section
 * 16). Everything the figure is made of goes through hosted MCP as the signed-in person, with a
 * personal key made for this step and revoked after it:
 *
 * 1. `illustration_validate`, `illustration_build` and `illustration_preview` with a `figure` (the
 *    kind guide's `figureExample`) and a `title`: valid with no diagnostics; the still and the
 *    named frames (`assembly-25`, `assembly-50`, `assembly-75`, `click`, or each one omitted
 *    with a reason beginning `size`); a model mounted on a missing part is refused as
 *    `bad-figure` at its model path;
 * 2. the illustration file (body `figure`) saved with `diagram_create`; read back, it holds the
 *    model and never the still;
 * 3. the canvas: the file opened at `#m/doc/<id>` draws the still derived from the model (the
 *    build's viewBox, parts and path geometry, never a frame's), with a size; light, dark, phone.
 *    Its name is the title: on the still while the still shows, and on the live figure's host
 *    (the title, then the key hint) once DG-474's live figure covers the still and hides it;
 * 4. the document: a document made with `document_create` embeds it (`::diagram{ref="ws/<id>"}`)
 *    and its reading view draws the still as the embed's picture;
 * 5. print: the document's PDF export (the print dialog stubbed) under print media has the figure
 *    on its laid-out pages, the same still;
 * 6. a screenshot of the canvas, the document and the print capture.
 *
 * Called from managed-e2e-browser.mjs with the walk's own helpers in `deps`.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { parse as parseYaml } from "yaml";
import { KIND_GUIDES } from "../../../server/managed/mcp/kind-guide.mjs";
import { LIVE_KEY_HINT } from "../../../src/illustration/live/hint.mjs";

/** The named frames a figure build answers, in order (docs/managed-mcp.md, contract 4.17.0). */
const FRAMES = ["assembly-25", "assembly-50", "assembly-75", "click"];
const CANVAS_DRAWING =
  '[data-slot="illustration-figure"] svg[data-atlas-illustration]';
const PHONE = { width: 390, height: 844 };

/**
 * In the page: what `selector` draws against the still `still` (SVG text). An `<img>` is read
 * through its picture (fetched from its own URL); an inline `<svg>` as it is in the page. Parts
 * are compared as the authoring walk compares them: each `data-part` with its paths' `d`, sorted
 * by part id. `frame` (SVG text, optional) is a frame the drawing must not be.
 */
async function drawnAgainst({ selector, still, frame }) {
  const parse = (text) =>
    new DOMParser().parseFromString(text, "image/svg+xml");
  const geometry = (root) =>
    JSON.stringify(
      [...root.querySelectorAll("[data-part]")]
        .map((part) => ({
          id: part.getAttribute("data-part"),
          paths: [...part.querySelectorAll("path")].map((path) =>
            path.getAttribute("d"),
          ),
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    );
  const partsOf = (root) =>
    [
      ...new Set(
        [...root.querySelectorAll("[data-part]")].map((part) =>
          part.getAttribute("data-part"),
        ),
      ),
    ].sort();
  const element = document.querySelector(selector);
  if (!element) return { found: false };
  const source = parse(still).documentElement;
  let root = element;
  let picture = null;
  if (element.tagName.toLowerCase() === "img") {
    const url = element.currentSrc || element.src;
    const response = await fetch(url);
    const text = await response.text();
    const parsed = parse(text);
    root = parsed.documentElement;
    picture = {
      svgUrl: url.startsWith("blob:") || url.startsWith("data:image/svg"),
      status: response.status,
      type: response.headers.get("content-type"),
      valid: !parsed.querySelector("parsererror"),
      loaded:
        element.complete &&
        element.naturalWidth > 0 &&
        element.naturalHeight > 0,
    };
  }
  const box = element.getBoundingClientRect();
  const drawn = geometry(root);
  // DG-474: on the canvas, a live figure may cover the still; its host then carries the name.
  const host = element.closest('[data-slot="illustration-figure"]');
  return {
    found: true,
    tag: element.tagName.toLowerCase(),
    size: [Math.round(box.width), Math.round(box.height)],
    viewBox: root.getAttribute("viewBox"),
    stillViewBox: source.getAttribute("viewBox"),
    label: element.getAttribute("aria-label") ?? element.getAttribute("alt"),
    stillHidden: element.getAttribute("aria-hidden") === "true",
    live: host?.dataset.live ?? null,
    liveLabel: host?.getAttribute("aria-label") ?? null,
    parts: partsOf(root),
    stillParts: partsOf(source),
    paths: root.querySelectorAll("[data-part] path").length,
    isStill: drawn === geometry(source),
    isFrame: frame ? drawn === geometry(parse(frame).documentElement) : false,
    picture,
  };
}

export async function runFigureModelWalk(origin, { admin, adminName }, deps) {
  const {
    api,
    check,
    verify,
    shot,
    mcpClient,
    openDocumentEditor,
    preferTheme,
    keepTheme,
    restoreTheme,
    appliedTheme,
    LIGHT,
    DARK,
  } = deps;
  const who = `${adminName}: a figure model (DG-472)`;
  const errorsBefore = admin.errors.length;
  const serverErrorsBefore = admin.serverErrors.length;
  const themeBefore = await keepTheme(admin);
  const viewportBefore = admin.viewportSize();
  const suffix = randomUUID().slice(0, 8);
  const title = `E2E figure model ${suffix}`;
  const example = KIND_GUIDES.illustration.figureExample;
  const yaml = example.replace(/^title: .*$/m, `title: ${title}`);
  const parsed = parseYaml(yaml);
  check(
    `Setup: ${who}: the kind guide's figureExample is an illustration file whose only body is a figure model`,
    yaml !== example &&
      parsed.kind === "illustration" &&
      parsed.title === title &&
      parsed.figure?.model === "atlas-figure/1" &&
      !["svg", "elements", "arrows", "scene"].some((key) =>
        Object.hasOwn(parsed, key),
      ),
    JSON.stringify(Object.keys(parsed)),
  );

  const key = await api(admin, "POST", "/api/v1/me/api-keys", {
    name: `Figure model ${suffix}`,
    validity: "7d",
  });
  check(
    `Setup: ${who}: a personal key for MCP is made`,
    key.status === 201 && typeof key.body?.secret === "string",
    String(key.status),
  );
  try {
    const mcp = mcpClient(origin, key.body.secret);
    await mcp.initialize();
    await mcp.initialized();

    // 1. Validate, build and preview the model through MCP.
    const validated = await mcp.call("illustration_validate", {
      figure: parsed.figure,
      title,
    });
    check(
      `${who} (MCP): illustration_validate with the figure answers valid with no diagnostics and no drawing`,
      !validated.isError &&
        validated.value.valid === true &&
        Array.isArray(validated.value.diagnostics) &&
        validated.value.diagnostics.length === 0 &&
        !Object.hasOwn(validated.value, "svg") &&
        !Object.hasOwn(validated.value, "frames"),
      JSON.stringify(validated.value).slice(0, 400),
    );
    const refusedFigure = structuredClone(parsed.figure);
    const lid = refusedFigure.parts.findIndex((part) => part.mounts);
    refusedFigure.parts[lid].mounts.on = "nowhere";
    const refused = await mcp.call("illustration_validate", {
      figure: refusedFigure,
      title,
    });
    check(
      `${who} (MCP): a part mounted on a missing part is refused as bad-figure at figure.parts[${lid}].mounts.on`,
      !refused.isError &&
        refused.value.valid === false &&
        refused.value.diagnostics?.some(
          (one) =>
            one.code === "bad-figure" &&
            one.path === `figure.parts[${lid}].mounts.on`,
        ),
      JSON.stringify(refused.value).slice(0, 400),
    );
    const built = await mcp.call("illustration_build", {
      figure: parsed.figure,
      title,
    });
    const answer = built.value ?? {};
    const drawnFrames = Object.keys(answer.frames ?? {});
    const omitted = answer.omitted ?? [];
    const named = FRAMES.filter(
      (name) =>
        drawnFrames.includes(name) || omitted.some((one) => one.name === name),
    );
    check(
      `${who} (MCP): illustration_build with the figure and a title answers the still and the named frames ${FRAMES.join(", ")} (or each omitted for size)`,
      !built.isError &&
        answer.ok === true &&
        (answer.diagnostics ?? []).length === 0 &&
        typeof answer.svg === "string" &&
        answer.svg.startsWith("<svg") &&
        answer.svg.includes(`aria-label="${title}"`) &&
        answer.sidecar?.title === title &&
        answer.sidecar?.family === "figure" &&
        JSON.stringify(drawnFrames) ===
          JSON.stringify(FRAMES.filter((name) => drawnFrames.includes(name))) &&
        named.length === FRAMES.length &&
        drawnFrames.length + omitted.length === FRAMES.length &&
        drawnFrames.every(
          (name) =>
            typeof answer.frames[name].svg === "string" &&
            answer.frames[name].svg.startsWith("<svg"),
        ) &&
        omitted.every((one) => String(one.reason).startsWith("size")),
      JSON.stringify({
        ok: answer.ok,
        diagnostics: answer.diagnostics,
        frames: drawnFrames,
        omitted,
        sidecar: {
          title: answer.sidecar?.title,
          family: answer.sidecar?.family,
        },
        svg: String(answer.svg).slice(0, 160),
      }),
    );
    const preview = await mcp.call("illustration_preview", {
      figure: parsed.figure,
      title,
    });
    check(
      `${who} (MCP): illustration_preview answers the same still and frames, inline and not retained`,
      !preview.isError &&
        preview.value.ok === true &&
        preview.value.svg === answer.svg &&
        JSON.stringify(preview.value.frames) ===
          JSON.stringify(answer.frames) &&
        JSON.stringify(preview.value.omitted) ===
          JSON.stringify(answer.omitted) &&
        preview.value.preview?.delivery === "inline" &&
        preview.value.preview?.retained === false,
      JSON.stringify(preview.value.preview ?? preview.value).slice(0, 300),
    );
    const still = answer.svg;
    const frame = answer.frames.click?.svg ?? null;

    // 2. Save the illustration file through the existing diagram tools.
    const created = await mcp.call("diagram_create", {
      title,
      yaml,
      schemaVersion: "2",
    });
    const documentId = created.value.document?.id;
    check(
      `${who} (MCP): diagram_create saves the illustration file whose body is the figure`,
      !created.isError &&
        Boolean(documentId) &&
        !(created.value.diagnostics ?? []).some(
          (one) => one.severity === "error",
        ),
      JSON.stringify(created.value).slice(0, 300),
    );
    const read = await mcp.call("diagram_read", { documentId });
    const stored = read.value.revision?.yaml ?? "";
    check(
      `${who} (MCP): the saved file holds the model as written and never the still`,
      !read.isError &&
        stored === yaml &&
        !stored.includes("<svg") &&
        !Object.hasOwn(parseYaml(stored) ?? {}, "svg"),
      `${stored.length} characters; ${JSON.stringify(Object.keys(parseYaml(stored) ?? {}))}`,
    );

    // 3. The canvas draws the still derived from the model.
    const openCanvas = async (theme) => {
      await preferTheme(admin, theme);
      await admin.goto(`${origin}/#m/doc/${documentId}`, {
        waitUntil: "domcontentloaded",
      });
      await admin.reload({ waitUntil: "domcontentloaded" });
      await verify(
        `${who} (canvas, ${theme}${admin.viewportSize()?.width === PHONE.width ? ", phone" : ""}): the file draws as an illustration figure`,
        async () => {
          await expect(admin.locator(CANVAS_DRAWING).first()).toBeVisible({
            timeout: 120000,
          });
        },
      );
      return admin.evaluate(drawnAgainst, {
        selector: CANVAS_DRAWING,
        still,
        frame,
      });
    };
    // The canvas drawing's name: the still's own while it shows; once the live figure covers
    // it (the still hidden from assistive technology), the live host's, the title then the hint.
    const liveName = `${title}${/[.!?]$/.test(title) ? "" : "."} ${LIVE_KEY_HINT}`;
    const namedAsTitle = (drawn) =>
      (drawn.live === "live" || drawn.live === "drawn") && drawn.stillHidden
        ? drawn.label === null && drawn.liveLabel === liveName
        : drawn.label === title;
    const canvasCheck = (where, drawn) =>
      check(
        `${who} (canvas, ${where}): the drawing is the still derived from the model (its viewBox, parts ${drawn.stillParts?.join(", ")} and path geometry; not the click frame), with a size`,
        drawn.found &&
          drawn.tag === "svg" &&
          drawn.size[0] > 0 &&
          drawn.size[1] > 0 &&
          drawn.viewBox === drawn.stillViewBox &&
          namedAsTitle(drawn) &&
          drawn.stillParts.length > 0 &&
          JSON.stringify(drawn.parts) === JSON.stringify(drawn.stillParts) &&
          drawn.paths > 0 &&
          drawn.isStill &&
          !drawn.isFrame,
        JSON.stringify(drawn),
      );
    const canvasLight = await openCanvas(LIGHT);
    check(
      `${who} (canvas): the page applies the theme ${LIGHT}`,
      (await appliedTheme(admin)) === LIGHT,
      await appliedTheme(admin),
    );
    canvasCheck(LIGHT, canvasLight);
    await shot(admin, "figure-model-canvas");

    // 4. A document embeds the file; its reading view draws the still as the embed's picture.
    const reused = await mcp.call("document_create", {
      title: `E2E figure model embed ${suffix}`,
      from: {
        kind: "text",
        text: `# Figure model ${suffix}\n\nThe crate below is a figure model.\n\n::diagram{ref="ws/${documentId}"}\n`,
      },
    });
    const docId = reused.value.document?.id;
    check(
      `${who} (MCP): document_create saves a document that embeds the figure`,
      !reused.isError && Boolean(docId),
      JSON.stringify(reused.value).slice(0, 300),
    );
    const embed = `[data-slot="document-embed"][data-embed-directive="diagram"][data-embed-document="${documentId}"]`;
    await admin.goto(`${origin}/#m/doc/${docId}`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    const figure = admin
      .locator('[data-slot="document-figure"][data-figure="ready"]')
      .filter({ has: admin.locator(embed) });
    const picture = figure.locator("img").first();
    await verify(
      `${who} (document): the embed draws as a loaded picture in the reading view`,
      async () => {
        await expect(figure).toHaveCount(1, { timeout: 120000 });
        await expect(picture).toBeVisible({ timeout: 120000 });
        await expect
          .poll(() =>
            picture.evaluate(
              (img) =>
                img.complete && img.naturalWidth > 0 && img.naturalHeight > 0,
            ),
          )
          .toBe(true);
      },
    );
    const inDocument = await admin.evaluate(drawnAgainst, {
      selector: `[data-slot="document-figure"][data-figure="ready"] ${embed} img`,
      still,
      frame,
    });
    const pictureCheck = (where, drawn) =>
      check(
        `${who} (${where}): the embed's picture is the figure's still (parts ${drawn.stillParts?.join(", ")} and path geometry; not the click frame), with a size`,
        drawn.found &&
          drawn.tag === "img" &&
          drawn.size[0] > 0 &&
          drawn.size[1] > 0 &&
          drawn.picture?.svgUrl &&
          drawn.picture?.status === 200 &&
          drawn.picture?.type?.includes("image/svg+xml") &&
          drawn.picture?.valid &&
          drawn.picture?.loaded &&
          JSON.stringify(drawn.parts) === JSON.stringify(drawn.stillParts) &&
          drawn.paths > 0 &&
          drawn.isStill &&
          !drawn.isFrame,
        JSON.stringify(drawn),
      );
    pictureCheck("document", inDocument);
    await picture.scrollIntoViewIfNeeded();
    await shot(admin, "figure-model-document");

    // 5. Print: the PDF export (print dialog stubbed), read under print media.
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
    await admin.evaluate(() => {
      window.__e2eFigurePrint = { printBefore: window.print, paper: null };
      window.print = () => {
        window.__e2eFigurePrint.paper = "asked";
      };
    });
    let printed = null;
    try {
      const exportButton = admin
        .locator('[data-slot="diagram-toolbar"]')
        .getByRole("button", { name: "Export", exact: true });
      if (await exportButton.isVisible()) await exportButton.click();
      else {
        await admin.getByRole("button", { name: "Document options" }).click();
        await admin
          .getByRole("menuitem", { name: "Export", exact: true })
          .click();
      }
      const pdf = admin.getByRole("menuitem", { name: "PDF", exact: true });
      await expect(pdf).toBeEnabled({ timeout: 60000 });
      await pdf.click();
      await verify(
        `${who} (print): the PDF export asks for the print dialog`,
        () =>
          admin.waitForFunction(
            () => window.__e2eFigurePrint.paper === "asked",
            null,
            { timeout: 120000 },
          ),
      );
      await admin.emulateMedia({ media: "print" });
      const onPaper = `[data-slot="document-print-surface"] .pagedjs_page ${embed} img`;
      const paperPicture = admin.locator(onPaper).first();
      await verify(
        `${who} (print): the figure is on the laid-out pages as a loaded picture`,
        async () => {
          await expect(paperPicture).toBeAttached({ timeout: 120000 });
          await expect
            .poll(() =>
              paperPicture.evaluate(
                (img) =>
                  img.complete && img.naturalWidth > 0 && img.naturalHeight > 0,
              ),
            )
            .toBe(true);
        },
      );
      printed = await admin.evaluate(drawnAgainst, {
        selector: onPaper,
        still,
        frame,
      });
      await paperPicture.scrollIntoViewIfNeeded().catch(() => {});
      await shot(admin, "figure-model-print");
    } finally {
      await admin.emulateMedia({ media: null });
      await admin.evaluate(() => {
        window.dispatchEvent(new Event("afterprint"));
        if (window.__e2eFigurePrint)
          window.print = window.__e2eFigurePrint.printBefore;
        delete window.__e2eFigurePrint;
      });
    }
    pictureCheck("print", printed);

    // The canvas in dark and at phone width draws the same still.
    const canvasDark = await openCanvas(DARK);
    check(
      `${who} (canvas): the page applies the theme ${DARK}`,
      (await appliedTheme(admin)) === DARK,
      await appliedTheme(admin),
    );
    canvasCheck(DARK, canvasDark);
    await shot(admin, "figure-model-canvas-dark");
    await admin.setViewportSize(PHONE);
    const canvasPhone = await openCanvas(LIGHT);
    canvasCheck(`${LIGHT}, phone ${PHONE.width}`, canvasPhone);
    await shot(admin, "figure-model-canvas-phone");
  } finally {
    if (viewportBefore) await admin.setViewportSize(viewportBefore);
    await restoreTheme(admin, themeBefore);
    if (key.body?.key?.id)
      await api(admin, "DELETE", `/api/v1/me/api-keys/${key.body.key.id}`);
  }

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
