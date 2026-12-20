// DG-606 (phase A): the Slides page and the overview Slides block, rendered on the server.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { CORPORATE_1_1_2 } from "../../tests/fixtures/presentation-contract/corporate-sample-1.1.2.mjs";
import { designOf } from "../../server/managed/design-system-slides.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/design/${path}`);
const data = await load("design-data.tsx");
const shared = await load("design-shared.tsx");
const source = await load("design-source.ts");
const page = await load("system-slides-page.tsx");
const block = await load("system-overview-slides.tsx");
const model = await load("system-slides-model.ts");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);

const manifest = parse(CORPORATE_1_1_2);
const member = {
  documentId: "d-1",
  name: "corporate",
  label: "Corporate",
  version: "1.1.2",
};
const design = designOf(member, manifest, { cover: 7 });
const slides = { layoutCount: design.layoutCount, designs: [design] };
const hosted = {
  ...data.FIXTURE_DESIGN_DATA,
  storyDesigns: [
    {
      name: "corporate",
      label: "Corporate",
      version: "1.1.2",
      theme: "corporate",
      isDefault: true,
      versions: [],
      model: source.storyModelOf(manifest),
    },
  ],
};

function render(element, view = {}) {
  return renderToStaticMarkup(
    createElement(
      data.DesignDataProvider,
      { value: hosted },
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

test("the page shows the layout count tab, the selected layout and a gallery", () => {
  const markup = render(createElement(page.SystemSlidesPage, { slides }));
  assert.match(markup, new RegExp(`Layouts ${design.layoutCount}`));
  assert.match(markup, /data-selected-layout="cover"/);
  for (const layout of design.layouts)
    assert.match(markup, new RegExp(`data-layout="${layout.id}"`));
  assert.match(markup, /Master/);
  assert.match(markup, /Presenting/);
});

test("the selected layout names its slots, type and usage", () => {
  const markup = render(createElement(page.SystemSlidesPage, { slides }));
  assert.match(markup, /data-slot-id="title"/);
  assert.match(markup, /data-slot-id="customer-logo"/);
  assert.match(markup, /7 slides/);
  assert.match(markup, /title \d+\/\d+/);
});

test("an unknown usage reads Not counted, never 0 slides", () => {
  const unknown = designOf(member, manifest);
  const markup = render(
    createElement(page.SystemSlidesPage, {
      slides: { layoutCount: unknown.layoutCount, designs: [unknown] },
    }),
  );
  assert.match(markup, /Not counted/);
  assert.doesNotMatch(markup, /\b0 slides/);
});

// DG-623: the counted uses of a layout, the List uses control and the version caption.
const storyId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const usedStories = Array.from({ length: 12 }, (_, i) => ({
  id: storyId(i + 1),
  title: `Story ${i + 1}`,
  slides: i + 1,
}));
const counted = designOf(member, manifest, {
  cover: { slides: 214, stories: usedStories },
});
const countedSlides = { layoutCount: counted.layoutCount, designs: [counted] };

test("a counted layout reads its slides in stories and offers List uses", () => {
  const markup = render(
    createElement(page.SystemSlidesPage, { slides: countedSlides }),
  );
  assert.match(markup, /214 slides in 12 stories/);
  assert.match(markup, /data-uses-list="cover"/);
  assert.match(markup, /aria-label="List uses"/);
});

test("List uses is hidden when the layout is not used or not counted", () => {
  const none = designOf(member, manifest, {});
  const unused = render(
    createElement(page.SystemSlidesPage, {
      slides: { layoutCount: none.layoutCount, designs: [none] },
    }),
  );
  assert.match(unused, /data-selected-layout="cover"/);
  assert.match(unused, /Not used yet/);
  assert.doesNotMatch(unused, /data-uses-list=/);
  const unknown = designOf(member, manifest);
  const notCounted = render(
    createElement(page.SystemSlidesPage, {
      slides: { layoutCount: unknown.layoutCount, designs: [unknown] },
    }),
  );
  assert.match(notCounted, /Not counted/);
  assert.doesNotMatch(notCounted, /data-uses-list=/);
});

test("the tabs row carries the design's version and theme as a caption", () => {
  const markup = render(createElement(page.SystemSlidesPage, { slides }));
  assert.match(
    markup,
    /data-slides-version="corporate"[^>]*>Version 1\.1\.2 · Corporate theme</,
  );
  const themeless = designOf(member, { ...manifest, theme: undefined });
  const bare = render(
    createElement(page.SystemSlidesPage, {
      slides: { layoutCount: themeless.layoutCount, designs: [themeless] },
    }),
  );
  assert.match(bare, />Version 1\.1\.2</);
  assert.doesNotMatch(bare, / theme</);
});

test("the uses helpers are pure", () => {
  const cover = counted.layouts.find((l) => l.id === "cover");
  assert.equal(model.listsUses(cover), true);
  assert.equal(cover.stories.assets.length, 5);
  assert.equal(cover.stories.assets[0].title, "Story 12");
  assert.equal(model.moreLine(12, 5), "and 7 more");
  assert.equal(model.moreLine(5, 5), null);
  assert.equal(model.storySlidesLine({ slides: 1 }), "1 slide");
  assert.equal(
    model.usageLine({ usage: 3, stories: { count: 1, assets: [] } }),
    "3 slides in 1 story",
  );
  assert.equal(model.usageLine({ usage: 0, stories: null }), "Not used yet");
  assert.equal(model.usageHref(storyId(1)), `#m/doc/${storyId(1)}`);
  assert.equal(
    model.versionLine({ version: "2.1.0" }, "Corporate"),
    "Version 2.1.0 · Corporate theme",
  );
  assert.equal(model.versionLine({ version: "" }, null), "");
});

test("the view control exists only with its handler; usage carries no text link", () => {
  const bare = render(createElement(page.SystemSlidesPage, { slides }));
  assert.doesNotMatch(bare, />list</);
  assert.doesNotMatch(bare, /story design"/);
  // A caller that still hands a usage handler gets no link: the page takes none.
  const wired = render(
    createElement(page.SystemSlidesPage, {
      slides,
      onEdit: () => {},
      onShowUsage: () => {},
    }),
    { canEdit: true },
  );
  // No underlined text link (ui-controls): a layout's uses are listed by the bare List uses
  // icon (DG-623), never by a link in the facts.
  assert.doesNotMatch(wired, />list</);
  // The class "underline" itself: the tabs' own "tabs-underline:" variants are not a link.
  assert.doesNotMatch(wired, /class="(?:[^"]*\s)?underline[\s"]/);
  // Editing is the bar's Edit accent; the card only views, so one action has one entry.
  assert.match(wired, /aria-label="View in story design"/);
  assert.doesNotMatch(wired, /aria-label="Edit in story design"/);
  const reader = render(
    createElement(page.SystemSlidesPage, { slides, onEdit: () => {} }),
  );
  assert.match(reader, /aria-label="View in story design"/);
});

test("every tab is offered, the Waiting screen one included", () => {
  const markup = render(createElement(page.SystemSlidesPage, { slides }));
  for (const tab of ["layouts", "master", "presenting", "waiting"])
    assert.match(markup, new RegExp(`data-slides-tab="${tab}"`));
});

test("the Master tab draws the design's fixed zones from the read part", () => {
  const markup = render(
    createElement(page.SystemSlidesPage, { slides, initialTab: "master" }),
  );
  assert.ok(design.master.length > 0, "the sample design has fixed zones");
  assert.match(markup, /data-slides-master=""/);
  for (const zone of design.master)
    assert.match(markup, new RegExp(`data-master-zone="${zone.id}"`));
});

test("the Presenting tab reads the background and transitions from the read part", () => {
  const presenting = {
    background: { kind: "gradient", from: "accent", to: "ink", angle: 135 },
    transition: "fade",
    transitions: ["fade", "zoom"],
    meaning: { zoom: "Look closer" },
  };
  const markup = render(
    createElement(page.SystemSlidesPage, {
      slides: { ...slides, designs: [{ ...design, presenting }] },
      initialTab: "presenting",
    }),
  );
  assert.match(markup, /data-presenting-background="gradient"/);
  assert.match(markup, /Gradient: accent to ink, 135°/);
  assert.match(markup, /data-presenting-transition="fade"/);
  assert.match(markup, /zoom · Look closer/);
});

test("the Waiting tab is keyed on waitingScreen.present, not on the stored text", () => {
  const waiting = (present) =>
    render(
      createElement(page.SystemSlidesPage, {
        slides: {
          ...slides,
          designs: [{ ...design, waitingScreen: { present } }],
        },
        initialTab: "waiting",
      }),
    );
  const own = waiting(true);
  assert.match(own, /data-slides-waiting="own"/);
  assert.match(own, /carries its own waiting screen/);
  const builtIn = waiting(false);
  assert.match(builtIn, /data-slides-waiting="built-in"/);
  assert.match(builtIn, /built-in waiting screen/);
});

test("a design that is not loaded is sketched from the read part", () => {
  const unloaded = { ...design, name: "not-loaded" };
  const markup = render(
    createElement(page.SystemSlidesPage, {
      slides: { layoutCount: unloaded.layoutCount, designs: [unloaded] },
    }),
  );
  assert.match(markup, /data-selected-layout="cover"/);
  assert.equal(
    (markup.match(/data-layout-sketch=/g) ?? []).length,
    design.layouts.length + 1,
    "every gallery card and the selected layout",
  );
});

test("the design switcher appears only when the system holds several story designs", () => {
  const one = render(
    createElement(page.SystemSlidesPage, { slides, onPickDesign: () => {} }),
  );
  assert.doesNotMatch(one, /data-slides-design-switch/);
  const second = {
    ...design,
    documentId: "d-2",
    name: "second",
    label: "Second",
  };
  const two = render(
    createElement(page.SystemSlidesPage, {
      slides: { layoutCount: 0, designs: [design, second] },
      designName: "second",
      onPickDesign: () => {},
    }),
  );
  assert.match(two, /data-slides-design-switch/);
  assert.match(two, /data-slides-design="second"/);
});

test("a system with no story design shows an empty state", () => {
  const markup = render(
    createElement(page.SystemSlidesPage, {
      slides: { layoutCount: 0, designs: [] },
    }),
  );
  assert.match(markup, /No slide layouts yet/);
});

test("the overview block counts layouts, draws min(4, layouts), and links to the page", () => {
  const markup = render(
    createElement(block.SystemOverviewSlides, {
      slides,
      href: "#m/design/corporate/slides",
    }),
  );
  assert.match(markup, /data-block="Slides"/);
  assert.match(
    markup,
    new RegExp(
      `<a href="#m/design/corporate/slides"[^>]*>${design.layoutCount} layouts</a>`,
    ),
  );
  assert.equal(
    (markup.match(/data-overview-layout=/g) ?? []).length,
    Math.min(block.OVERVIEW_THUMBNAILS, design.layouts.length),
  );
  // Fewer layouts than four: every one is drawn.
  const few = {
    ...design,
    layoutCount: 2,
    layouts: design.layouts.slice(0, 2),
  };
  const small = render(
    createElement(block.SystemOverviewSlides, {
      slides: { layoutCount: 2, designs: [few] },
      href: "#m/design/corporate/slides",
    }),
  );
  assert.equal((small.match(/data-overview-layout=/g) ?? []).length, 2);
  // No story design: no link and an honest line.
  const none = render(
    createElement(block.SystemOverviewSlides, {
      slides: { layoutCount: 0, designs: [] },
      href: "#m/design/corporate/slides",
    }),
  );
  assert.doesNotMatch(none, /<a /);
  assert.match(none, /No story design in this system/);
});

test("filters and lines are pure", () => {
  const dark = model.filterLayouts(design.layouts, "dark");
  assert.ok(dark.length > 0 && dark.every((l) => l.surface === "dark"));
  assert.equal(
    model.selectedLayout(design.layouts, "light", "cover").surface,
    "light",
  );
  assert.equal(model.usageLine({ usage: 1 }), "1 slide");
  assert.deepEqual(model.overlayStyle({ x: 960, y: 540, w: 960, h: 540 }), {
    left: "50%",
    top: "50%",
    width: "50%",
    height: "50%",
  });
});
