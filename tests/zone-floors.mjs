/**
 * DG-118 deliverable 118-A: browser reproduction of zone size floors (a zone's React Flow
 * node box larger than its drawn frame) against the hosted mode, nothing mocked.
 *
 *   node tests/zone-floors.mjs [--origin <url>] [--evidence <dir>] [--only <seq,...>]
 *
 * Without --origin it starts `pnpm dev:managed --ephemeral --port 0 --json` (a throwaway
 * PostgreSQL container, temporary state, removed afterwards; see
 * scripts/tests/helpers/managed-dev-harness.mjs), signs in as Bea through the development
 * sign-in, saves an "Order platform" architecture diagram through POST /api/v1/documents
 * and opens it. --origin walks an already running `pnpm dev:managed --ephemeral` instead
 * (it only adds one diagram to Bea's Personal folder).
 *
 * After every step of each click sequence (reloaded between sequences) it reads, for every
 * zone: the React Flow node box (offsetWidth/offsetHeight of `.react-flow__node`), the drawn
 * frame (`[data-slot="arch-zone"]` offsetWidth/offsetHeight), the content need (lowest and
 * rightmost child edge plus the 16 px padding) and the slack (box minus need). It exits 1
 * when, at any step, a zone's box exceeds its drawn frame by more than 24 px, or a zone is
 * more than 24 px larger than the same zone in the fresh layout of the same document state
 * (a stale floor outliving its layout). It prints every measured number.
 * Screenshots go to `--evidence` (default .local/evidence/zone-floors, not committed).
 *
 * Sequences (`--only`): orderFold, orderStory, orderLens, orderEdit, orderSink, orderWindow
 * on an "Order platform" (edge zone, cloud zone with authored `direction: LR` and sibling
 * zones, a note on a zone, a warehouse zone) and bandFold/Story/Lens/Edit, bandTbFold/Story/
 * Edit/FoldEdit/FoldSwitch/Sink/Window on a peer-band estate (a one-node zone beside a
 * three-node zone, authored top to bottom: the sibling's height is the one-node zone's
 * floor). Edits paste the whole YAML into the open editor and wait for the autosave; each
 * edit compares the live layout with a reload of the saved text.
 *
 * STATUS 2026-10-10 (118-A): no sequence reproduces a node box outgrowing its frame; the
 * script exits 0. The frame element is the node's own full-size child, so box and frame are
 * the same size by construction; the check stays as the regression guard for 118-B.
 */
const ORDER_PLATFORM = `diagram: "1"
title: Order platform (zone floors)
direction: LR
zones:
  - id: edge
    owner: customer
    kind: trust-boundary
    title: Public edge
    children:
      - id: gateway
        icon: lucide/server
        title: API gateway
  - id: cloud
    owner: saas
    kind: cloud-account
    provider: aws
    title: Cloud
    direction: LR
    children:
      - id: services
        kind: cluster
        title: Order services
        children:
          - id: api
            icon: aws/lambda
            title: Order API
          - id: worker
            icon: lucide/cog
            title: Order worker
      - id: data
        kind: generic
        title: Data
        children:
          - id: orders
            type: datastore
            icon: lucide/database
            title: Orders DB
          - id: events
            type: queue
            icon: lucide/radio
            title: Order events
  - id: warehouse
    owner: partner
    kind: datacenter
    title: Distribution center
    children:
      - id: wms
        icon: lucide/server
        title: Warehouse system
nodes:
  - id: customer
    type: actor
    title: Customer
flows:
  - customer -> gateway: { label: Orders, step: 1 }
  - gateway -> api: { label: HTTPS, kind: request, step: 2 }
  - api -> orders: { label: Write, kind: data, step: 3 }
  - api -> events: { label: Publish, kind: data, step: 3 }
  - worker <- events: { label: Consume, kind: data, step: 4 }
  - worker -> wms: { label: Fulfil, kind: request, step: 5 }
notes:
  - at: data
    text: Order data stays in the cloud account.
  - at: edge
    text: Only the gateway is exposed.
  - at: cloud
    text: One account, two clusters.
story:
  steps:
    - title: Customer orders
      targets: [customer, gateway]
      text: The customer places an order at the public edge.
    - title: Order accepted
      targets: ["gateway -> api", api]
      text: The order API accepts the order.
    - title: Stored and published
      targets: ["api -> orders", "api -> events"]
      text: The order is stored and published.
    - title: Fulfilment
      targets: [worker, wms]
      text: The worker hands the order to the distribution center.
`;

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  startDevManagedHarness,
  stopDevManagedHarness,
  waitForHarnessEvent,
} from "../scripts/tests/helpers/managed-dev-harness.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const evidence = resolve(
  root,
  arg("--evidence") ?? ".local/evidence/zone-floors",
);
const only = arg("--only")?.split(",");
mkdirSync(evidence, { recursive: true });
/** Issue #17: Collapse all / Expand all are entries of the bar's View options menu. */
const viewOption = async (page, name) => {
  await page
    .locator('[data-slot="diagram-toolbar"]')
    .getByRole("button", { name: "View options", exact: true })
    .click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
const BOX_OVER_FRAME = 24;
const GROWTH = 24;
const SETTLE = 1500;

/** Reads every zone: node box, drawn frame, content need and slack, in unscaled px. */
async function measure(page) {
  return page.evaluate(() => {
    const nodes = [...document.querySelectorAll(".react-flow__node")];
    const zones = [...document.querySelectorAll('[data-slot="arch-zone"]')];
    const out = {};
    for (const frame of zones) {
      const node = frame.closest(".react-flow__node");
      const rect = node.getBoundingClientRect();
      const scale = rect.width / node.offsetWidth || 1;
      const need = { w: 0, h: 0 };
      for (const other of nodes) {
        if (other === node || other.style.visibility === "hidden") continue;
        const r = other.getBoundingClientRect();
        const inside =
          r.left >= rect.left - 1 &&
          r.top >= rect.top - 1 &&
          r.right <= rect.right + 1 &&
          r.bottom <= rect.bottom + 1;
        if (!inside) continue;
        need.w = Math.max(need.w, (r.right - rect.left) / scale + 16);
        need.h = Math.max(need.h, (r.bottom - rect.top) / scale + 16);
      }
      out[node.dataset.id] = {
        box: [node.offsetWidth, node.offsetHeight],
        style: [node.style.width, node.style.height],
        frame: [frame.offsetWidth, frame.offsetHeight],
        need: [Math.round(need.w), Math.round(need.h)],
        collapsed: frame.querySelector("button[aria-expanded=false]") !== null,
      };
    }
    return out;
  });
}

const fmt = (m) =>
  Object.entries(m)
    .map(
      ([id, z]) =>
        `${id}:box ${z.box.join("x")} frame ${z.frame.join("x")} need ${z.need.join("x")}${z.collapsed ? " (folded)" : ""}`,
    )
    .join(" | ");

const findings = [];
/** One step's reading: prints it and records any zone breaking either rule. */
async function read(page, seq, step, baseline) {
  await page.waitForTimeout(SETTLE);
  const m = await measure(page);
  console.log(`[${seq}] ${step}\n    ${fmt(m)}`);
  for (const [id, z] of Object.entries(m)) {
    if (z.collapsed) continue;
    const over = Math.max(z.box[0] - z.frame[0], z.box[1] - z.frame[1]);
    if (over > BOX_OVER_FRAME)
      findings.push(
        `${seq} / ${step}: ${id} box ${z.box} exceeds frame ${z.frame} by ${over}`,
      );
    const base = baseline?.[id];
    // A folded sibling legitimately changes its parent's size, so only unfolded states compare.
    const anyFolded = Object.values(m).some((zone) => zone.collapsed);
    if (base && !base.collapsed && !anyFolded) {
      const grew = Math.max(z.box[0] - base.box[0], z.box[1] - base.box[1]);
      if (grew > GROWTH)
        findings.push(
          `${seq} / ${step}: ${id} box ${z.box} is ${grew} px larger than its fresh layout ${base.box}`,
        );
    }
  }
  return m;
}

/** Peer zones in a top-to-bottom estate: a one-node zone beside a three-node zone is a band. */
const BAND_PLATFORM = `diagram: "1"
title: Distribution estate (zone floors)
direction: LR
zones:
  - id: edge
    owner: customer
    kind: trust-boundary
    title: Public edge
    children:
      - id: gateway
        icon: lucide/server
        title: API gateway
  - id: estate
    owner: partner
    kind: datacenter
    title: Estate
    direction: TB
    children:
      - id: docks
        kind: generic
        title: Docks
        children:
          - id: d1
            icon: lucide/server
            title: Inbound dock
          - id: d2
            icon: lucide/server
            title: Sorting
          - id: d3
            icon: lucide/server
            title: Outbound dock
      - id: returns
        kind: generic
        title: Returns
        children:
          - id: r1
            icon: lucide/server
            title: Returns desk
nodes:
  - id: customer
    type: actor
    title: Customer
flows:
  - customer -> gateway: { label: Orders, step: 1 }
  - gateway -> d1: { label: Ship, step: 2 }
  - d1 -> d2: { step: 3 }
  - d2 -> d3: { step: 4 }
notes:
  - at: docks
    text: Three stops in a row.
story:
  steps:
    - title: Order arrives
      targets: [customer, gateway]
      text: The order reaches the public edge.
    - title: Shipped
      targets: ["gateway -> d1", d1]
      text: The estate receives it.
    - title: Sorted
      targets: ["d1 -> d2", "d2 -> d3"]
      text: The docks process it.
`;

let harness = null;
let browser = null;
try {
  let origin = arg("--origin");
  if (!origin) {
    harness = startDevManagedHarness();
    origin = (
      await waitForHarnessEvent(
        harness,
        (e) => e.event === "dev-managed-ready",
        "readiness",
      )
    ).origin;
  }
  browser = await chromium.launch();
  const page = await (
    await browser.newContext({
      viewport: { width: 1600, height: 1000 },
      permissions: ["clipboard-read", "clipboard-write"],
    })
  ).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: /sign in/i })
    .click({ timeout: 120000 });
  await page.waitForURL(/\/api\/auth\/dev\/sign-in/);
  await page.getByRole("button", { name: /Bea Author/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/api/"));
  await page.getByText("Welcome, Bea Author").waitFor({ timeout: 120000 });

  /** Saves `yaml` as a new diagram in Bea's Personal folder through the API. */
  const createDoc = async (title, yaml) => {
    const saved = await page.evaluate(
      async ({ yaml, title }) => {
        const j = async (path, init = {}) => {
          const r = await fetch(path, { credentials: "same-origin", ...init });
          return { status: r.status, body: await r.json().catch(() => null) };
        };
        const csrf = (await j("/api/auth/csrf")).body.token;
        const { items } = (await j("/api/v1/folders")).body;
        const folder = items.find((f) => f.name === "Deployment designs");
        return j("/api/v1/documents", {
          method: "POST",
          headers: { "X-CSRF-Token": csrf, "Content-Type": "application/json" },
          body: JSON.stringify({
            folderId: folder.id,
            title,
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          }),
        });
      },
      { yaml, title },
    );
    if (saved.status !== 201)
      throw new Error(`diagram not saved: ${JSON.stringify(saved)}`);
    return `${origin}/#m/doc/${saved.body.id}`;
  };
  let docUrl = null;
  const open = async () => {
    await page.goto("about:blank");
    await page.goto(docUrl);
    await page.waitForSelector('[data-slot="arch-zone"]', { timeout: 60000 });
  };
  /** A new diagram from `yaml`, opened; its fresh layout is the baseline. */
  const begin = async (s, yaml) => {
    docUrl = await createDoc(`${s} ${Date.now()}`, yaml);
    await open();
    const first = await read(page, s, "first load");
    await page.screenshot({ path: `${evidence}/${s}-fresh.png` });
    return first;
  };
  const click = (name) =>
    /^(Collapse|Expand) all zones$/.test(name)
      ? viewOption(page, name) // Issue #17: a View options entry
      : page.getByRole("button", { name, exact: false }).first().click();
  const lens = (name) =>
    page
      .locator(`[data-slot="diagram-toolbar"] [aria-label^="${name}"]`)
      .first()
      .click();

  /** Replaces the YAML in the editor beside the diagram and waits for the autosave. */
  const typeYaml = async (yaml) => {
    const edit = page.locator('[data-slot="managed-document-edit"]');
    if ((await edit.textContent())?.includes("Edit")) {
      await edit.click();
      await page.locator(".monaco-editor").first().waitFor({ timeout: 60000 });
    }
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        /\/revisions$/.test(new URL(r.url()).pathname),
      { timeout: 30000 },
    );
    await page.locator(".monaco-editor .view-lines").first().click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.evaluate((text) => navigator.clipboard.writeText(text), yaml);
    await page.keyboard.press("ControlOrMeta+V");
    await saved.catch(async (e) => {
      await page.screenshot({ path: `${evidence}/edit-no-save.png` });
      throw e;
    });
  };
  /** An edit with the editor open: the live layout against a reload of the saved text. */
  const editStep = async (s, step, yaml) => {
    await typeYaml(yaml);
    const live = await read(page, s, `${step} (live)`);
    await page.screenshot({
      path: `${evidence}/${s}-${step.replace(/\W+/g, "-")}.png`,
    });
    const keep = docUrl;
    await open();
    const fresh = await read(page, s, `${step} (reloaded)`);
    docUrl = keep;
    compare(s, step, live, fresh);
    return fresh;
  };
  /** Records every zone whose live box outgrew the same state's fresh layout. */
  const compare = (s, step, live, fresh) => {
    for (const [id, z] of Object.entries(live)) {
      const f = fresh[id];
      if (!f || z.collapsed || f.collapsed) continue;
      const grew = Math.max(z.box[0] - f.box[0], z.box[1] - f.box[1]);
      if (grew > GROWTH)
        findings.push(
          `${s} / ${step}: ${id} live box ${z.box} is ${grew} px larger than the same text reloaded ${f.box}`,
        );
    }
  };

  /** Fold, story, lens, direction and node style on one diagram, all compared to `base`. */
  const view = (zones, steps) => ({
    fold: async (s, base) => {
      for (const zone of zones) {
        await click(`Collapse ${zone}`);
        await read(page, s, `fold ${zone}`, base);
        await click(`Expand ${zone}`);
        await read(page, s, `unfold ${zone}`, base);
      }
      await click("Collapse all zones");
      await read(page, s, "collapse all", base);
      await click("Expand all zones");
      await read(page, s, "expand all", base);
    },
    story: async (s, base) => {
      await click("Walk through");
      await read(page, s, "story step 1", base);
      for (let n = 2; n <= steps; n++) {
        await click("Next step");
        await read(page, s, `story step ${n}`, base);
      }
      for (let n = steps - 1; n >= 1; n--) {
        await click("Previous step");
        await read(page, s, `story back to step ${n}`, base);
      }
      await click("End story");
      await read(page, s, "story ended", base);
    },
    lens: async (s, base) => {
      await lens("Visual view");
      await read(page, s, "visual lens");
      await lens("Technical view");
      await read(page, s, "technical lens again", base);
      await lens("Top to bottom");
      await read(page, s, "direction TB");
      await lens("Left to right");
      await read(page, s, "direction LR again", base);
      await lens("Card nodes");
      await read(page, s, "card nodes");
      await lens("Icon nodes");
      await read(page, s, "icon nodes again", base);
    },
  });

  const without = (yaml, text) => {
    if (!yaml.includes(text)) throw new Error(`fixture text missing: ${text}`);
    return yaml.replace(text, "");
  };
  const swap = (yaml, from, to) => {
    if (!yaml.includes(from)) throw new Error(`fixture text missing: ${from}`);
    return yaml.replace(from, to);
  };
  const D3 =
    "          - id: d3\n            icon: lucide/server\n            title: Outbound dock\n";
  const D2 =
    "          - id: d2\n            icon: lucide/server\n            title: Sorting\n";
  const BAND_SHORT = swap(
    without(without(BAND_PLATFORM, "  - d2 -> d3: { step: 4 }\n"), D3),
    '      targets: ["d1 -> d2", "d2 -> d3"]',
    '      targets: ["d1 -> d2"]',
  );

  // Top to bottom as authored text (the toolbar direction is a view choice that an open
  // editor ignores): peer zones share a height, so a floor shows as a tall zone.
  const TB = (yaml) =>
    swap(yaml, "direction: LR\nzones:", "direction: TB\nzones:");
  const sink = async (s, textA, textB, zones, steps) => {
    const base = await begin(s, textA);
    const v = view([], steps);
    await typeYaml(textB);
    await read(page, s, "edit to text B");
    await page.locator('[data-slot="managed-document-edit"]').click();
    await read(page, s, "Done");
    await lens("Visual view");
    await read(page, s, "visual lens");
    await lens("Technical view");
    await read(page, s, "technical lens");
    for (const zone of zones.slice(0, 2)) {
      await click(`Collapse ${zone}`);
      await read(page, s, `fold ${zone}`);
    }
    await lens("Visual view");
    await read(page, s, "visual lens with folds");
    await lens("Technical view");
    await click("Expand all zones");
    await read(page, s, "expand all");
    await v.story(s);
    await lens("Top to bottom");
    await read(page, s, "direction TB");
    await lens("Card nodes");
    await read(page, s, "card nodes");
    await lens("Left to right");
    await lens("Icon nodes");
    await read(page, s, "LR and icon nodes again");
    await page.locator('[data-slot="managed-document-edit"]').click();
    await page.locator(".monaco-editor").first().waitFor({ timeout: 60000 });
    await typeYaml(textA);
    await click("Collapse all zones");
    await read(page, s, "edit back to text A, collapse all");
    await click("Expand all zones");
    const end = await read(page, s, "expand all (text A again)", base);
    await open();
    const fresh = await read(page, s, "reloaded (text A)", base);
    compare(s, "after the whole walk", end, fresh);
  };
  const sequences = {
    orderFold: async (s) => {
      const base = await begin(s, ORDER_PLATFORM);
      await view(["Data", "Order services", "Cloud"], 4).fold(s, base);
    },
    orderStory: async (s) => {
      const base = await begin(s, ORDER_PLATFORM);
      await view([], 4).story(s, base);
    },
    orderLens: async (s) => {
      const base = await begin(s, ORDER_PLATFORM);
      await view([], 4).lens(s, base);
    },
    orderEdit: async (s) => {
      await begin(s, ORDER_PLATFORM);
      await editStep(
        s,
        "add a node to Public edge",
        swap(
          ORDER_PLATFORM,
          "        title: API gateway\n",
          "        title: API gateway\n      - id: waf\n        icon: lucide/shield\n        title: WAF\n",
        ),
      );
      await editStep(s, "remove the node again", ORDER_PLATFORM);
      await editStep(
        s,
        "rename zone and node",
        swap(
          swap(
            ORDER_PLATFORM,
            "title: Public edge",
            "title: Public edge and a much longer name",
          ),
          "title: Warehouse system",
          "title: Warehouse management system",
        ),
      );
    },
    bandFold: async (s) => {
      const base = await begin(s, BAND_PLATFORM);
      await view(["Docks", "Returns", "Estate"], 3).fold(s, base);
    },
    bandStory: async (s) => {
      const base = await begin(s, BAND_PLATFORM);
      await view([], 3).story(s, base);
    },
    bandLens: async (s) => {
      const base = await begin(s, BAND_PLATFORM);
      await view([], 3).lens(s, base);
    },
    bandEdit: async (s) => {
      await begin(s, BAND_PLATFORM);
      await editStep(s, "shorten Docks (remove d3)", BAND_SHORT);
      await editStep(s, "restore Docks", BAND_PLATFORM);
      await editStep(s, "remove a node from Docks again", BAND_SHORT);
    },
    // Top to bottom is where peer zones share a height, so a floor shows as a tall zone.
    bandTbFold: async (s) => {
      const base = await begin(s, TB(BAND_PLATFORM));
      await view(["Docks", "Returns", "Estate"], 3).fold(s, base);
    },
    bandTbStory: async (s) => {
      const base = await begin(s, TB(BAND_PLATFORM));
      await view([], 3).story(s, base);
    },
    bandTbEdit: async (s) => {
      await begin(s, TB(BAND_PLATFORM));
      await editStep(s, "shorten Docks (remove d3)", TB(BAND_SHORT));
      await editStep(s, "restore Docks", TB(BAND_PLATFORM));
      await editStep(s, "shorten Docks again", TB(BAND_SHORT));
    },
    // Everything in one tab without a reload: edit, Done, lenses, folds, story, direction,
    // node style, edit back; then the state must equal the fresh layout of the same text.
    orderSink: (s) =>
      sink(
        s,
        ORDER_PLATFORM,
        swap(
          ORDER_PLATFORM,
          "        title: API gateway\n",
          "        title: API gateway\n      - id: waf\n        icon: lucide/shield\n        title: WAF\n",
        ),
        ["Public edge", "Order services", "Cloud"],
        4,
      ),
    // A zone folded on the canvas, a view change, the change undone, then the zone unfolded
    // by its own button: the unfolded zone must come back at its fresh size.
    bandTbFoldSwitch: async (s) => {
      const switches = {
        "left to right": ["Left to right", "Top to bottom"],
        "card nodes": ["Card nodes", "Icon nodes"],
        "visual lens": ["Visual view", "Technical view"],
      };
      for (const [name, [on, off]] of Object.entries(switches)) {
        const base = await begin(
          `${s}-${name.replace(/ /g, "-")}`,
          TB(BAND_PLATFORM),
        );
        const label = `${s}/${name}`;
        await click("Collapse Docks");
        await read(page, label, "fold Docks");
        await lens(on);
        await read(page, label, `${on} while folded`);
        await lens(off);
        await read(page, label, `${off} while folded`);
        await click("Expand Docks");
        await read(page, label, "unfold Docks", base);
      }
      // Same with a story step in between.
      const base = await begin(`${s}-story`, TB(BAND_PLATFORM));
      await click("Collapse Docks");
      await click("Walk through");
      await click("Next step");
      await read(page, s, "fold Docks, story step 2");
      await click("End story");
      await click("Expand Docks");
      await read(page, s, "unfold Docks after story", base);
    },
    // Window size and presentation: a phone-width canvas, back to desktop, Present and back.
    bandTbWindow: async (s) => {
      const base = await begin(s, TB(BAND_PLATFORM));
      await page.setViewportSize({ width: 390, height: 800 });
      await read(page, s, "phone width");
      await page.setViewportSize({ width: 1600, height: 1000 });
      await read(page, s, "desktop width again", base);
      await page.keyboard.press("p");
      await read(page, s, "presenting");
      await page.keyboard.press("Escape");
      await read(page, s, "back from Present", base);
    },
    orderWindow: async (s) => {
      const base = await begin(s, ORDER_PLATFORM);
      await page.setViewportSize({ width: 390, height: 800 });
      await read(page, s, "phone width");
      await page.setViewportSize({ width: 1600, height: 1000 });
      await read(page, s, "desktop width again", base);
      await page.keyboard.press("p");
      await read(page, s, "presenting");
      await page.keyboard.press("Escape");
      await read(page, s, "back from Present", base);
    },
    bandTbSink: (s) =>
      sink(
        s,
        TB(BAND_PLATFORM),
        TB(BAND_SHORT),
        ["Docks", "Returns", "Estate"],
        3,
      ),
    // Edit while a zone is folded, then unfold: the folded zone keeps its old band floor.
    bandTbFoldEdit: async (s) => {
      await begin(s, TB(BAND_PLATFORM));
      await click("Collapse Docks");
      await read(page, s, "fold Docks");
      await typeYaml(TB(BAND_SHORT));
      await read(page, s, "shorten Docks while folded (live)");
      await click("Expand Docks");
      const live = await read(page, s, "unfold Docks (live)");
      await open();
      const fresh = await read(page, s, "unfold Docks (reloaded)");
      compare(s, "unfold Docks after the edit", live, fresh);
    },
  };

  for (const [name, run] of Object.entries(sequences)) {
    if (only && !only.includes(name)) continue;
    await run(name);
    await page.screenshot({ path: `${evidence}/${name}-end.png` });
  }
  if (errors.length) console.log("page errors:", errors.join(" | "));
} finally {
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
console.log(
  findings.length
    ? `\nFAIL: ${findings.length} finding(s)\n${findings.join("\n")}`
    : "\nPASS: no zone box outgrew its frame or its fresh layout",
);
process.exitCode = findings.length ? 1 : 0;
