/**
 * DG-560: a chart leaves Atlas from the Export menu of its page.
 *
 * A person who may only read the chart has the menu; its author has it too while reading, and not
 * in Edit. The reader takes every file: the PNG and the SVG at the chosen width and in the chosen
 * theme, the PDF as one page of the chart's size with its words as text, the data as CSV, and the
 * offline page. Each file but the CSV is recorded for the revision on screen.
 *
 * The offline page is then opened from disk in a browser without a network, in both themes, on a
 * desktop and on a phone: it draws the chart, walks its steps, shows its data and source, fits
 * the window and asks for nothing outside the file.
 *
 * An assistant with the reader's key gets the same chart drawn by the render service: a link that
 * opens in the reader's browser and in no one else's, and the data as CSV.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";
import { pdfPageCount } from "../../../services/render/service.mjs";
import { diagramPicturePageUrl } from "../../../server/managed/story-exports.mjs";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";
import { labelsThatMeet } from "./chart-place-walk.mjs";
import { pdfPageExtents } from "./pdf-page-extent.mjs";
import { pdfSays, pdfText } from "./pdf-text.mjs";

/** What the default starter (`chart-only`) says. */
const HEADLINE = "2 of 6 regions ended the year below the 90 % target";
const SOURCE = "Source: sample data.";
const STEPS = [
  "Six regions, one year",
  "The target",
  "The one going the wrong way",
];
const CSV_HEAD = "Month,Region,On-time delivery (%)";
const CSV_ROWS = 72;

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
/** CSS pixels are 1/96 inch, PDF points 1/72. */
const POINTS = 72 / 96;

export async function runChartExportWalk(
  origin,
  {
    browser,
    admin: author,
    adminName: authorName,
    reader,
    readerName,
    api,
    check,
    verify,
    shot,
    personalRootId,
    ownPrincipal,
    folderPrincipal,
    mcpClient,
    renderService,
    skip,
    evidence,
  },
) {
  const who = authorName.split(" ")[0];
  const readerWho = readerName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  const self = await ownPrincipal(author, rootId);
  const second = await folderPrincipal(author, rootId, readerName);
  check(
    `Setup: ${who} finds both people as grant principals`,
    Boolean(self?.objectId && second?.objectId),
  );
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `Chart export ${stamp}`,
    accessMode: "restricted",
    owners: [self],
    grants: [
      { principal: self, role: "folder-owner" },
      { principal: second, role: "reader" },
    ],
  });
  const created = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Exported chart ${stamp}`,
    kind: "chart",
    yaml: CHART_STARTERS["chart-only"],
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart in a folder ${readerWho} may read`,
    created.status === 201 && typeof created.body?.id === "string",
    `${folder.status} ${created.status} ${created.body?.code ?? ""}`,
  );
  const chartId = created.body?.id;
  const revisionId = created.body?.headRevisionId;
  const slug = `exported-chart-${stamp}`;
  // DG-343: a diagram beside the chart, for its picture page and its assistant's picture.
  const diagramTitle = `Pictured diagram ${stamp}`;
  const diagram = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: diagramTitle,
    kind: "diagram",
    yaml: `diagram: "1"\ntitle: ${diagramTitle}\nnodes:\n  - { id: shop, title: Shop }\n  - { id: desk, title: Desk }\nedges:\n  - { from: shop, to: desk }\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a diagram in the same folder`,
    diagram.status === 201 && typeof diagram.body?.id === "string",
    `${diagram.status} ${diagram.body?.code ?? ""}`,
  );
  const diagramId = diagram.body?.id;
  const diagramRevision = diagram.body?.headRevisionId;

  const open = async (page, name) => {
    await page.goto(`${origin}/#m/doc/${chartId}`, {
      waitUntil: "domcontentloaded",
    });
    await verify(`${name}: the chart's page draws the sheet`, () =>
      expect(
        page.locator(
          '[data-slot="chart-asset-view"][data-state="ready"] [data-part="chart-headline"]',
        ),
      ).toHaveText(HEADLINE, { timeout: 60000 }),
    );
  };
  const button = (page) => page.locator('[data-slot="chart-export"]');

  // The author: Export while reading, none in Edit.
  await open(author, who);
  await verify(`${who}: the chart's bar offers Export while reading`, () =>
    expect(button(author)).toHaveAccessibleName("Export", { timeout: 30000 }),
  );
  const toggle = author.locator('[data-slot="managed-document-edit"]');
  await toggle.click();
  await verify(`${who}: Edit offers no Export`, async () => {
    await expect(
      author.locator('[data-slot="chart-asset-view"][data-state="edit"]'),
    ).toBeVisible({ timeout: 60000 });
    await expect(button(author)).toHaveCount(0);
  });
  await toggle.click();
  await verify(`${who}: Export is back after Edit`, () =>
    expect(button(author)).toBeVisible({ timeout: 60000 }),
  );

  // The reader takes the files.
  await open(reader, readerWho);
  const item = (name) => reader.getByRole("menuitem", { name, exact: true });
  const openMenu = async () => {
    // A choice closes the menu. Until it has faded out (about 150 ms) it takes a press on its own
    // button as one outside it and closes again, so the next press waits for it to be gone.
    await expect(reader.getByRole("menu")).toHaveCount(0);
    await button(reader).click();
    await expect(item("PNG")).toBeEnabled({ timeout: 60000 });
  };
  /** Opens the menu and chooses the width and the theme; the menu stays open. */
  const choose = async (width, theme) => {
    await openMenu();
    for (const name of [width, theme]) {
      const option = reader.getByRole("menuitemradio", { name, exact: true });
      await option.click();
      await expect(option).toBeChecked();
    }
  };
  const recorded = () =>
    reader.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        response.url().endsWith(`/api/v1/documents/${chartId}/export-records`),
      { timeout: 120000 },
    );
  const checkRecord = async (response, format) => {
    const body = await response.json().catch(() => null);
    check(
      `${readerWho}: the ${format} export is recorded for the revision on screen`,
      response.status() === 201 &&
        body?.format === format &&
        body?.revisionId === revisionId,
      `${response.status()} ${JSON.stringify(body)?.slice(0, 200)}`,
    );
  };
  /** Clicks a file of the open menu: its name and bytes; its record is checked when it has one. */
  const take = async (name, format) => {
    const [saved, response] = await Promise.all([
      reader.waitForEvent("download", { timeout: 120000 }),
      format ? recorded() : null,
      item(name).click(),
    ]);
    const file = saved.suggestedFilename();
    const path = join(evidence, `chart-export-${file}`);
    await saved.saveAs(path);
    if (format) await checkRecord(response, format);
    return { file, bytes: readFileSync(path) };
  };

  await openMenu();
  await verify(`${readerWho}: the menu holds every file`, async () => {
    for (const name of [
      "PNG",
      "SVG",
      "PDF",
      "Interactive HTML",
      "Data (CSV)",
      "Copy as PNG",
    ])
      await expect(item(name)).toHaveCount(1);
  });
  await shot(reader, "chart-export-menu");
  await reader.keyboard.press("Escape");
  await verify(`${readerWho}: Escape gives the focus back to Export`, () =>
    expect(button(reader)).toBeFocused(),
  );

  await choose("Phone", "Dark");
  const png = await take("PNG", "png");
  await choose("Full page", "Light");
  const svg = await take("SVG", "svg");
  const svgText = svg.bytes.toString("utf8");
  check(
    `${readerWho}: the pictures are named after the chart`,
    png.file === `${slug}.png` && svg.file === `${slug}.svg`,
    `${png.file} ${svg.file}`,
  );
  check(
    `${readerWho}: the SVG is as wide as the page and holds the chart's words`,
    /<svg\b[^>]*\bwidth="960(?:px)?"/.test(svgText) &&
      svgText.includes(HEADLINE) &&
      svgText.includes(SOURCE),
    svgText.slice(0, 200),
  );
  const outside = svgText.match(
    /(?:\b(?:href|src)=["']|url\(["']?)(?:https?:)?\/\/[^"')]*/g,
  );
  check(
    `${readerWho}: the SVG loads nothing from outside`,
    outside === null,
    outside?.slice(0, 3).join(" "),
  );

  // The PDF: the print dialog is the browser's, so the walk answers for it and prints the page
  // as the dialog would.
  await choose("Full page", "Light");
  await reader.evaluate(() => {
    window.__e2eChartPrint = { before: window.print, asked: false };
    window.print = () => {
      window.__e2eChartPrint.asked = true;
    };
  });
  try {
    const [response] = await Promise.all([recorded(), item("PDF").click()]);
    await checkRecord(response, "pdf");
    await verify(`${readerWho}: PDF asks for the print dialog`, () =>
      reader.waitForFunction(() => window.__e2eChartPrint.asked, null, {
        timeout: 120000,
      }),
    );
    const stage = await reader
      .locator('[data-part="chart-export"]')
      .boundingBox();
    const pdf = await reader.pdf({
      preferCSSPageSize: true,
      printBackground: true,
    });
    writeFileSync(join(evidence, "chart-export.pdf"), pdf);
    const [extent] = pdfPageExtents(pdf);
    const pages = pdfPageCount(pdf);
    // Chromium rounds a page to whole points.
    check(
      `${readerWho}: the PDF is one page of the chart's size`,
      pages === 1 &&
        Math.abs(extent.width - 960 * POINTS) <= 1.5 &&
        Math.abs(extent.height - Math.ceil(stage?.height ?? 0) * POINTS) <= 1.5,
      `${pages} pages, ${JSON.stringify(extent)}, drawn ${JSON.stringify(stage)}`,
    );
    const words = pdfText(pdf).pages.join("\n");
    check(
      `${readerWho}: the PDF holds the chart's words as text and its lines as lines`,
      pdfSays(words, HEADLINE) &&
        pdfSays(words, SOURCE) &&
        extent?.strokes >= 6,
      `${extent?.strokes} strokes; ${words.slice(0, 200)}`,
    );
  } finally {
    await reader.evaluate(() => {
      window.dispatchEvent(new Event("afterprint"));
      window.print = window.__e2eChartPrint.before;
      delete window.__e2eChartPrint;
    });
  }
  await verify(
    `${readerWho}: the page is the chart's page again after the print`,
    async () => {
      await expect(reader.locator('[data-part="chart-export"]')).toHaveCount(0);
      await expect(button(reader)).toBeVisible();
    },
  );

  await openMenu();
  const csv = await take("Data (CSV)");
  const csvText = csv.bytes.toString("utf8");
  // The first character is the mark that tells a spreadsheet the file is UTF-8.
  const lines = csvText.slice(1).split("\r\n");
  check(
    `${readerWho}: the CSV holds the chart's columns and every row`,
    csv.file.endsWith(".csv") &&
      csvText.charCodeAt(0) === 0xfeff &&
      lines[0] === CSV_HEAD &&
      lines[1] === "2026-01,North,91" &&
      lines.length === CSV_ROWS + 1,
    `${csv.file}: ${lines.length} lines, ${lines.slice(0, 2).join(" | ")}`,
  );

  const offlinePages = [];
  for (const theme of ["light", "dark"]) {
    await choose("Full page", theme === "dark" ? "Dark" : "Light");
    const { file, bytes } = await take("Interactive HTML", "html");
    check(
      `${readerWho}: the offline page (${theme}) is named after the chart`,
      file === `${slug}.atlas.html`,
      file,
    );
    // Both downloads have one name: each theme keeps a file of its own.
    const path = join(evidence, `chart-export-${theme}.html`);
    writeFileSync(path, bytes);
    offlinePages.push({ theme, path });
  }

  // Without a network, from disk.
  const asked = [];
  const problems = [];
  for (const { theme, path } of offlinePages)
    for (const [device, viewport] of [
      ["desktop", DESKTOP],
      ["phone", PHONE],
    ]) {
      const dark = theme === "dark";
      const context = await browser.newContext({
        offline: true,
        viewport,
        // The opposite of the file's theme: the page keeps the theme it was saved in.
        colorScheme: dark ? "light" : "dark",
      });
      try {
        const page = await context.newPage();
        page.on("request", (request) => {
          if (!/^(file|data|blob):/.test(request.url()))
            asked.push(request.url());
        });
        page.on("pageerror", (error) => problems.push(error.message));
        page.on("console", (message) => {
          if (message.type() === "error") problems.push(message.text());
        });
        await page.goto(pathToFileURL(path).href);
        await readOffline(page, {
          name: `The offline page (${theme}, ${device})`,
          dark,
          check,
          verify,
          shot: (view) =>
            shot(page, `chart-offline-${theme}-${device}-${view}`),
        });
      } finally {
        await context.close();
      }
    }
  check(
    "The offline page asks the network for nothing",
    asked.length === 0,
    asked.slice(0, 5).join(", "),
  );
  check(
    "The offline page reports no error",
    problems.length === 0,
    problems.slice(0, 3).join(" | "),
  );

  // DG-343: the page the render service draws a diagram's picture from, in the reader's own
  // browser: the revision as the app draws it, then the page reports ready.
  await reader.goto(
    `${origin}${diagramPicturePageUrl(diagramId, { revisionId: diagramRevision, width: "full", theme: "light" })}`,
    { waitUntil: "domcontentloaded" },
  );
  await verify(
    `${readerWho}: the diagram's picture page draws the revision and reports ready`,
    async () => {
      await expect(
        reader.locator(
          '[data-slot="diagram-picture"][data-state="figure"] [data-scene="diagram"] img',
        ),
      ).toBeVisible({ timeout: 60000 });
      await expect(reader.locator("html")).toHaveAttribute(
        "data-render-state",
        "ready",
        { timeout: 60000 },
      );
    },
  );
  await shot(reader, "diagram-picture-page");

  const drawn = await assistantPicture();

  // An empty page reads the PNG: no page's policy has a say in it.
  const blank = await browser.newContext();
  try {
    const facts = await pictureFacts(await blank.newPage(), png.bytes);
    check(
      `${readerWho}: the PNG is a phone's width at double size, on the dark background`,
      facts.width === 780 && facts.height > 780 && facts.light < 0.35,
      JSON.stringify(facts),
    );
    if (drawn) {
      const same = await pictureFacts(await blank.newPage(), drawn.bytes);
      check(
        `${readerWho}'s assistant: the picture is a phone's width, on the dark background, of the size the answer names`,
        same.width === drawn.width &&
          same.height === drawn.height &&
          same.height > same.width &&
          same.light < 0.35,
        `${JSON.stringify(same)}, answered ${drawn.width} x ${drawn.height}`,
      );
    }
  } finally {
    await blank.close();
  }

  /** The chart through MCP with the reader's key: its CSV, and its picture when one was drawn. */
  async function assistantPicture() {
    const key = await api(reader, "POST", "/api/v1/me/api-keys", {
      name: `Chart export ${stamp}`,
      validity: "7d",
    });
    let pictureUrl = null;
    try {
      const mcp = mcpClient(origin, key.body?.secret);
      await mcp.initialize();
      await mcp.initialized();
      const data = await mcp.call("chart", {
        verb: "read",
        documentId: chartId,
        as: "csv",
      });
      check(
        `${readerWho}'s assistant: reads the same rows as the CSV file`,
        !data.isError &&
          data.value.csv?.replace(/^\uFEFF/, "").trimEnd() ===
            csvText.slice(1).trimEnd(),
        JSON.stringify(data.value).slice(0, 200),
      );
      await assistantDiagramPicture(mcp, key.body?.secret);
      const answer = await mcp.call("chart", {
        verb: "render",
        documentId: chartId,
        width: "phone",
        theme: "dark",
      });
      if (!renderService) {
        check(
          `${readerWho}'s assistant: without a render service a picture answers render-unavailable (documented)`,
          answer.isError &&
            JSON.stringify(answer.value).includes("render-unavailable"),
          JSON.stringify(answer.value).slice(0, 200),
        );
        skip(
          "A chart's picture for an assistant: the walk's server has no render service (ATLAS_RENDER_SERVICE_URL and ATLAS_RENDER_SERVICE_TOKEN unset), so only the documented render-unavailable was proven",
        );
        return null;
      }
      const { imageUrl, width, height } = answer.value;
      pictureUrl = imageUrl;
      check(
        `${readerWho}'s assistant: gets a link to the picture of the revision on screen`,
        !answer.isError &&
          answer.value.revisionId === revisionId &&
          typeof imageUrl === "string",
        JSON.stringify(answer.value).slice(0, 200),
      );
      const mine = await openPicture(reader, imageUrl);
      const other = await openPicture(author, imageUrl);
      const keyed = await fetch(imageUrl, {
        headers: { authorization: `Bearer ${key.body.secret}` },
      });
      const keyedBytes = Buffer.from(await keyed.arrayBuffer());
      check(
        `${readerWho}'s assistant: the link opens the same picture with the API key`,
        keyed.status === 200 &&
          keyed.headers.get("content-type") === "image/png" &&
          keyedBytes.equals(Buffer.from(mine.data ?? "", "base64")),
        `${keyed.status} ${keyed.headers.get("content-type")}`,
      );
      check(
        `${readerWho}: the link opens the picture in their browser`,
        mine.status === 200 && mine.type === "image/png",
        `${mine.status} ${mine.type}`,
      );
      check(
        `${who}: the same link answers 404, although they own the chart`,
        other.status === 404,
        `${other.status} ${other.type}`,
      );
      const bytes = Buffer.from(mine.data, "base64");
      writeFileSync(join(evidence, "chart-export-assistant.png"), bytes);
      return { bytes, width, height };
    } finally {
      if (key.body?.key?.id)
        await api(reader, "DELETE", `/api/v1/me/api-keys/${key.body.key.id}`);
      if (pictureUrl) {
        const ended = await fetch(pictureUrl, {
          headers: { authorization: `Bearer ${key.body.secret}` },
        });
        await ended.arrayBuffer();
        check(
          `${readerWho}'s assistant: once the key is revoked, the same link answers 401`,
          ended.status === 401,
          String(ended.status),
        );
      }
    }
  }

  /**
   * DG-343: the diagram's picture through MCP with the reader's key. The link opens in the
   * reader's signed-in browser only: the API key is refused (401) while the switch for keys is
   * off, and the diagram's owner gets 404.
   */
  async function assistantDiagramPicture(mcp, secret) {
    const answer = await mcp.call("diagram_render", {
      picture: true,
      documentId: diagramId,
      width: "phone",
      theme: "dark",
    });
    if (!renderService) {
      check(
        `${readerWho}'s assistant: without a render service a diagram's picture answers render-unavailable (documented)`,
        answer.isError &&
          JSON.stringify(answer.value).includes("render-unavailable"),
        JSON.stringify(answer.value).slice(0, 200),
      );
      skip(
        "A diagram's picture for an assistant: the walk's server has no render service (ATLAS_RENDER_SERVICE_URL and ATLAS_RENDER_SERVICE_TOKEN unset), so only the documented render-unavailable and the picture page were proven",
      );
      return;
    }
    const { imageUrl, width, height } = answer.value ?? {};
    check(
      `${readerWho}'s assistant: gets a link to the diagram's picture of its head revision`,
      !answer.isError &&
        answer.value.revisionId === diagramRevision &&
        typeof imageUrl === "string",
      JSON.stringify(answer.value).slice(0, 200),
    );
    if (typeof imageUrl !== "string") return;
    const mine = await openPicture(reader, imageUrl);
    const other = await openPicture(author, imageUrl);
    const keyed = await fetch(imageUrl, {
      headers: { authorization: `Bearer ${secret}` },
    });
    await keyed.arrayBuffer();
    check(
      `${readerWho}: the diagram's link opens the picture in their browser`,
      mine.status === 200 && mine.type === "image/png",
      `${mine.status} ${mine.type}`,
    );
    check(
      `${readerWho}'s assistant: the API key cannot open the diagram's link (401)`,
      keyed.status === 401,
      String(keyed.status),
    );
    check(
      `${who}: the diagram's link answers 404, although they own the diagram`,
      other.status === 404,
      `${other.status} ${other.type}`,
    );
    const bytes = Buffer.from(mine.data ?? "", "base64");
    writeFileSync(join(evidence, "diagram-picture-assistant.png"), bytes);
    const blank = await browser.newContext();
    try {
      const facts = await pictureFacts(await blank.newPage(), bytes);
      check(
        `${readerWho}'s assistant: the diagram's picture is of the size the answer names, on the dark background`,
        facts.width === width && facts.height === height && facts.light < 0.35,
        `${JSON.stringify(facts)}, answered ${width} x ${height}`,
      );
    } finally {
      await blank.close();
    }
  }
}

/** What a picture's link answers in the browser of the person signed in on `page`. */
function openPicture(page, imageUrl) {
  const { pathname, search } = new URL(imageUrl);
  return page.evaluate(async (path) => {
    const response = await fetch(path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return {
      status: response.status,
      type: response.headers.get("content-type"),
      data: btoa(text),
    };
  }, pathname + search);
}

/** The offline page as a reader uses it: the chart, its steps by keyboard, its data. */
export async function readOffline(page, { name, dark, check, verify, shot }) {
  const sheet = page.locator('[data-part="chart-sheet"]').first();
  await verify(`${name} draws the chart and its source`, async () => {
    await expect(sheet.locator('[data-part="chart-headline"]')).toHaveText(
      HEADLINE,
      { timeout: 60000 },
    );
    await expect(
      sheet.locator('[data-part="chart-plot"] svg').first(),
    ).toBeVisible({ timeout: 60000 });
    await expect(sheet).toContainText(SOURCE);
  });
  const light = await sheet.evaluate((element) => {
    const context = document.createElement("canvas").getContext("2d");
    context.fillStyle = getComputedStyle(element).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return (r + g + b) / 765;
  });
  check(
    `${name} keeps the theme it was saved in`,
    dark ? light < 0.35 : light > 0.8,
    `lightness ${light}`,
  );
  const checkFits = async (what) => {
    const [content, window] = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.clientWidth,
    ]);
    check(
      `${name} fits the window with its ${what}`,
      content <= window,
      `${content} in ${window}`,
    );
  };
  await checkFits("chart");
  // The whole sheet at once: labels of neighbouring small panels keep apart too.
  await verify(`${name} keeps the dates of its small panels apart`, () =>
    expect
      .poll(() => sheet.evaluateAll(labelsThatMeet), { timeout: 15000 })
      .toEqual([]),
  );
  await shot("chart");

  const steps = page.locator("[data-walkthrough-step]");
  const caption = page.locator('[data-part="chart-walkthrough-caption"]');
  await verify(`${name} walks the chart's steps by keyboard`, async () => {
    await page.locator('[data-walkthrough="start"]').focus();
    await page.keyboard.press("Enter");
    await expect(steps).toHaveCount(STEPS.length);
    for (const [index, title] of STEPS.entries()) {
      if (index > 0) await page.keyboard.press("ArrowRight");
      await expect(caption).toContainText(title);
    }
  });
  await shot("last-step");

  await page.locator('[data-chart-view="data"]').click();
  const table = page.locator('[data-part="chart-data-table"]');
  await verify(`${name} shows the numbers as a table`, async () => {
    await expect(table.getByRole("columnheader").first()).toHaveText("Month");
    await expect(table).toContainText("North");
    await expect(table).toContainText("91");
  });
  await checkFits("table");
  await shot("data");
}

/** A PNG's size in pixels, and how light its first corner is, 0 to 1. */
function pictureFacts(page, bytes) {
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const [r, g, b] = context.getImageData(4, 4, 1, 1).data;
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      light: (r + g + b) / 765,
    };
  }, bytes.toString("base64"));
}
