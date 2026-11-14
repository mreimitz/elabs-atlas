#!/usr/bin/env node
// RS-26 study 8: screenshots of one scene of each type, to look at the stand-ins.
//   node scripts/spikes/rs26/study8-shots.mjs <site> <outDir>
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { extname } from "node:path";
import { chromium } from "@playwright/test";

const [site, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  try {
    const body = await readFile(`${site}${path}`);
    res
      .writeHead(200, {
        "content-type": extname(path) === ".png" ? "image/png" : "text/html",
      })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(5294, "127.0.0.1");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1120 } });
await page.goto("http://127.0.0.1:5294/inline.html");
await page.waitForFunction(() => window.__ready);
const seen = new Set();
const length = await page.evaluate(() => window.story.length);
for (let i = 0; i < length; i += 1) {
  const type = await page.evaluate((n) => window.story.typeAt(n), i);
  if (seen.has(type) && !(type === "slide" && seen.size < 9 && i % 4 === 0))
    continue;
  seen.add(type);
  await page.evaluate((n) => window.story.go(n), i);
  await page.screenshot({
    path: `${out}/${String(i).padStart(2, "0")}-${type}.png`,
  });
}
await page.evaluate(() => window.story.openMap());
await page.screenshot({ path: `${out}/map.png` });
await browser.close();
server.close();
