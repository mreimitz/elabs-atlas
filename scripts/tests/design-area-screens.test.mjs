// DG-325 fix round 1 (the design critic's verdict and the lead's rulings), rendered on the server:
// the read screens draw each design's stored values, the create control exists only when the
// screen is given a create handler and only for that section's owner, Set as default never covers
// a picture, and a count the hosted read does not return is never shown as a zero.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse, stringify } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/design/${path}`);
const data = await load("design-data.tsx");
const shared = await load("design-shared.tsx");
const overview = await load("design-overview.tsx");
const home = await load("design-home.tsx");
const systemPage = await load("design-system-page.tsx");
const source = await load("design-source.ts");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);
const { PLAIN_DOCUMENT_DESIGN, WHITEPAPER_DOCUMENT_DESIGN } =
  await import("../../src/themes/corporate/document-designs.mjs");
// A stored corporate story design: the frozen 1.1.2 text of the corporate one (a test fixture, so
// the screens draw the same model under every organization pack).
const corporate = parse(CORPORATE_1_1_2);

/** The designs as the hosted read gives them: no counts, stored settings, one default each. */
function hosted(extra = {}) {
  const documentDesign = (name, label, manifest, isDefault) => ({
    name,
    label,
    version: "1.0.0",
    theme: "corporate",
    isDefault,
    versions: [],
    settings: source.documentSettingsOf(manifest),
    look: source.documentLookOf(manifest),
  });
  const story = (name, label, isDefault) => ({
    name,
    label,
    version: "1.0.0",
    theme: "corporate",
    isDefault,
    versions: [],
    model: source.storyModelOf(corporate),
  });
  return {
    ...data.FIXTURE_DESIGN_DATA,
    createDraft: undefined,
    conflictBy: undefined,
    themeSummaries: data.FIXTURE_DESIGN_DATA.themeSummaries.map(
      ({ usage: _usage, ...theme }) => theme,
    ),
    artwork: data.FIXTURE_DESIGN_DATA.artwork.map(
      ({ usedBy: _usedBy, ...piece }) => piece,
    ),
    storyDesigns: [
      story("corporate", "Corporate", true),
      story("summit", "Summit", false),
    ],
    documentDesigns: [
      documentDesign("plain", "Plain", PLAIN_DOCUMENT_DESIGN, true),
      documentDesign(
        "whitepaper",
        "Whitepaper",
        WHITEPAPER_DOCUMENT_DESIGN,
        false,
      ),
    ],
    ...extra,
  };
}

/** A screen drawn with `value` as its data, as `view` says who looks. */
function render(element, value, view = {}) {
  return renderToStaticMarkup(
    createElement(
      data.DesignDataProvider,
      { value },
      createElement(
        shared.DesignViewProvider,
        {
          value: {
            state: "filled",
            navigate: () => {},
            phone: false,
            canEdit: false,
            ...view,
          },
        },
        createElement(TooltipProvider, null, element),
      ),
    ),
  );
}

const LISTS = [
  ["Themes", overview.ThemesList],
  ["Story designs", overview.StoryDesignsList],
  ["Document designs", overview.DocumentDesignsList],
];

for (const [title, List] of LISTS) {
  test(`${title}: no create control without a create handler, even for its owner`, () => {
    const markup = render(createElement(List), hosted(), { canEdit: true });
    assert.doesNotMatch(markup, /data-create-draft/);
    assert.doesNotMatch(
      markup,
      />(New draft|New design|New theme|New story design|New document design)</,
    );
  });

  test(`${title}: with a handler the owner sees "New draft", a reader and a phone do not`, () => {
    const value = hosted({ createDraft: () => {} });
    const owner = render(createElement(List), value, { canEdit: true });
    assert.match(owner, /data-create-draft="[a-z]+"/);
    assert.match(owner, /New draft/);
    for (const view of [{ canEdit: false }, { canEdit: true, phone: true }])
      assert.doesNotMatch(
        render(createElement(List), value, view),
        /data-create-draft|New draft/,
        JSON.stringify(view),
      );
  });
}

test("New theme (DG-327): only on the Themes page, for its owner on a wide screen, given a handler", () => {
  const value = hosted({ createDraft: () => {}, createTheme: () => {} });
  const owner = render(createElement(overview.ThemesList), value, {
    canEdit: true,
  });
  assert.match(owner, /data-create-theme=""/);
  assert.match(owner, />New theme</);
  assert.match(owner, /data-create-draft="themes"/, "New draft stays");
  for (const view of [
    { canEdit: false },
    { canEdit: true, phone: true },
    { canEdit: true, state: "readonly" },
  ])
    assert.doesNotMatch(
      render(createElement(overview.ThemesList), value, view),
      /data-create-theme|New theme/,
      JSON.stringify(view),
    );
  assert.doesNotMatch(
    render(
      createElement(overview.ThemesList),
      hosted({ createDraft: () => {} }),
      {
        canEdit: true,
      },
    ),
    /data-create-theme|New theme/,
    "no handler, no control",
  );
  for (const screen of [
    overview.ArtworkList,
    overview.StoryDesignsList,
    overview.DocumentDesignsList,
  ])
    assert.doesNotMatch(
      render(createElement(screen), value, { canEdit: true }),
      /data-create-theme|New theme/,
    );
});

test("New design system (DG-603): on Design home only given a handler and on a wide screen", () => {
  const value = hosted({ startNewSystem: () => {} });
  const wide = render(createElement(home.DesignHome), value, { canEdit: true });
  assert.match(wide, /data-create-theme=""/);
  assert.match(wide, /New design system/);
  assert.doesNotMatch(
    render(createElement(home.DesignHome), value, {
      canEdit: true,
      phone: true,
    }),
    /data-create-theme|New design system/,
  );
  assert.doesNotMatch(
    render(
      createElement(home.DesignHome),
      hosted({ startNewSystem: undefined }),
      { canEdit: true },
    ),
    /data-create-theme|New design system/,
    "no handler, no control",
  );
});

test("DG-604: the Colours page's Edit opens the package's theme, for someone who may change themes, never for base, unfiled or on a phone", () => {
  const packages = [
    {
      documentId: "package",
      name: "corporate",
      label: "Corporate kit",
      version: "1.2.0",
      publicationId: "publication-package",
      members: [
        {
          documentId: "theme-corporate",
          kind: "theme",
          name: "corporate",
          version: "1.0.0",
          publicationId: "publication-theme-corporate",
        },
      ],
    },
  ];
  const areaData = (themes) => ({
    themes: [],
    themeSummaries: [{ name: "loose" }, { name: "corporate" }],
    storyDesigns: [],
    documentDesigns: [],
    packages,
    entryIds: new Map([
      ["themes:loose", "theme-loose"],
      ["themes:corporate", "theme-corporate"],
    ]),
    changes: { themes, stories: false, documents: false },
  });
  const edit = systemPage.colourEditTheme;
  const wide = { canEdit: true, phone: false };
  assert.equal(edit(areaData(true), "package", wide), "corporate");
  assert.equal(
    edit(areaData(false), "package", wide),
    null,
    "a reader, or an owner of other kinds only, has no Edit",
  );
  assert.equal(
    edit(areaData(true), "package", { ...wide, state: "readonly" }),
    null,
    "no Edit in a read-only or restricted state",
  );
  assert.equal(
    edit(areaData(true), "package", { ...wide, state: "restricted" }),
    null,
  );
  assert.equal(edit(areaData(true), "base", wide), null);
  assert.equal(edit(areaData(true), "unfiled", wide), null);
  assert.equal(
    edit(areaData(true), "package", { canEdit: true, phone: true }),
    null,
  );
  assert.equal(
    edit({ ...areaData(true), entryIds: undefined }, "package", wide),
    null,
    "no Edit before the area's read names the package's theme",
  );
});

test("DG-608 (C2): the Colours page's More menu offers one New design system, which may copy the page's system", () => {
  const started = [];
  const data = (themes, extra = {}) => ({
    themes: [],
    themeSummaries: [],
    storyDesigns: [],
    documentDesigns: [],
    packages: [],
    changes: { themes, stories: false, documents: false },
    createTheme: () => started.push("theme"),
    createDraft: (section) => started.push(`draft:${section}`),
    startNewSystem: (from) => started.push(`system:${from?.id ?? "empty"}`),
    ...extra,
  });
  const create = systemPage.colourCreateActions;
  const wide = { canEdit: true, phone: false, state: "filled" };
  const shown = { id: "package", label: "Corporate kit", members: [] };
  const editor = create(data(true), "package", wide, shown);
  assert.deepEqual(
    Object.keys(editor),
    ["newSystem"],
    "no New theme, no New draft",
  );
  editor.newSystem();
  create(data(true), "package", wide).newSystem();
  assert.deepEqual(
    started,
    ["system:package", "system:empty"],
    "a copy of the page's system once it is read, else empty",
  );
  const none = { newSystem: null };
  assert.deepEqual(create(data(false), "package", wide), none, "a reader");
  assert.deepEqual(create(data(true), "base", wide), none, "base");
  assert.deepEqual(create(data(true), "unfiled", wide), none);
  assert.deepEqual(
    create(data(true), "package", { ...wide, phone: true }),
    none,
    "never on a phone",
  );
  assert.deepEqual(
    create(data(true), "package", { ...wide, state: "readonly" }),
    none,
  );
  assert.deepEqual(
    create(data(true, { startNewSystem: undefined }), "package", wide),
    none,
    "no handler, no control",
  );
});

test("DG-547: the Themes page groups a theme package's designs under its name and version", () => {
  const member = (kind, name) => ({
    documentId: `${kind}-${name}`,
    kind,
    name,
    version: "1.0.0",
    publicationId: `publication-${kind}-${name}`,
  });
  const packages = [
    {
      documentId: "package",
      name: "corporate",
      label: "Corporate kit",
      version: "1.2.0",
      publicationId: "publication-package",
      members: [
        member("theme", "corporate"),
        member("story-template", "corporate"),
        member("document-design", "whitepaper"),
      ],
    },
  ];
  const dom = (extra) =>
    new JSDOM(
      render(createElement(overview.ThemesList), hosted(extra), {
        canEdit: true,
      }),
    ).window.document;
  const page = dom({ packages });
  const group = page.querySelector('[data-design-package="corporate"]');
  assert.equal(group.querySelector("h2").textContent, "Corporate kit");
  assert.equal(
    group.querySelector("[data-design-package-version]").textContent,
    "Theme package · 1.2 · 3 designs",
  );
  assert.equal(group.querySelectorAll("ul > li").length, 3);
  assert.match(group.textContent, /Story design · 1\.0/);
  assert.match(group.textContent, /Document design · 1\.0/);
  const rest = page.querySelector("[data-design-package-none]");
  assert.equal(rest.querySelector("h2").textContent, "Other themes");
  assert.doesNotMatch(rest.textContent, /Corporate kit/);
  // Without a package the page is the plain grid of before: no group and no "Other themes".
  const plain = dom({});
  assert.equal(plain.querySelector("[data-design-package]"), null);
  assert.equal(plain.querySelector("[data-design-package-none]"), null);
});

test("New theme (DG-327): an empty Themes page offers it, where no draft can start", () => {
  const value = hosted({
    themeSummaries: [],
    createDraft: () => {},
    draftable: () => false,
    createTheme: () => {},
  });
  const markup = render(createElement(overview.ThemesList), value, {
    canEdit: true,
    state: "empty",
  });
  assert.equal(
    markup.match(/data-create-theme=""/g)?.length,
    1,
    "New theme once: in the empty message, not again in the bar",
  );
  assert.doesNotMatch(markup, /data-create-draft/);
});

test("DG-548: Story designs and Document designs start a new one too, published designs or not", () => {
  const handlers = {
    createTheme: () => {},
    createStoryDesign: () => {},
    createDocumentDesign: () => {},
  };
  for (const [List, mark, label] of [
    [overview.StoryDesignsList, "story-design", "New story design"],
    [overview.DocumentDesignsList, "document-design", "New document design"],
  ]) {
    const published = hosted({ createDraft: () => {}, ...handlers });
    const owner = render(createElement(List), published, { canEdit: true });
    assert.match(owner, new RegExp(`data-create-${mark}=""`));
    assert.match(owner, new RegExp(`>${label}<`));
    assert.match(owner, /data-create-draft=/, "New draft stays");
    const empty = render(
      createElement(List),
      hosted({
        storyDesigns: [],
        documentDesigns: [],
        createDraft: () => {},
        draftable: () => false,
        ...handlers,
      }),
      { canEdit: true, state: "empty" },
    );
    assert.equal(
      empty.match(new RegExp(`data-create-${mark}=""`, "g"))?.length,
      1,
      `${label} once on the empty page`,
    );
    assert.doesNotMatch(empty, /data-create-draft/);
    for (const view of [{ canEdit: false }, { canEdit: true, phone: true }])
      assert.doesNotMatch(
        render(createElement(List), published, view),
        new RegExp(`data-create-${mark}`),
      );
  }
});

test("the empty sections and the overview offer no create control without a handler", () => {
  const empty = hosted({
    themeSummaries: [],
    artwork: [],
    storyDesigns: [],
    documentDesigns: [],
  });
  const view = { canEdit: true, state: "empty" };
  for (const screen of [
    home.DesignHome,
    overview.ArtworkList,
    ...LISTS.map(([, List]) => List),
  ])
    assert.doesNotMatch(
      render(
        createElement(screen),
        { ...empty, startNewSystem: undefined },
        view,
      ),
      /data-create-draft|>(New [a-z ]+|Add artwork)</,
    );
});

/** The card of one entry, from its open button to the next card. */
function cardOf(markup, open) {
  const at = markup.indexOf(`data-open="${open}"`);
  assert.ok(at >= 0, `the card ${open} is drawn`);
  const start = markup.lastIndexOf("<li", at);
  const end = markup.indexOf("</li>", at);
  return markup.slice(start, end);
}

test("Set as default sits at the end of the title row, an outline button that covers no picture", () => {
  const value = hosted({ administrator: true, setDefault: async () => {} });
  const markup = render(createElement(overview.DocumentDesignsList), value);
  const card = cardOf(markup, "document-whitepaper");
  const title = card.match(/<[^>]*data-card-title[^>]*>/)?.[0] ?? "";
  assert.match(title, /\bpe-32\b/, "the title row reserves the button's width");
  assert.match(
    card.slice(card.indexOf("data-card-title")),
    /h-control-sm w-0/,
    "a steady title row height",
  );
  const slot = card.slice(card.indexOf("data-card-action"));
  const button = slot.match(/<button[^>]*data-set-default[^>]*>/)?.[0] ?? "";
  assert.ok(button, "Set as default is in the action slot");
  assert.doesNotMatch(button, /\babsolute\b/);
  assert.doesNotMatch(button, /\bbg-primary\b/, "an outline button");
  // The slot sits after the open button: nothing in it is laid over the picture's row.
  assert.ok(card.indexOf("data-card-action") > card.indexOf("</button>"));
  assert.match(
    card.match(/<[^>]*data-card-action[^>]*>/)?.[0] ?? "",
    /\brow-start-2\b/,
  );
});

test("the default card shows its Default badge in that same slot, and a reader gets no button", () => {
  const value = hosted({ administrator: true, setDefault: async () => {} });
  const admin = cardOf(
    render(createElement(overview.DocumentDesignsList), value),
    "document-plain",
  );
  const slot = admin.slice(admin.indexOf("data-card-action"));
  assert.match(slot, />Default</);
  assert.doesNotMatch(admin, /data-set-default/);
  const reader = render(createElement(overview.DocumentDesignsList), hosted());
  assert.doesNotMatch(reader, /data-set-default/);
  assert.match(cardOf(reader, "document-plain"), /data-card-action/);
});

test("a count the hosted read does not return is left out, never drawn as a zero", () => {
  for (const [title, List] of [...LISTS, ["Artwork", overview.ArtworkList]]) {
    const markup = render(createElement(List), hosted());
    assert.doesNotMatch(
      markup,
      />[^<]*\b0 (stories|story|documents?|layouts?|diagrams?|uses?)\b/i,
      title,
    );
    assert.doesNotMatch(markup, /used (by|in) 0|in 0 /i, title);
    assert.doesNotMatch(markup, /undefined/, title);
  }
  // The prototype's fixtures still carry counts, and still draw them.
  assert.match(
    render(
      createElement(overview.DocumentDesignsList),
      data.FIXTURE_DESIGN_DATA,
    ),
    /\d+ documents?/,
  );
});

const pagesOf = (markup, name) => cardOf(markup, `document-${name}`);

test("Plain and Whitepaper cards draw what each stored design says", () => {
  const markup = render(createElement(overview.DocumentDesignsList), hosted());
  const plain = pagesOf(markup, "plain");
  const whitepaper = pagesOf(markup, "whitepaper");
  // Both: the primary logo on the cover, top left, where the settings say.
  for (const card of [plain, whitepaper]) {
    assert.match(card, /data-document-thumbnail/);
    assert.match(
      card,
      /data-document-zone="cover-logo"[^>]*data-anchor="top-left"/,
    );
  }
  // Only Whitepaper has cover and chapter art, the stored pieces.
  assert.match(whitepaper, /data-art="streak-light"/);
  assert.match(whitepaper, /data-art="data-lines"/);
  assert.doesNotMatch(plain, /data-art=/);
  // Plain has a contents page; Whitepaper turned it off.
  assert.match(plain, /data-document-page="contents"/);
  assert.doesNotMatch(whitepaper, /data-document-page="contents"/);
});

test("a document design's read screen previews the same stored look", () => {
  const value = hosted();
  const draw = (name) =>
    render(createElement(overview.DocumentDesignEditor, { name }), value, {
      state: "readonly",
    });
  const plain = draw("plain");
  const whitepaper = draw("whitepaper");
  assert.match(plain, /data-page-preview/);
  assert.match(plain, /data-document-page="contents"/);
  assert.doesNotMatch(plain, /data-art=/);
  assert.match(whitepaper, /data-page-preview/);
  assert.match(whitepaper, /data-art="streak-light"/);
  assert.match(whitepaper, /data-art="data-lines"/);
  assert.doesNotMatch(whitepaper, /data-document-page="contents"/);
});

test("the Document designs intro promises only what stored designs show", () => {
  const markup = render(createElement(overview.DocumentDesignsList), hosted());
  assert.match(markup, /Cover, logo and chapter art for documents\./);
  assert.doesNotMatch(markup, /Page size, margins, headers and footers/);
});

test("Design home's loading screen uses the library loading state, not the old four-card skeleton", () => {
  const markup = render(createElement(home.DesignHome), hosted(), {
    state: "loading",
  });
  assert.doesNotMatch(markup, /data-overview-skeleton/);
});

test("phone: a setting's label stays on one line and its value wraps beside it", () => {
  const markup = render(
    createElement(overview.DocumentDesignEditor, { name: "whitepaper" }),
    hosted(),
    { phone: true, state: "readonly" },
  );
  // DG-328 replaced the old <dl> of stored settings with setting rows (family, colours, fonts,
  // logo); the intent stays: a row's label keeps one line and the value beside it wraps.
  const rows = markup.match(/data-setting-row=/g) ?? [];
  const labels =
    markup.match(/<span class="truncate text-body font-medium">/g) ?? [];
  const heads =
    markup.match(/<div class="flex min-w-0 items-baseline justify-between/g) ??
    [];
  assert.ok(rows.length >= 5, "every stored setting has a row");
  assert.ok(labels.length >= 5, "every row has a one-line label");
  // DG-328 C: every row, the logo's too, has the one-line label and the shrinkable head.
  assert.equal(labels.length, rows.length, "every row has a one-line label");
  assert.equal(
    heads.length,
    rows.length,
    "its value sits beside it, shrinkable",
  );
});

// DG-325 fix round 2.
const documentLook = await load("document-look.tsx");

test("a document design's read screen shows sample copy; its card keeps bars", () => {
  const look = source.documentLookOf(WHITEPAPER_DOCUMENT_DESIGN);
  const screen = renderToStaticMarkup(
    createElement(documentLook.DocumentLookPreview, { look, variables: {} }),
  );
  assert.match(screen, /data-page-sample="cover"/);
  assert.match(screen, /data-page-sample="chapter"/);
  assert.match(screen, /--atlas-brand-document-heading-1/);
  assert.match(screen, /--atlas-brand-document-body/);
  const words = screen
    .slice(screen.indexOf('data-page-sample="chapter"'))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  assert.ok(words.split(" ").length >= 12, `sample copy: ${words}`);
  const card = renderToStaticMarkup(
    createElement(documentLook.DocumentThumbnail, { look, variables: {} }),
  );
  assert.doesNotMatch(card, /data-page-sample/);
  assert.equal(card.replace(/<[^>]+>/g, "").trim(), "");
});

test("a document page keeps one size whatever its design's page count, and the whitepaper's title stands clear of its cover art", async () => {
  const text = await readFile(
    new URL("../../src/design/document-look.tsx", import.meta.url),
    "utf8",
  );
  // At most three tracks, and an empty one stays: `auto-fit` made two pages larger than three
  // (critic r11; design-area-browser measures Plain against Whitepaper from 1280 to 1920).
  assert.match(
    text,
    /grid-cols-\[repeat\(auto-fill,minmax\(min\(100%,max\(17rem,calc\(\(100%-2rem\)\/3-1px\)\)\),1fr\)\)\]/,
  );
  // A phone reads one page across (design-area-browser measures it): two columns are thumbnails.
  assert.doesNotMatch(text, /max-sm:grid-cols-2/);
  assert.doesNotMatch(text, /auto-fit/);
  assert.match(text, /"top-\[26%\]"/);
  assert.doesNotMatch(text, /top-\[30%\]/);
});

test("a title row spaces its badges, and the section copy wraps evenly", async () => {
  const text = await readFile(
    new URL("../../src/design/design-overview.tsx", import.meta.url),
    "utf8",
  );
  assert.match(text, /flex min-w-0 items-center gap-2/);
  assert.ok((text.match(/text-pretty/g) ?? []).length >= 2);
});

test("DG-327 (critic round 2): two contrast chips side by side name their scheme in words", () => {
  const chip = (schemeShown) =>
    renderToStaticMarkup(
      createElement(shared.ContrastChip, {
        ink: "#1a1a1a",
        surface: "#ffffff",
        kind: "text",
        scheme: "Dark",
        schemeShown,
      }),
    );
  const shown = chip(true);
  assert.match(shown, /<span class="font-medium" data-contrast-scheme="">Dark/);
  assert.doesNotMatch(shown, /sr-only">Dark/);
  // One chip alone keeps the scheme for a screen reader only.
  const alone = chip(false);
  assert.match(alone, /<span class="sr-only">Dark: <\/span>/);
  assert.doesNotMatch(alone, /data-contrast-scheme/);
});

test("DG-327 (critic round 2): the theme editor's refusal says each reason in plain words", async () => {
  const theme = await load("theme-editor.tsx");
  const note = (reason, detail = null) =>
    renderToStaticMarkup(
      createElement(theme.RefusalNote, {
        refusal: { reason, detail, what: "Visited link" },
        onOpenSource: () => {},
      }),
    )
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const said = {
    changed: note("changed"),
    invalid: note("invalid"),
    alias: note("source-only", "an alias"),
    aliasOnTheWay: note("source-only", "an alias on the way"),
    anchor: note("source-only", "the entry defines an anchor"),
    other: note("source-only", "a block scalar"),
  };
  assert.equal(
    said.alias,
    "Visited link is written as an alias in the text, so the Form leaves it alone. Nothing was changed. Change it in Source.Open in Source",
  );
  assert.equal(said.aliasOnTheWay, said.alias);
  assert.match(
    said.anchor,
    /^Visited link is shared with another entry through an alias in the text, so the Form leaves it alone\./,
  );
  assert.match(
    said.other,
    /^Visited link is written in a way the Form cannot change without rewriting other lines, so the Form leaves it alone\./,
  );
  assert.match(
    said.invalid,
    /^The draft’s text has a mistake, so the Form leaves Visited link alone\. Nothing was changed\. Fix the text in Source\.Open in Source$/,
  );
  assert.match(
    said.changed,
    /^Visited link was edited in the text after the Form drew it, so your change was not written\. Nothing was changed\./,
  );
  // Every reason reassures; only the ones Source can write offer it; none says "form" twice.
  for (const [key, text] of Object.entries(said)) {
    assert.match(text, /Nothing was changed\./, key);
    assert.equal(/Open in Source$/.test(text), key !== "changed", key);
    assert.doesNotMatch(text, /in a form/, key);
  }
  const markup = renderToStaticMarkup(
    createElement(theme.RefusalNote, {
      refusal: { reason: "source-only", detail: "an alias", what: "Accent" },
    }),
  );
  assert.match(markup, /role="status"/);
  assert.match(markup, /data-refusal="source-only"/);
  assert.match(markup, /<span class="font-medium">Accent<\/span>/);
  // DG-327 (critic round 3): no Source to open, no button; with one, the story editor's button.
  assert.doesNotMatch(markup, /<button/);
  const offered = renderToStaticMarkup(
    createElement(theme.RefusalNote, {
      refusal: { reason: "source-only", detail: "an alias", what: "Accent" },
      onOpenSource: () => {},
    }),
  );
  assert.match(offered, /data-open-source=""/);
  assert.match(offered, /lucide-file-code/);
});

test("DG-327 (critic round 3): split by scheme, each line says its own scheme's status", async () => {
  const theme = await load("theme-editor.tsx");
  const fixtures = await load("design-fixtures.ts");
  const role = fixtures.ROLES.find((entry) => entry.id === "brand.ink");
  const published = fixtures.THEMES.find((layer) => layer.name === "corporate");
  // The draft changes only the dark ink; the light ink stays the published override.
  const drafted = {
    ...published,
    values: {
      ...published.values,
      "brand.ink": { ...published.values["brand.ink"], dark: "#FFFFFF" },
    },
  };
  const themes = fixtures.THEMES.map((layer) =>
    layer.name === "corporate" ? drafted : layer,
  );
  const markup = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(theme.RoleRow, {
        role,
        themes,
        themeName: "corporate",
        draft: {},
        baseline: published,
        open: true,
        editable: false,
        viewNote: null,
        refusal: null,
        onToggle: () => {},
        onShow: () => {},
        onEdit: () => true,
        onFieldDone: () => {},
      }),
    ),
  );
  const said = (scheme) => {
    const field = markup
      .split(`data-scheme-field="${scheme}"`)[1]
      ?.split("data-scheme-field=")[0];
    assert.ok(field, `the ${scheme} field is drawn`);
    return field.match(/data-field-provenance="">([^<]*)</)?.[1] ?? null;
  };
  assert.match(markup, /data-row-status=""/);
  assert.equal(said("dark"), "Changed in this draft");
  assert.equal(said("light"), "Overridden");
});

/** A read-only open RoleRow of `roleId` whose draft holds `light` and `dark`. */
async function viewRow(roleId, light, dark, open = true, extra = {}) {
  const theme = await load("theme-editor.tsx");
  const fixtures = await load("design-fixtures.ts");
  const role = fixtures.ROLES.find((entry) => entry.id === roleId);
  const published = fixtures.THEMES.find((layer) => layer.name === "corporate");
  const drafted = {
    ...published,
    values: { ...published.values, ...extra, [roleId]: { light, dark } },
  };
  const themes = fixtures.THEMES.map((layer) =>
    layer.name === "corporate" ? drafted : layer,
  );
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(theme.RoleRow, {
        role,
        themes,
        themeName: "corporate",
        draft: {},
        baseline: published,
        open,
        editable: false,
        viewNote: null,
        refusal: null,
        onToggle: () => {},
        onShow: () => {},
        onEdit: () => true,
        onFieldDone: () => {},
      }),
    ),
  );
}

test("DG-327 (critic round 5): View draws one Light and dark line when both schemes agree, as Edit does", async () => {
  const same = await viewRow("brand.accent", "#009845", "#009845");
  assert.match(same, /data-scheme-field="both"/);
  assert.doesNotMatch(same, /data-scheme-field="(light|dark)"/);
  assert.match(same, />Light and dark</);
  // Two lines only when the colours differ.
  const differ = await viewRow("brand.accent", "#009845", "#33AA66");
  assert.match(differ, /data-scheme-field="light"/);
  assert.match(differ, /data-scheme-field="dark"/);
  assert.doesNotMatch(differ, /data-scheme-field="both"/);
});

test("DG-327 (critic round 5): a phone row keeps its status, on the line it shares with the chip", async () => {
  const markup = await viewRow("brand.ink", "#111111", "#EEEEEE", false);
  const status = markup.match(/<span class="([^"]*)"[^>]*data-row-status=""/);
  assert.ok(status, "the row draws its status");
  assert.doesNotMatch(status[1], /(^|\s)hidden(\s|$)/, "no width hides it");
  // The status and the chip share one wrapper on a phone, which steps aside from sm.
  const meta = markup.split('data-row-meta=""')[1] ?? "";
  assert.match(meta, /data-chip-slot=""[\s\S]*data-row-status=""/);
  assert.match(markup, /sm:contents[^"]*"[^>]*data-row-meta=""/);
});

test("DG-327 (critic round 6): one colour on one Surface is one chip with no scheme, and it travels with 'on Surface'", async () => {
  const chips = (markup) => (markup.match(/data-contrast="/g) ?? []).length;
  const tail = (markup) => markup.split('data-contrast-tail=""')[1] ?? "";
  // Both schemes read Accent on the same white Surface: one ratio, said once.
  const shared = await viewRow("brand.accent", "#009845", "#009845", true, {
    "brand.surface": { light: "#FFFFFF", dark: "#FFFFFF" },
  });
  const field = shared.split('data-scheme-field="both"')[1] ?? "";
  assert.equal(chips(field), 1);
  assert.doesNotMatch(field, /data-contrast-scheme/);
  assert.match(
    shared,
    /class="inline-flex items-center gap-1.5 whitespace-nowrap" data-contrast-tail=""/,
  );
  assert.match(tail(shared), /data-contrast="[\s\S]*on Surface/);
  // Two surfaces: two chips naming their scheme; the Dark one keeps "on Surface" beside it.
  const two = await viewRow("brand.accent", "#009845", "#009845");
  const both = two.split('data-scheme-field="both"')[1] ?? "";
  assert.equal(chips(both), 2);
  assert.match(both, /data-contrast-scheme="">Light/);
  assert.match(tail(two), /data-contrast-scheme="">Dark[\s\S]*on Surface/);
});

test("DG-327 (critic round 6): a one-colour field over two stored colours shows none and measures none", async () => {
  const theme = await load("theme-editor.tsx");
  const fixtures = await load("design-fixtures.ts");
  const role = fixtures.ROLES.find((entry) => entry.id === "brand.accent");
  const field = (apart) =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(theme.SchemeField, {
          role,
          scheme: "both",
          value: "#009845",
          apart,
          provenance: null,
          overridden: false,
          surfaces: { light: "#FFFFFF", dark: "#141414" },
          swatches: [],
          editable: true,
          onEdit: () => true,
          onFieldDone: () => {},
        }),
      ),
    );
  const apart = field({ light: "#009845", dark: "#3DBE73" });
  // The input is empty and asks for one colour; no chip measures the light colour as both.
  assert.match(
    apart,
    /<input[^>]*placeholder="Type one colour for both"[^>]*value=""/,
  );
  assert.doesNotMatch(apart, /data-field-contrast/);
  assert.doesNotMatch(apart, /data-contrast="/);
  assert.match(
    apart.replace(/<[^>]+>/g, ""),
    /Now: Light #009845 · Dark #3DBE73\. The colour you type sets both\./,
  );
  assert.match(apart, /aria-describedby="hex-brand-accent-both-now"/);
  // One stored colour: the field shows it and measures it.
  const together = field(null);
  assert.match(together, /<input[^>]*value="#009845"/);
  assert.match(together, /data-field-contrast/);
  assert.doesNotMatch(together, /data-both-apart/);
});

test("DG-327 (critic round 6): a swatch's frame is the strong rule, so a swatch the colour of its row still shows", () => {
  const markup = renderToStaticMarkup(
    createElement(shared.Swatch, { value: "#FFFFFF", label: "Surface" }),
  );
  assert.match(markup, /border border-border-strong/);
  assert.doesNotMatch(markup, /border-border(\s|")/);
});

test("a draft whose text is no document design is the source's to fix, not a store that failed", () => {
  // DG-328 fix round 1 (walk): `design: [x]` reads as YAML but names no design; the page said
  // "This document design did not load … could not reach the design store".
  const draw = (text) =>
    render(
      createElement(overview.DocumentDesignEditor, {
        name: "Whitepaper (draft)",
        draft: {
          text,
          apply: () => {},
          status: "saved",
          editable: false,
          mayEdit: true,
          reveal: () => {},
          inSource: false,
        },
      }),
      hosted(),
      { embedded: true },
    );
  for (const text of [
    "design: [the source does not read\n]\n",
    "design: whitepaper\nfamily: plain: whitepaper\n",
  ]) {
    const markup = draw(text);
    assert.match(markup, /data-source-broken="unread"/, JSON.stringify(text));
    assert.match(markup, /The Form cannot show this draft/);
    assert.match(
      markup,
      /Its text has a mistake or does not say which document design it is\. Fix it in Source; nothing was changed\./,
    );
    assert.match(markup, /Fix it in Source/);
    assert.doesNotMatch(markup, /did not load/);
  }
});

test("DG-328 (critic round 2): a phone's draft page opens with where to change settings", () => {
  // A phone never enters Edit, so the draft is not `editable` there; the note follows whether
  // this person may edit the draft at all (the theme editor's rule).
  const text = stringify(WHITEPAPER_DOCUMENT_DESIGN);
  const draw = (mayEdit, view = {}) =>
    render(
      createElement(overview.DocumentDesignEditor, {
        name: "Whitepaper (draft)",
        draft: {
          text,
          apply: () => {},
          status: "saved",
          editable: false,
          mayEdit,
          reveal: () => {},
          inSource: false,
        },
      }),
      hosted(),
      { embedded: true, phone: true, ...view },
    );
  const note =
    /<p[^>]*data-phone-note=""[^>]*>Change settings on a larger screen\. Here you can look through them\.<\/p>/;
  const markup = draw(true);
  assert.match(markup, note);
  // First in the settings column, above Family.
  const at = markup.search(note);
  const family = markup.indexOf('data-setting="family"');
  assert.ok(at > 0 && family > at);
  // Nothing in the settings column comes before it.
  assert.doesNotMatch(
    markup.slice(0, at),
    /data-refusal|data-design-notice|data-draft-view-note/,
  );
  // While loading, the skeleton keeps the note's place.
  assert.match(draw(true, { state: "loading" }), /data-skeleton-phone-note/);
  // Someone who may not edit the draft, and a wide screen, get no such note.
  assert.doesNotMatch(draw(false), /data-phone-note/);
  assert.doesNotMatch(
    draw(false, { state: "loading" }),
    /data-skeleton-phone-note/,
  );
  assert.doesNotMatch(draw(true, { phone: false }), /data-phone-note/);
});

for (const phone of [false, true]) {
  test(`DG-619: a document entry's skeleton holds every setting it lands on (${phone ? "phone" : "wide"})`, () => {
    const parse = (markup) => new JSDOM(markup).window.document;
    const landed = parse(
      render(
        createElement(overview.DocumentDesignEditor, { name: "plain" }),
        hosted(),
        { state: "readonly", phone },
      ),
    );
    const waiting = parse(
      render(
        createElement(overview.DocumentDesignEditorSkeleton, {
          trail: [],
          pages: 2,
        }),
        hosted(),
        { state: "loading", phone },
      ),
    );
    const plain = (node) => node.textContent.replace(/\s+/g, " ").trim();
    const texts = (doc, selector) =>
      [...doc.querySelectorAll(selector)].map(plain);
    // One block holds the settings column, and the notice above it is inside.
    const first = waiting.querySelectorAll("[data-skeleton-first]");
    assert.equal(first.length, 1);
    assert.ok(first[0].querySelector("[data-skeleton-notice]"));
    // The same sections and the same rows, in the same order, each with its name.
    const sections = texts(landed, "section[data-section] > h2");
    assert.ok(sections.length >= 4);
    assert.deepEqual(
      texts(waiting, "[data-skeleton-section] > :first-child"),
      sections,
    );
    const label = ".truncate.text-body.font-medium";
    const labels = texts(landed, label);
    assert.equal(
      labels.length,
      landed.querySelectorAll("[data-setting-row]").length,
    );
    assert.deepEqual(texts(waiting, label), labels);
    assert.equal(
      waiting.querySelectorAll("[data-skeleton-setting]").length,
      labels.length,
    );
    // The lines that wrap by width are the same words: the notice, the hints, the closing note.
    const held = plain(first[0]);
    const lines = texts(
      landed,
      '[role="alert"], section[data-section] .text-pretty.text-caption, p.text-caption',
    ).filter(Boolean);
    assert.ok(lines.length >= labels.length);
    for (const line of lines) assert.ok(held.includes(line), line);
    // None of it is read out or can be reached.
    for (const node of first[0].querySelectorAll("p, label, input, button"))
      assert.ok(
        node.closest('.invisible[aria-hidden="true"]'),
        node.outerHTML.slice(0, 200),
      );
  });
}

test("a published document design read in Design draws its overrides as documents do (review F1)", async () => {
  // Two published designs, read as the hosted area reads them: the whitepaper with its cover logo
  // on dark (the inverse logo) and a copy with its logo on light (the primary), each setting its
  // own colours, display font and logos.
  const FOLDER = "11111111-1111-4111-8111-111111111111";
  const overrides = {
    brand: { accent: "#7C3AED", ink: "#222222" },
    document: { band: "#0F2D4F" },
    fonts: { display: "Inter" },
    logos: { primary: "own-light", inverse: "own-dark" },
  };
  const dark = JSON.parse(JSON.stringify(WHITEPAPER_DOCUMENT_DESIGN));
  dark.zones["cover-logo"].content = { logo: "inverse" };
  dark.overrides = overrides;
  const light = JSON.parse(JSON.stringify(WHITEPAPER_DOCUMENT_DESIGN));
  light.design = "brochure";
  light.label = "Brochure";
  light.overrides = overrides;
  const texts = { dark: stringify(dark), light: stringify(light) };
  const client = {
    async getDesignArea() {
      return {
        value: {
          children: { items: [{ id: FOLDER, slot: "design-documents" }] },
          viewer: {
            administrator: false,
            sections: [{ folderId: FOLDER, changes: false, owners: [] }],
          },
        },
      };
    },
    async listLibrary() {
      return {
        items: ["dark", "light"].map((id, index) => ({
          id,
          kind: "document-design",
          title: id,
          publicationNumber: index + 1,
          owner: { id: "o", displayName: "Owner" },
          publishedAt: "2026-11-19T00:00:00Z",
        })),
      };
    },
    async getPublishedDocument(id) {
      return { snapshot: { root: { yaml: texts[id] } } };
    },
  };
  const read = await source.loadHostedDesign(client, []);
  const designs = read.data.documentDesigns;
  assert.deepEqual(
    designs.map((design) => design.name),
    ["whitepaper", "brochure"],
  );
  for (const design of designs)
    assert.deepEqual(design.overrides, {
      colours: {
        "brand.accent": "#7C3AED",
        "brand.ink": "#222222",
        "document.band": "#0F2D4F",
      },
      fonts: { display: "Inter" },
      logo: "own-light",
      inverseLogo: "own-dark",
    });
  // The read-only page (no draft) draws them: the colours and font on the sample page, and the
  // cover logo of the zone's role, as the document's cover draws it.
  const value = hosted({ documentDesigns: designs });
  const draw = (name) =>
    render(createElement(overview.DocumentDesignEditor, { name }), value, {
      state: "readonly",
    });
  const coverLogo = (markup) => {
    const zone = markup.indexOf('data-document-zone="cover-logo"');
    assert.ok(zone >= 0, "the sample cover draws the logo zone");
    return /<img[^>]*src="([^"]+)"/.exec(markup.slice(zone))?.[1];
  };
  const whitepaper = draw("whitepaper");
  assert.match(whitepaper, /--atlas-brand-accent:\s*#7C3AED/i);
  assert.match(whitepaper, /--atlas-brand-ink:\s*#222222/i);
  // The theme sets no font, so Inter (not the first shipped font) is the design's own.
  assert.match(whitepaper, /--atlas-theme-font-display:(?:&quot;|[^;])*Inter/);
  assert.equal(coverLogo(whitepaper), "/icons/design/own-dark.svg");
  assert.equal(coverLogo(draw("brochure")), "/icons/design/own-light.svg");
});

// DG-603: the built-in design's list pages are never empty or silent: they say it cannot be
// edited and offer one primary action, the draft New draft starts, only to those who may start it.
for (const section of ["themes", "stories", "documents"]) {
  test(`the built-in design's ${section} page says it can't be edited and starts a draft`, () => {
    const markup = render(
      createElement(systemPage.BuiltInDesignPage, { section }),
      { ...hosted(), createDraft: () => {} },
      { canEdit: true },
    );
    assert.match(markup, /The built-in design can&#x27;t be edited/);
    assert.match(
      markup,
      /Start a design system from it to change colours, type and logos\./,
    );
    assert.equal(markup.match(/data-built-in-start/g)?.length, 1);
  });
}

test("the built-in design's page offers no action to someone who may not change it, or on a phone", () => {
  for (const view of [{ canEdit: false }, { canEdit: true, phone: true }]) {
    const markup = render(
      createElement(systemPage.BuiltInDesignPage, { section: "themes" }),
      { ...hosted(), createDraft: () => {} },
      view,
    );
    assert.match(markup, /The built-in design can&#x27;t be edited/);
    assert.doesNotMatch(markup, /data-built-in-start/);
  }
});

// A system page is ready only once its own read has settled: the area's read finishing first is
// what let a test count cards on a page still saying "Reading the design system".
const systemMarkup = (id, page) =>
  render(
    createElement(systemPage.DesignSystemPage, {
      id,
      page,
      renderScreen: () => createElement("p", null, "screen"),
    }),
    { ...hosted(), loadSystem: () => new Promise(() => {}) },
  );

test("a system page still reading its system is busy and not ready", () => {
  const markup = systemMarkup(
    "6f1d2c34-5b7e-4a90-8c12-3d4e5f60718a",
    "colours",
  );
  assert.match(markup, /Reading the design system/);
  assert.match(markup, /aria-busy="true"/);
  assert.doesNotMatch(markup, /data-system-ready/);
});

test("pages that wait for no system read are ready at once: unfiled and the built-in lists", () => {
  for (const [id, page] of [
    ["unfiled", "documents"],
    ["base", "slides"],
  ]) {
    const markup = systemMarkup(id, page);
    assert.match(markup, /data-system-ready=""/, id);
    assert.doesNotMatch(markup, /aria-busy/, id);
  }
});

// DG-604: Colours and Type are pages of the system's own read, base's too: they wait for it and
// never draw the area's lists; every local navigation entry carries its icon.
test("the Colours and Type pages wait for the system's read, base's too, and never draw a list screen", () => {
  for (const id of ["base", "6f1d2c34-5b7e-4a90-8c12-3d4e5f60718a"])
    for (const page of ["colours", "type"]) {
      const markup = render(
        createElement(systemPage.DesignSystemPage, {
          id,
          page,
          renderScreen: () => createElement("p", null, "screen"),
        }),
        { ...hosted(), loadSystem: () => new Promise(() => {}) },
        { state: "loading" },
      );
      assert.match(markup, /Reading the design system/, `${id}/${page}`);
      assert.doesNotMatch(markup, /The built-in design can/, `${id}/${page}`);
      assert.doesNotMatch(markup, />screen</, `${id}/${page}`);
      for (const entry of ["overview", "colours", "type", "slides", "usage"])
        assert.match(
          markup,
          new RegExp(`data-system-page-icon="${entry}"`),
          `${id}/${page}: ${entry} has its icon`,
        );
    }
});

test("a system's colours page lists only its theme members: no package group, no story or document cards", () => {
  const base = hosted();
  assert.ok(base.themeSummaries.length >= 2, "a theme outside the package too");
  const [inside, outside] = base.themeSummaries.map((entry) => entry.name);
  const ids = new Map([
    [`themes:${inside}`, "d0000000-0000-4000-8000-000000000001"],
    [`themes:${outside}`, "d0000000-0000-4000-8000-000000000002"],
    ["stories:corporate", "d0000000-0000-4000-8000-000000000003"],
    ["documents:plain", "d0000000-0000-4000-8000-000000000004"],
    ["documents:whitepaper", "d0000000-0000-4000-8000-000000000005"],
  ]);
  const member = (kind, name, key) => ({
    kind,
    name,
    label: name,
    version: "1.0.0",
    documentId: ids.get(key),
  });
  const system = "e0000000-0000-4000-8000-000000000001";
  const value = {
    ...base,
    entryIds: ids,
    packages: [
      {
        documentId: system,
        name: "corporate",
        label: "Corporate",
        version: "1.0.0",
        publicationId: "f0000000-0000-4000-8000-000000000001",
        members: [
          member("theme", inside, `themes:${inside}`),
          member("story-template", "corporate", "stories:corporate"),
          member("document-design", "plain", "documents:plain"),
          member("document-design", "whitepaper", "documents:whitepaper"),
        ],
      },
    ],
  };
  const markup = render(
    createElement(overview.ThemesList),
    systemPage.listedFor(value, system, "themes"),
  );
  const cards = [...markup.matchAll(/data-open="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(cards)], [`theme-${inside}`]);
  assert.doesNotMatch(markup, /data-design-package/);
  assert.doesNotMatch(markup, /Theme package/);
});

test("a list page waits for the area's own read: busy and not ready while the entries are unread", () => {
  for (const [id, page] of [
    ["unfiled", "documents"],
    ["unfiled", "colours"],
  ]) {
    const markup = render(
      createElement(systemPage.DesignSystemPage, {
        id,
        page,
        renderScreen: () => createElement("p", null, "screen"),
      }),
      { ...hosted(), loadSystem: () => new Promise(() => {}) },
      { state: "loading" },
    );
    assert.match(markup, /Reading the design area/, `${id}/${page}`);
    assert.match(markup, /aria-busy="true"/, `${id}/${page}`);
    assert.doesNotMatch(markup, /data-system-ready/, `${id}/${page}`);
    assert.doesNotMatch(markup, />screen</, `${id}/${page}`);
  }
});

// DG-327: while the area is read, an address to one design holds its place with the editor's
// skeleton. A member address of a design system is such an address too, and the skeleton stands
// inside the system's own frame, beside its local navigation, so the editor lands where it stood.
const SYSTEM_ID = "e0000000-0000-4000-8000-000000000001";
const MEMBER_ID = "d0000000-0000-4000-8000-000000000001";

test("a member address shows the editor's skeleton, in the system's frame, while the area is read", () => {
  for (const [page, editor] of [
    ["colours", "theme"],
    ["slides", "story"],
    ["documents", "document"],
  ]) {
    const markup = render(
      createElement(systemPage.DesignSystemPage, {
        id: SYSTEM_ID,
        page,
        member: MEMBER_ID,
        renderScreen: () => createElement("p", null, "screen"),
        renderSkeleton: (route) =>
          createElement("div", {
            "data-editor-skeleton": "",
            "data-skeleton-for": route.surface,
          }),
      }),
      { ...hosted(), loadSystem: () => new Promise(() => {}) },
      { state: "loading" },
    );
    assert.match(markup, new RegExp(`data-skeleton-for="${editor}"`), page);
    assert.match(markup, /Overview/, `${page}: local navigation is drawn`);
    assert.doesNotMatch(markup, />screen</, page);
    assert.doesNotMatch(markup, /data-system-ready/, page);
  }
});

test("the built-in design's list pages draw a bar: Design, Base, then the page", () => {
  for (const [page, label] of [
    ["colours", "Colours"],
    ["slides", "Slides"],
    ["documents", "Documents"],
  ]) {
    const markup = render(
      createElement(systemPage.DesignSystemPage, {
        id: "base",
        page,
        renderScreen: () => createElement("p", null, "screen"),
      }),
      hosted(),
    );
    assert.match(
      markup,
      /data-slot="design-bar"|<nav[^>]*aria-label="breadcrumb"/i,
      page,
    );
    const trail =
      markup.match(/<nav[^>]*aria-label="breadcrumb"[\s\S]*?<\/nav>/i)?.[0] ??
      "";
    assert.match(trail, /Design/, page);
    assert.match(trail, /Base/, page);
    assert.match(trail, new RegExp(label), page);
    assert.doesNotMatch(
      trail,
      /Built in/,
      `${page}: the state is not drawn twice`,
    );
  }
});

test("DG-606: the Slides and Documents pages' More menu offers the former lists' actions, by role", () => {
  const log = [];
  const summaries = (defaultName) => [
    { name: "one", isDefault: defaultName === "one" },
    { name: "two", isDefault: defaultName === "two" },
  ];
  const area = (kinds, extra = {}) => ({
    themes: [],
    themeSummaries: [],
    storyDesigns: summaries("one"),
    documentDesigns: summaries("one"),
    packages: [],
    changes: { themes: false, stories: false, documents: false, ...kinds },
    createStoryDesign: () => log.push("story"),
    createDocumentDesign: () => log.push("document"),
    createDraft: (section) => log.push(`draft:${section}`),
    setDefault: async (section, name) => {
      log.push(`default:${section}:${name}`);
    },
    ...extra,
  });
  const designs = [
    { name: "one", label: "One" },
    { name: "two", label: "Two" },
  ];
  const actions = systemPage.designPageActions;
  const wide = { canEdit: true, phone: false, state: "filled" };
  const ids = (list) => list.map((action) => action.id);

  // An administrator who may change stories: New story design, New draft, Set Two as default.
  const admin = actions(
    area({ stories: true }, { administrator: true }),
    "package",
    wide,
    "stories",
    designs,
  );
  assert.deepEqual(ids(admin), ["new-design", "new-draft", "default-two"]);
  assert.equal(admin[0].label, "New story design");
  assert.deepEqual(admin[0].mark, { "data-create-story-design": "" });
  assert.deepEqual(admin[1].mark, { "data-create-draft": "stories" });
  assert.deepEqual(admin[2].mark, { "data-set-default": "stories-two" });
  assert.equal(admin[2].label, "Set Two as default");
  admin[0].run();
  admin[1].run();
  assert.deepEqual(log, ["story", "draft:stories"]);

  // Documents: its own labels and marks.
  const docs = actions(
    area({ documents: true }, { administrator: true }),
    "package",
    wide,
    "documents",
    designs,
  );
  assert.deepEqual(ids(docs), ["new-design", "new-draft", "default-two"]);
  assert.equal(docs[0].label, "New document design");
  assert.deepEqual(docs[0].mark, { "data-create-document-design": "" });
  assert.deepEqual(docs[2].mark, { "data-set-default": "documents-two" });

  // An editor who is no administrator: create actions, never Set as default.
  assert.deepEqual(
    ids(actions(area({ stories: true }), "package", wide, "stories", designs)),
    ["new-design", "new-draft"],
  );
  // The other kind's owner has none of this kind's create actions.
  assert.deepEqual(
    ids(
      actions(area({ documents: true }), "package", wide, "stories", designs),
    ),
    [],
  );
  // An administrator who only reads still sets a default; a reader has nothing.
  assert.deepEqual(
    ids(
      actions(
        area({}, { administrator: true }),
        "package",
        wide,
        "stories",
        designs,
      ),
    ),
    ["default-two"],
  );
  assert.deepEqual(
    ids(
      actions(
        area({}),
        "package",
        { ...wide, canEdit: false },
        "stories",
        designs,
      ),
    ),
    [],
    "a reader",
  );
  // Restricted and read-only states drop the create actions, never the administrator's default.
  for (const state of ["restricted", "readonly"]) {
    assert.deepEqual(
      ids(
        actions(
          area({ stories: true }, { administrator: true }),
          "package",
          { ...wide, state },
          "stories",
          designs,
        ),
      ),
      ["default-two"],
      state,
    );
  }
  // A phone: nothing at all.
  assert.deepEqual(
    ids(
      actions(
        area({ stories: true }, { administrator: true }),
        "package",
        { ...wide, phone: true },
        "stories",
        designs,
      ),
    ),
    [],
    "never on a phone",
  );
  // Built-in base and unfiled designs: nothing, even for an administrator.
  for (const system of ["base", "unfiled"]) {
    assert.deepEqual(
      ids(
        actions(
          area({ stories: true }, { administrator: true }),
          system,
          wide,
          "stories",
          designs,
        ),
      ),
      [],
      system,
    );
  }
  // A draft only where one can start; New design only with its handler.
  assert.deepEqual(
    ids(
      actions(
        area(
          { stories: true },
          { draftable: () => false, createStoryDesign: undefined },
        ),
        "package",
        wide,
        "stories",
        designs,
      ),
    ),
    [],
  );
  // The default design is not offered again.
  const noneLeft = actions(
    area({}, { administrator: true, storyDesigns: summaries("two") }),
    "package",
    wide,
    "stories",
    designs,
  );
  assert.deepEqual(ids(noneLeft), ["default-one"]);
  // Running Set as default calls the area's setDefault.
  log.length = 0;
  admin[2].run();
  assert.deepEqual(log, ["default:stories:two"]);
});

test("DG-606: the More menu's Set as default is disabled while its request is in flight and sends once", async () => {
  const sent = [];
  let answer;
  const data = {
    themes: [],
    themeSummaries: [],
    storyDesigns: [
      { name: "one", isDefault: true },
      { name: "two", isDefault: false },
    ],
    documentDesigns: [],
    packages: [],
    changes: { themes: false, stories: false, documents: false },
    administrator: true,
    setDefault: (section, name) => {
      sent.push(`${section}:${name}`);
      return new Promise((resolve) => {
        answer = resolve;
      });
    },
  };
  const designs = [
    { name: "one", label: "One" },
    { name: "two", label: "Two" },
  ];
  const wide = { canEdit: true, phone: false, state: "filled" };
  // The page's state for the request in flight, as its `useState` keeps it.
  let inFlight = null;
  const states = [];
  const pending = () => ({
    name: inFlight,
    set: (next) => {
      inFlight = next;
      states.push(next);
    },
  });
  const menu = () =>
    systemPage.designPageActions(
      data,
      "package",
      wide,
      "stories",
      designs,
      pending(),
    );
  const [idle] = menu();
  assert.equal(idle.id, "default-two");
  assert.equal(idle.disabled, false);
  const request = idle.run();
  assert.deepEqual(sent, ["stories:two"]);
  // Drawn again while the server has not answered: the item is disabled and sends nothing.
  const [busy] = menu();
  assert.equal(busy.disabled, true);
  busy.run();
  assert.deepEqual(sent, ["stories:two"], "a second select sends nothing");
  answer();
  await request;
  assert.deepEqual(states, ["two", null]);
  assert.equal(menu()[0].disabled, false);
});

test("DG-606: the Documents page reads Edit for the More menu's document people, else Open", () => {
  const area = (documents) => ({
    themes: [],
    themeSummaries: [],
    storyDesigns: [],
    documentDesigns: [],
    packages: [],
    changes: { themes: true, stories: true, documents },
  });
  const editable = systemPage.documentsEditable;
  const wide = { canEdit: true, phone: false, state: "filled" };
  assert.equal(editable(area(true), "package", wide), true);
  // The view's own edit right is not enough: the documents right decides.
  assert.equal(editable(area(false), "package", wide), false, "no right");
  for (const state of ["restricted", "readonly"])
    assert.equal(editable(area(true), "package", { ...wide, state }), false);
  assert.equal(
    editable(area(true), "package", { ...wide, phone: true }),
    false,
  );
  assert.equal(editable(area(true), "base", wide), false, "base");
  assert.equal(editable(area(true), "unfiled", wide), false, "unfiled");
  // Exactly the people the More menu offers a document action.
  const menu = (data, view) =>
    systemPage.designPageActions(data, "package", view, "documents", []);
  for (const view of [wide, { ...wide, state: "readonly" }])
    for (const documents of [true, false]) {
      const data = { ...area(documents), createDraft: () => {} };
      assert.equal(
        editable(data, "package", view),
        menu(data, view).length > 0,
        `${view.state} ${documents}`,
      );
    }
});

test("DG-606: a layout's View shows only where the bar has no Edit, so one action has one entry", () => {
  const routes = [];
  const navigate = (route) => routes.push(route);
  assert.equal(
    systemPage.slidesLayoutView("corporate", navigate),
    undefined,
    "an editor opens the story design through the bar's Edit only",
  );
  const view = systemPage.slidesLayoutView(null, navigate);
  assert.equal(typeof view, "function", "a reader keeps the layout's View");
  view("corporate");
  assert.deepEqual(routes, [{ surface: "story", name: "corporate" }]);
});

test("DG-606: the Slides page's Edit opens the design it shows, for those who may change stories", () => {
  const area = (stories) => ({
    themes: [],
    themeSummaries: [],
    storyDesigns: [],
    documentDesigns: [],
    packages: [],
    changes: { themes: false, stories, documents: false },
  });
  const edit = systemPage.slidesEditDesign;
  const wide = { canEdit: true, phone: false, state: "filled" };
  assert.equal(edit(area(true), "package", wide, "corporate"), "corporate");
  assert.equal(edit(area(false), "package", wide, "corporate"), null, "reader");
  assert.equal(edit(area(true), "package", wide, undefined), null, "no design");
  assert.equal(edit(area(true), "base", wide, "corporate"), null, "base");
  assert.equal(edit(area(true), "unfiled", wide, "corporate"), null, "unfiled");
  assert.equal(
    edit(area(true), "package", { ...wide, phone: true }, "corporate"),
    null,
    "phone",
  );
  for (const state of ["restricted", "readonly"])
    assert.equal(
      edit(area(true), "package", { ...wide, state }, "corporate"),
      null,
      state,
    );
  // Without a changes map, the viewer's own edit right decides.
  const { changes: _changes, ...plain } = area(true);
  assert.equal(edit(plain, "package", wide, "corporate"), "corporate");
  assert.equal(
    edit(plain, "package", { ...wide, canEdit: false }, "corporate"),
    null,
  );
});
