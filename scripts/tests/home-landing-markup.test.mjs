/**
 * Golden markup of local Home's landing (`HomeLanding`): the server Home reuses its parts
 * (`src/home/landing-parts.tsx`), and local mode must stay byte-identical. Four cases: a
 * continued diagram in the hero with more recent items; the examples fallback; no featured
 * item; and recent items that are all featured. Static markup only: effects do not run, so the
 * hero shows its loading state and nothing is fetched.
 *
 * The goldens live in `scripts/tests/fixtures/home-landing-markup/`, one tag per line. After an
 * intended change to local Home, regenerate them with
 *
 *   UPDATE_GOLDEN=1 node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/home-landing-markup.test.mjs
 *
 * and review the diff.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const goldens = fileURLToPath(
  new URL("./fixtures/home-landing-markup/", import.meta.url),
);

// Dates in a fixed locale and time zone, whatever the machine running the test.
const NativeDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function DateTimeFormat(_locale, options) {
  return new NativeDateTimeFormat("en-US", { ...options, timeZone: "UTC" });
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
};

/**
 * Static rendering needs `getServerSnapshot`; the app's stores pass two arguments because they
 * render in a browser only. For the app's own modules, `react` resolves to a shim whose
 * `useSyncExternalStore` reads the client snapshot on the server, as a first client render
 * does. Nothing else of React changes.
 */
const SHIM = "/@home-landing-react-shim";
const plugins = [
  {
    name: "home-landing-react-shim",
    enforce: "pre",
    // Bare imports bypass `resolveId` in the module runner, so the app's own modules name the
    // shim by path instead.
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];

const { HomeLanding } = (
  await runnerImport(`${root}src/home/home-landing.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins,
  })
).module;

const DAY = 86_400_000;
const EDITED = Date.UTC(2026, 8, 20, 9, 30);

function shape(zones, nodes, flows) {
  return { zones, nodes, flows, truncated: false };
}

function workspace(path, title, kind = "diagram", more = {}) {
  const slash = path.lastIndexOf("/");
  const folder = slash < 0 ? "" : path.slice(0, slash);
  const file = {
    path,
    title,
    kind: kind === "template" ? "diagram" : kind,
    mtime: EDITED,
    size: 400,
    hasThumb: false,
    ...(kind === "component" ? { componentState: more.state ?? "draft" } : {}),
  };
  return {
    id: `workspace:${path}`,
    source: "workspace",
    kind,
    title,
    description: more.description ?? "",
    path,
    folder,
    mtime: EDITED,
    file,
    ...(more.index ? { index: { path, mtime: EDITED, ...more.index } } : {}),
  };
}

function catalog(name, label) {
  const [vendor] = name.split("/");
  return {
    id: `catalog:${name}`,
    source: "catalog",
    kind: "catalog",
    title: label,
    description: "",
    vendor,
    vendorLabel: vendor.toUpperCase(),
    capability: "Stores objects",
    icon: name,
    referenceId: name,
    catalog: {
      name,
      vendor,
      slug: name.slice(vendor.length + 1),
      label,
      icon: name,
      aliases: [],
      tags: ["storage"],
      curated: true,
    },
  };
}

const payments = workspace(
  "customers/payments.yaml",
  "Payments landscape",
  "diagram",
  {
    description: "How card payments reach the ledger.",
    index: {
      boxes: [{ id: "api", title: "Payments API" }],
      shape: shape(
        [
          {
            id: "aws",
            title: "AWS",
            depth: 0,
            marks: [{ id: "s3", icon: "aws/s3" }],
          },
          {
            id: "vpc",
            title: "VPC",
            depth: 1,
            marks: [{ id: "rds", ref: "catalog/aws/rds" }],
          },
        ],
        [{ id: "okta", icon: "lucide/key" }],
        3,
      ),
    },
  },
);
const ledger = workspace(
  "customers/ledger.yaml",
  "Ledger (copy 2)",
  "diagram",
  {
    index: {
      boxes: [{ id: "db", title: "Ledger DB", icon: "aws/rds" }, { id: "q" }],
    },
  },
);
const gateway = workspace("components/gateway.yaml", "Gateway", "component", {
  state: "published",
  index: { shape: shape([], [{ id: "gw", icon: "lucide/door-open" }], 0) },
});
const draftPart = workspace("components/draft.yaml", "Draft part", "component");
const example = workspace(
  "examples/data-gateway.yaml",
  "Data gateway",
  "diagram",
  {
    description: "A bundled example.",
    index: {
      shape: shape(
        [{ id: "acme", title: "Acme Cloud", depth: 0, marks: [{ id: "a" }] }],
        [],
        2,
      ),
    },
  },
);
const example2 = workspace("examples/onprem.yaml", "On-premises", "diagram");
const blank = workspace("templates/blank.yaml", "Blank", "template");
const lambda = catalog("aws/lambda", "Lambda");
const extra = Array.from({ length: 6 }, (_, n) =>
  workspace(`notes/n${n}.yaml`, `Note ${n}`, "diagram"),
);

const hit = (item, openedAt) => ({ item, match: null, openedAt });

const CASES = {
  // A continued diagram in the hero, eight more recent items (Show more), every card branch.
  "featured-continued": {
    items: [
      payments,
      ledger,
      gateway,
      draftPart,
      example,
      example2,
      blank,
      lambda,
      ...extra,
    ],
    recent: [
      hit(payments, EDITED + 9 * DAY),
      hit(lambda, EDITED + 8 * DAY),
      hit(ledger, EDITED + 7 * DAY),
      hit(gateway, EDITED + 6 * DAY),
      hit(blank, EDITED + 5 * DAY),
      hit(example, EDITED + 4 * DAY),
      hit(draftPart, null),
      ...extra.map((item, n) => hit(item, EDITED - n * DAY)),
    ],
  },
  // Nothing opened yet: the first example is the hero, with its edit date.
  "examples-fallback": {
    items: [example, example2, payments, blank, lambda],
    recent: [],
  },
  // Nothing opened and no example: the welcome copy alone.
  "no-featured": {
    items: [payments, gateway, blank, lambda],
    recent: [],
  },
  // The only opened item is the hero: Recent has no other item; an empty library.
  "empty-recents": {
    items: [],
    recent: [hit(ledger, EDITED + DAY)],
  },
};

/** One tag per line, so a golden diff points at the changed element. */
const lines = (html) => `${html.replace(/></g, ">\n<")}\n`;

for (const [name, props] of Object.entries(CASES)) {
  test(`local Home landing markup is unchanged: ${name}`, () => {
    const html = lines(
      renderToStaticMarkup(
        h(HomeLanding, { ...props, onOpen() {}, onBrowse() {} }),
      ),
    );
    const path = `${goldens}${name}.html`;
    if (process.env.UPDATE_GOLDEN === "1") {
      mkdirSync(goldens, { recursive: true });
      writeFileSync(path, html);
    }
    assert.equal(html, readFileSync(path, "utf8"));
  });
}
