/* global structuredClone */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { protocolConnectionFixtures } from "../fixtures/protocol-connections.mjs";
import {
  baseSchemes,
  dialectAliases,
  dialectStyle,
} from "../../src/themes/base-theme-data.mjs";
import { effectiveThemeOf } from "../../src/themes/content-root.mjs";
import { woff2Font } from "./helpers/theme-fonts.mjs";

/** The built-in visual profile as the active pack spells it. */
const VISUAL_PROFILE =
  Object.entries(dialectAliases.styles ?? {}).find(
    ([, canonical]) => canonical === "marketecture",
  )?.[0] ?? "marketecture";
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (name) =>
  (
    await runnerImport(`${root}src/viewer/${name}.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createViewerSnapshot } = await load("create-snapshot");
const { sanitizePublishedText, safeSnapshotJson, validateSnapshot } =
  await load("manifest");
const icon = { label: "Product", src: "data:image/svg+xml;base64,PHN2Zy8+" };
const entry = {
  name: "vendor/product",
  vendor: "vendor",
  slug: "product",
  label: "Product name",
  icon: "vendor/product",
  kind: "service",
  description: "Public product description",
  tags: [],
  aliases: [],
  curated: true,
  notes: "CATALOG_SECRET",
};
const defaults = {
  theme: "light",
  catalog: [entry],
  iconNames: new Set(["vendor/product", "lucide/box"]),
  loadDocument: async () => {
    throw Error("Missing");
  },
  loadIcon: async () => icon,
};
test("two-color artwork embeds both theme variants and preserves colors in offline layouts", async () => {
  const colored = {
    ...icon,
    dark: { src: "data:image/svg+xml;base64,PHN2ZyAvPg==" },
    preserveColors: true,
  };
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text: 'diagram: "1"\nnodes: [{id: a, ref: catalog/vendor/product}]\n',
    loadIcon: async () => colored,
  });
  assert.deepEqual(snapshot.icons["vendor/product"], colored);
  validateSnapshot(snapshot);
  for (const preserveColors of ["true", 1, {}]) {
    assert.throws(
      () =>
        validateSnapshot({
          ...snapshot,
          icons: { "vendor/product": { ...colored, preserveColors } },
        }),
      /Invalid embedded icon/,
    );
  }
});
test("public root/reference/catalog closure strips author-only fields before embedding", async () => {
  const text =
    'diagram: "1"\n# SECRET_COMMENT\ntitle: Public title\nnotes: [{at: a, text: SECRET_NOTE}]\nmetrics: {private: SECRET_METRIC}\nnodes:\n - {id: a, ref: catalog/vendor/product}\n - {id: t, ref: ws/private-customer/child}\n';
  const child =
    'diagram: "1"\ntitle: Public child\ncomponent: {description: Public component, extensionPoints: [{private: SECRET_EXTENSION}]}\nnodes:\n - {id: leaf, title: Visible leaf, metrics: SECRET_CHILD}\n';
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text,
    loadDocument: async (path) => {
      assert.equal(path, "private-customer/child.yaml");
      return child;
    },
  });
  assert.deepEqual(Object.keys(snapshot.documents), [
    "published.yaml",
    "embedded/component-1.yaml",
  ]);
  const serialized = JSON.stringify(snapshot);
  assert.doesNotMatch(serialized, /SECRET_|private-customer|extensionPoints/);
  assert.match(
    snapshot.documents["published.yaml"],
    /ws\/embedded\/component-1.yaml/,
  );
  assert.match(serialized, /Public product description/);
  assert.match(serialized, /Public child/);
  assert.equal(snapshot.catalog.length, 1);
  assert.deepEqual(Object.keys(snapshot.icons), ["vendor/product"]);
  validateSnapshot(snapshot);
});
test("valid scalar flow labels and empty zones preserve authored public semantics", () => {
  const text =
    'diagram: "1"\nzones: [{id: z, owner: customer, title: Zone}]\nnodes: [{id: a}, {id: b}]\nflows: [{a -> b: true}]\n';
  const sanitized = sanitizePublishedText(text);
  assert.match(sanitized, /owner: customer/);
  assert.match(sanitized, /a -> b: true/);
});
test("missing and cyclic required references fail clearly rather than publish partial diagrams", async () => {
  const text = 'diagram: "1"\nnodes: [{id: t, ref: ws/child}]\n';
  await assert.rejects(
    createViewerSnapshot({ ...defaults, text }),
    /Cannot embed referenced diagram/,
  );
  await assert.rejects(
    createViewerSnapshot({ ...defaults, text, loadDocument: async () => text }),
    /cycle/,
  );
});
test("invalid story targets cannot silently disappear from the customer snapshot", async () => {
  await assert.rejects(
    createViewerSnapshot({
      ...defaults,
      text: 'diagram: "1"\nnodes: [{id: a}]\nstory: {steps: [{title: Broken, targets: [missing]}]}\n',
    }),
    /Cannot publish/,
  );
});
test("HTML delimiters and JS line separators remain inert JSON content", () => {
  const text = "</script><script>globalThis.pwned=true</script>\u2028\u2029";
  const json = safeSnapshotJson({ text });
  assert.ok(!json.includes("<"));
  assert.ok(!json.includes("\u2028"));
  assert.deepEqual(JSON.parse(json), { text });
});
test("recursive aliases, unsupported versions and unfiltered runtime payloads fail", async () => {
  assert.throws(
    () => sanitizePublishedText('diagram: "1"\nnodes: &loop [*loop]\n'),
    /Recursive|alias/,
  );
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text: 'diagram: "1"\nnodes: [{id: a}]\n',
  });
  assert.throws(
    () => validateSnapshot({ ...snapshot, version: 2 }),
    /unsupported version/,
  );
  assert.throws(
    () => validateSnapshot({ ...snapshot, extra: "secret" }),
    /unsupported fields/,
  );
  assert.throws(
    () =>
      validateSnapshot({
        ...snapshot,
        documents: {
          "published.yaml":
            snapshot.documents["published.yaml"] +
            "notes: [{at: a, text: secret}]\n",
        },
      }),
    /unfiltered/,
  );
  assert.throws(
    () =>
      validateSnapshot({
        ...snapshot,
        icons: { x: { label: "bad", src: "https://example.com/x.svg" } },
      }),
    /Invalid embedded icon/,
  );
});

test("private canvas notes are excluded recursively and required removed targets fail clearly", async () => {
  const text =
    'diagram: "1"\ntitle: Public\ndescription: Public narrative\nzones: [{id: z, children: [{id: nested, type: note, text: SECRET_NESTED}, {id: a}]}]\nnodes: [{id: note, type: note, text: SECRET_NOTE}, {id: t, ref: ws/child}]\n';
  const child =
    'diagram: "1"\nnodes: [{id: secret, type: note, text: SECRET_CHILD}, {id: b}]\n';
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text,
    loadDocument: async () => child,
  });
  assert.doesNotMatch(JSON.stringify(snapshot), /SECRET_|type: note/);
  assert.match(JSON.stringify(snapshot), /Public narrative/);
  for (const dependency of [
    "flows: [{note -> a: null}]",
    "story: {steps: [{title: Note, targets: [note]}]}",
  ])
    await assert.rejects(
      createViewerSnapshot({
        ...defaults,
        text:
          'diagram: "1"\nnodes: [{id: note, type: note, text: SECRET_NOTE}, {id: a}]\n' +
          dependency +
          "\n",
      }),
      /Cannot publish/,
    );
  await assert.rejects(
    createViewerSnapshot({
      ...defaults,
      text: 'diagram: "1"\nnodes: [{id: a}, {id: t, ref: ws/child}]\nflows: [{a -> t.secret: null}]\n',
      loadDocument: async () => child,
    }),
    /Cannot publish/,
  );
});

test("catalog-supplied note kinds and part fallback are private; explicit service overrides retain only public prose", async () => {
  const note = {
    ...entry,
    name: "test/note",
    vendor: "test",
    slug: "note",
    kind: "note",
    icon: "lucide/sticky-note",
  };
  const part = {
    ...entry,
    name: "test/part",
    vendor: "test",
    slug: "part",
    kind: undefined,
    icon: "test/note",
    part: {},
  };
  const catalog = [note, part];
  const text =
    'diagram: "1"\nzones: [{id: z, children: [{id: n, ref: catalog/test/note, type: null, text: SECRET_NULL_NOTE}]}]\nnodes: [{id: part, ref: catalog/test/part, text: SECRET_PART_NOTE}, {id: t, ref: ws/child}, {id: override, ref: catalog/test/note, type: service, text: SECRET_DORMANT_NOTE, description: Public service}]\n';
  const child =
    'diagram: "1"\nnodes: [{id: inherited, ref: catalog/test/note, text: SECRET_CHILD_NOTE}, {id: kept}]\n';
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text,
    catalog,
    loadDocument: async () => child,
  });
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /SECRET_|id: inherited|id: part|id: n\b/,
  );
  assert.match(snapshot.documents["published.yaml"], /Public service/);
  assert.match(snapshot.documents["published.yaml"], /type: service/);
  const changed = {
    ...snapshot,
    documents: {
      ...snapshot.documents,
      "published.yaml": snapshot.documents["published.yaml"].replace(
        "type: service",
        "type: null",
      ),
    },
  };
  assert.throws(
    () => validateSnapshot(changed),
    /private catalog-supplied note/,
  );
  await assert.rejects(
    createViewerSnapshot({
      ...defaults,
      catalog,
      text: 'diagram: "1"\nnodes: [{id: n, ref: catalog/test/part}, {id: a}]\nflows: [{a -> n: null}]\n',
    }),
    /Cannot publish/,
  );
});

test("fixed theme, workspace selection and complete resolved profiles survive the publish boundary", async () => {
  const text =
    'diagram: "1"\nstyle: {technical: inherit, visual: inherit}\nzones: [{id: z, role: vendor-cloud, children: [{id: a, ref: catalog/vendor/product}]}]\n';
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text,
    theme: baseSchemes.dark,
    workspaceStyles: {
      styles: { technical: "atlas-clean", visual: VISUAL_PROFILE },
    },
    catalog: [{ ...entry, capability: "Data integration" }],
  });
  assert.equal(
    snapshot.style.resolved.hero,
    dialectStyle.themeFamily?.hero ?? null,
  );
  assert.equal(snapshot.style.resolved.visual.ground.followTheme, true);
  assert.equal(snapshot.style.resolved.provenance.visual.level, "workspace");
  assert.equal(snapshot.catalog[0].capability, "Data integration");
  assert.match(snapshot.documents["published.yaml"], /role: vendor-cloud/);
  const changed = structuredClone(snapshot);
  changed.style.resolved.visual.ground.fill =
    "url(https://example.invalid/private)";
  assert.throws(() => validateSnapshot(changed), /profile does not match/);
  await assert.rejects(
    createViewerSnapshot({
      ...defaults,
      text,
      workspaceStyles: { styles: { visual: "remote-custom" } },
    }),
    /configuration is valid/,
  );
  const neutral = await createViewerSnapshot({
    ...defaults,
    text,
    theme: "dark",
  });
  assert.equal(neutral.style.resolved.hero, null);
  assert.equal(neutral.style.resolved.visual.ground.followTheme, true);
});

test("offline snapshots preserve semantic layout, composition, and catalog defaults", async () => {
  const snapshot = await createViewerSnapshot({
    ...defaults,
    catalog: [{ ...entry, layoutRole: "process" }],
    text: `diagram: "1"
zones:
  - id: estate
    children:
      - id: site
        layoutRole: process
        arrangement: sequence
        align: start
        children:
          - {id: app, ref: catalog/vendor/product}
      - id: shared
        layoutRole: support
        supports: [site]
        children:
          - {id: db, layoutRole: support, supports: []}
flows:
  - app -> db: {protocol: HTTPS 443, layoutRole: secondary}
`,
  });
  const text = snapshot.documents[snapshot.root];
  for (const field of [
    "layoutRole: process",
    "layoutRole: support",
    "supports:",
    "- site",
    "arrangement: sequence",
    "align: start",
    "layoutRole: secondary",
  ])
    assert.ok(text.includes(field), field);
  assert.equal(snapshot.catalog[0].layoutRole, "process");
  validateSnapshot(snapshot);
  assert.throws(
    () =>
      validateSnapshot({
        ...snapshot,
        catalog: [{ ...snapshot.catalog[0], layoutRole: "below" }],
      }),
    /Invalid embedded catalog entry/,
  );
});

test("protocol references and frozen metadata survive publication for every connection kind", async () => {
  const protocol = {
    ...entry,
    name: "vendor/protocols/https",
    slug: "https",
    label: "HTTPS",
    kind: "note",
    tags: ["protocol"],
    usableIn: ["architecture", "sequence"],
  };
  const reference = `catalog/${protocol.name}`;
  const { module: compiler } = await runnerImport(
    `${root}src/spec/check-text.ts`,
    { root, configFile: false, logLevel: "error" },
  );
  const { module: catalog } = await runnerImport(
    `${root}src/spec/dialect/catalog-refs.ts`,
    { root, configFile: false, logLevel: "error" },
  );
  for (const { kind, text, edges } of protocolConnectionFixtures(reference)) {
    const snapshot = await createViewerSnapshot({
      ...defaults,
      catalog: [protocol],
      text,
    });
    assert.match(
      snapshot.documents["published.yaml"],
      /protocolRef: catalog\/vendor\/protocols\/https/,
    );
    assert.match(snapshot.documents["published.yaml"], /protocol: HTTPS 443/);
    assert.equal(snapshot.catalog[0].name, protocol.name);
    assert.deepEqual(snapshot.catalog[0].usableIn, protocol.usableIn);
    assert.throws(
      () =>
        validateSnapshot({
          ...snapshot,
          catalog: [{ ...snapshot.catalog[0], usableIn: ["unknown"] }],
        }),
      /Invalid embedded catalog entry/,
    );
    assert.deepEqual(snapshot.icons[protocol.icon], icon);
    validateSnapshot(snapshot);
    const compiled = compiler.checkText(
      snapshot.documents["published.yaml"],
      defaults.iconNames,
      {
        catalog: catalog.catalogLookupOf(snapshot.catalog),
      },
    );
    assert.equal(
      compiled.ok,
      true,
      `${kind}: ${JSON.stringify(compiled.issues)}`,
    );
    assert.equal(compiled.spec.edges.length, edges, kind);
    for (const edge of compiled.spec.edges) {
      assert.equal(edge.data.protocolRef, reference, kind);
      assert.equal(edge.data.protocol, "HTTPS 443", kind);
      assert.equal(
        kind === "sequence" ? edge.data.security : edge.data.secure,
        "tls",
        kind,
      );
      assert.equal(edge.data.protocolCatalog.label, protocol.label, kind);
      assert.equal(
        edge.data.protocolCatalog.description,
        protocol.description,
        kind,
      );
    }
  }
});

const surface = (
  await runnerImport(`${root}src/server-surface.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("DG-114: documents whose connections name each other publish with embedded references", async () => {
  const A =
    'diagram: "1"\ntitle: A\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/b}\n';
  const B =
    'diagram: "1"\ntitle: B\nnodes: [{id: x}, {id: y}]\nflows:\n  - x -> y: {protocolRef: ws/refs/a}\n';
  const ROOT =
    'diagram: "1"\ntitle: Root\nnodes: [{id: p}, {id: q}]\nflows:\n  - p -> q: {protocolRef: ws/refs/b}\n';
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text: ROOT,
    loadDocument: async (path) =>
      ({ "refs/b.yaml": B, "refs/a.yaml": A })[path],
  });
  validateSnapshot(snapshot);
  assert.equal(Object.keys(snapshot.documents).length, 3);
  for (const [name, text] of Object.entries(snapshot.documents)) {
    assert.match(text, /protocolRef: ws\/embedded\/component-\d+\.yaml/, name);
    assert.doesNotMatch(text, /ws\/refs\//, name);
  }
  const files = new Map(
    Object.entries(snapshot.documents)
      .filter(([name]) => name !== "published.yaml")
      .map(([name, text]) => [name, { text, mtime: 1 }]),
  );
  const checked = surface.checkText(
    snapshot.documents["published.yaml"],
    surface.ICON_NAMES,
    { files },
  );
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  assert.equal(checked.spec.edges[0].data.protocolComponent.title, "B");
});

test("DG-114: a referenced diagram's non-lucide component icon is embedded", async () => {
  const child =
    'diagram: "1"\ntitle: Child\ncomponent: {icon: vendor/product}\nnodes: [{id: x}]\n';
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text: 'diagram: "1"\ntitle: Root\nnodes: [{id: p}, {id: q}]\nflows:\n  - p -> q: {protocolRef: ws/refs/child}\n',
    loadDocument: async (path) => ({ "refs/child.yaml": child })[path],
  });
  validateSnapshot(snapshot);
  assert.deepEqual(snapshot.icons["vendor/product"], icon);
});

// DG-549 part 2: a published file embeds its theme's own font files, so it draws them offline.
const FONT_A = "a".repeat(64);
const FONT_B = "b".repeat(64);
const FONT_C = "c".repeat(64);
const fontFile = (hash, weight = 400, style = "normal") => ({
  file: `sha256:${hash}`,
  weight,
  style,
});
const typefaceTheme = () =>
  effectiveThemeOf({
    theme: "acme",
    fonts: { display: "Acme Serif", body: "Acme Sans" },
    typefaces: {
      "Acme Sans": { files: [fontFile(FONT_A), fontFile(FONT_B, 700)] },
      "Acme Serif": { files: [fontFile(FONT_C, 400, "italic")] },
    },
  });
const fontText = 'diagram: "1"\nnodes: [{id: a, label: A}]\n';
const heldFonts =
  (missing = []) =>
  async (file) => {
    const hash = file.slice(7);
    return missing.includes(hash)
      ? null
      : { mediaType: "font/woff2", bytes: new Uint8Array(woff2Font(hash)) };
  };

test("DG-549: a published file embeds every font file its theme draws, and the viewer checks them", async () => {
  const requested = [];
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text: fontText,
    contentTheme: typefaceTheme(),
    loadThemeFont: async (file) => {
      requested.push(file);
      return heldFonts()(file);
    },
  });
  assert.deepEqual(requested.sort(), [
    `sha256:${FONT_A}`,
    `sha256:${FONT_B}`,
    `sha256:${FONT_C}`,
  ]);
  assert.deepEqual(Object.keys(snapshot.themeFonts).sort(), [
    FONT_A,
    FONT_B,
    FONT_C,
  ]);
  assert.equal(
    snapshot.themeFonts[FONT_A],
    `data:font/woff2;base64,${woff2Font(FONT_A).toString("base64")}`,
  );
  assert.deepEqual(Object.keys(snapshot.contentTheme.typefaces).sort(), [
    "Acme Sans",
    "Acme Serif",
  ]);
  validateSnapshot(snapshot);
  const dropped = { ...snapshot.themeFonts };
  delete dropped[FONT_B];
  assert.throws(
    () => validateSnapshot({ ...snapshot, themeFonts: dropped }),
    /invalid theme fonts/,
  );
  assert.throws(
    () =>
      validateSnapshot({
        ...snapshot,
        themeFonts: {
          ...snapshot.themeFonts,
          ["d".repeat(64)]: dropped[FONT_A],
        },
      }),
    /names font files it does not embed|invalid theme fonts/,
  );
  assert.throws(
    () =>
      validateSnapshot({
        ...snapshot,
        themeFonts: {
          ...snapshot.themeFonts,
          [FONT_A]: "data:text/html;base64,PHNjcmlwdD4=",
        },
      }),
    /invalid theme fonts/,
  );
  const { contentTheme: _theme, ...plain } = snapshot;
  assert.throws(() => validateSnapshot(plain), /invalid theme fonts/);
  const { themeFonts: _fonts, ...bare } = snapshot;
  assert.throws(
    () => validateSnapshot(bare),
    /names font files it does not embed/,
  );
});

test("DG-549: a font file the tenant does not hold leaves its family out, and that role draws the base font", async () => {
  const snapshot = await createViewerSnapshot({
    ...defaults,
    text: fontText,
    contentTheme: typefaceTheme(),
    loadThemeFont: heldFonts([FONT_C]),
  });
  assert.deepEqual(Object.keys(snapshot.contentTheme.typefaces), ["Acme Sans"]);
  assert.deepEqual(Object.keys(snapshot.themeFonts).sort(), [FONT_A, FONT_B]);
  for (const scheme of ["light", "dark"]) {
    const properties = snapshot.contentTheme[scheme];
    assert.equal(properties["--atlas-typeface-display"], undefined);
    assert.match(properties["--atlas-typeface-body"], /^"atlas-face-a{16}", /);
  }
  validateSnapshot(snapshot);
});

test("DG-549: font files past the publish size limit refuse the publish, and a theme with files needs a reader", async () => {
  await assert.rejects(
    createViewerSnapshot({
      ...defaults,
      text: fontText,
      contentTheme: typefaceTheme(),
      loadThemeFont: async () => ({
        mediaType: "font/woff2",
        bytes: new Uint8Array(5_000_000),
      }),
    }),
    /exceed the publish size limit/,
  );
  await assert.rejects(
    createViewerSnapshot({
      ...defaults,
      text: fontText,
      contentTheme: typefaceTheme(),
    }),
    /font files cannot be read here/,
  );
  await assert.rejects(
    createViewerSnapshot({
      ...defaults,
      text: fontText,
      contentTheme: typefaceTheme(),
      loadThemeFont: async () => ({
        mediaType: "text/html",
        bytes: new Uint8Array(4),
      }),
    }),
    /is not a font/,
  );
});
