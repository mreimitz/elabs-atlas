import { chromium } from "@playwright/test";

/**
 * A 20-page text PDF for the import proof of DG-388 (`pnpm smoke:convert`), printed by Chromium
 * from generated generic content (no real document), with the traps a real handbook has: a
 * cover with a subtitle, a contents page, a running header and a "Page N" footer on every page,
 * 6 numbered chapters and 17 numbered sections, paragraphs split by page breaks, and a 30-row
 * table that breaks across two pages with its header row repeated, beside four short tables.
 *
 * Returns `{ bytes, outline, tables, header }`: `outline` is the contents as written
 * (`[{ title, sections: [title] }]`), `tables` each table's first header cell and row count
 * (`{ first, rows }`; its rows read `<first> item <n>`), `header` the running header's text.
 */
export async function twentyPagePdf() {
  const words =
    "the service reads each request and records its outcome before the next step begins while operators review the queue and adjust the limits for every region during the quarter".split(
      " ",
    );
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const paragraph = (count) =>
    `<p>${Array.from(
      { length: count },
      () => words[Math.floor(next() * words.length)],
    )
      .join(" ")
      .replace(/^./, (c) => c.toUpperCase())}.</p>`;
  const header = "Operations handbook - internal draft";
  const chapters = [
    ["Scope and purpose", ["Audience", "Terms used"]],
    ["Current platform", ["Services", "Known limits", "Support hours"]],
    ["Target architecture", ["Principles", "Components", "Data stores"]],
    ["Data flows", ["Inbound traffic", "Batch exchange", "Retention"]],
    ["Operations", ["Monitoring", "Incidents", "Changes"]],
    ["Roadmap", ["Next quarter", "Open questions", "Sign-off"]],
  ];
  const outline = chapters.map(([title, sections], c) => ({
    title: `${c + 1} ${title}`,
    sections: sections.map((section, s) => `${c + 1}.${s + 1} ${section}`),
  }));
  const tables = [];
  const table = (first, rows) => {
    tables.push({ first, rows });
    const head = [first, "Owner", "Limit"];
    return `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${Array.from(
      { length: rows },
      (_, r) =>
        `<tr><td>${first} item ${r + 1}</td><td>Team ${(r % 6) + 1}</td><td>${(r + 1) * 40}</td></tr>`,
    ).join("")}</tbody></table>`;
  };
  let body = `<section class="cover"><div class="title">Operations handbook</div><div class="subtitle">How the platform team runs the shared services</div></section>`;
  body += `<section class="contents"><div class="contents-title">Contents</div>${outline
    .map(
      (chapter) =>
        `<div>${chapter.title}</div>${chapter.sections.map((s) => `<div class="indent">${s}</div>`).join("")}`,
    )
    .join("")}</section>`;
  outline.forEach((chapter, c) => {
    body += `<h1>${chapter.title}</h1>${paragraph(70)}`;
    chapter.sections.forEach((section, s) => {
      body += `<h2>${section}</h2>`;
      for (let p = 0; p < 4; p += 1) body += paragraph(110);
      if (c === 2 && s === 1) body += table("Component", 30);
      else if (s === 0 && c % 2 === 1) body += table(`Register ${c + 1}`, 5);
    });
  });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{font-family:Helvetica,Arial,sans-serif;font-size:10.5pt;line-height:1.45;margin:0}
.cover{page-break-after:always;padding-top:80mm}.cover .title{font-size:30pt;font-weight:bold}.cover .subtitle{font-size:16pt;margin-top:8pt}
.contents{page-break-after:always}.contents-title{font-size:18pt;font-weight:bold;margin-bottom:10pt}.contents .indent{padding-left:12mm}
h1{font-size:20pt;page-break-before:always;margin-top:0}.contents+h1{page-break-before:avoid}h2{font-size:14pt;margin-top:16pt}
table{border-collapse:collapse;margin:10pt 0}td,th{border:1px solid #333;padding:3pt 6pt}thead{display:table-header-group}tr{page-break-inside:avoid}
</style></head><body>${body}</body></html>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    const bytes = await page.pdf({
      format: "A4",
      margin: { top: "22mm", bottom: "20mm", left: "20mm", right: "20mm" },
      displayHeaderFooter: true,
      headerTemplate: `<div style="font-size:8pt;width:100%;text-align:right;margin-right:20mm">${header}</div>`,
      footerTemplate: `<div style="font-size:8pt;width:100%;text-align:center">Page <span class="pageNumber"></span></div>`,
    });
    return { bytes, outline, tables, header };
  } finally {
    await browser.close();
  }
}
