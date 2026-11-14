import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { JSDOM } from "jsdom";
const root = fileURLToPath(new URL("../../", import.meta.url));
const { choosePointerColour, compositePointerBackground, pointerColourAt } = (
  await runnerImport(`${root}src/story-player/present/pointer-colour.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const green = "#009845";
// The fallback for an unreadable accent: the active pack's corporate slide accent, as sRGB hex.
const { CORPORATE_THEME } =
  await import("../../src/themes/corporate/corporate-theme.mjs");
const { parseColour } = await import("../../src/spec/colour-contrast.mjs");
const corporateAccent = (() => {
  const accent = CORPORATE_THEME.slide.accent;
  const colour = parseColour(
    typeof accent === "string" ? accent : accent.light,
  );
  return `#${[colour.r, colour.g, colour.b]
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
})();
const palette = {
  accent: green,
  alternates: ["#ffffff", "#19416c", "#93579c", "#10cfc9"],
};

test("the content accent remains green on white and navy in either shell scheme", () => {
  for (const background of ["#ffffff", "#19416c", "#0f2d4f", "#000000"])
    assert.equal(choosePointerColour({ ...palette, background }), green);
});

test("green paint switches to contrasting theme ink, including lighter and darker green surfaces", () => {
  for (const background of [green, "#007a38", "#2bb463"])
    assert.notEqual(choosePointerColour({ ...palette, background }), green);
  assert.equal(
    choosePointerColour({ ...palette, background: green }),
    "#ffffff",
  );
});

test("custom light/dark content accents are preferred and their own theme alternate wins over neutral fallback", () => {
  assert.equal(
    choosePointerColour({ accent: "#a93dcd", background: "#ffffff" }),
    "#a93dcd",
  );
  assert.equal(
    choosePointerColour({
      accent: "rgb(169,61,205)",
      alternates: ["#ffffff"],
      background: "#b044d4",
    }),
    "#ffffff",
  );
  assert.equal(
    choosePointerColour({
      accent: "#f2bd31",
      alternates: ["#112244"],
      background: "#f2bd31",
    }),
    "#112244",
  );
  assert.match(
    choosePointerColour({
      accent: "oklch(0.736 0.158 151)",
      background: "#19416c",
    }),
    /^#[0-9a-f]{6}$/,
  );
});

test("invalid/translucent tokens and unknown backgrounds produce safe canonical colours", () => {
  for (const accent of [
    "url(https://invalid)",
    "var(--missing)",
    "transparent",
    "rgba(1,2,3,0.2)",
    "#nothex",
  ])
    assert.equal(
      choosePointerColour({ accent, background: "transparent" }),
      corporateAccent,
    );
  assert.equal(
    compositePointerBackground(
      [{ colour: "invalid" }, { colour: "transparent" }],
      "transparent",
    ),
    null,
  );
});

test("effective paint composites translucent children and ancestor group opacity", () => {
  assert.equal(
    compositePointerBackground(
      [{ colour: "rgba(255,255,255,0.5)" }, { colour: "#000000" }],
      "#ffffff",
    ),
    "#808080",
  );
  assert.equal(
    compositePointerBackground(
      [
        { colour: "#ffffff", opacity: 0.5 },
        { colour: "#000000", opacity: 0.5 },
      ],
      "#ffffff",
    ),
    "#bfbfbf",
  );
  assert.equal(
    compositePointerBackground(
      [{ colour: "transparent" }, { colour: green }],
      "#ffffff",
    ),
    green,
  );
});

test("pointer colour samples actual shadow slide paint and its content theme, excluding shell and marker", () => {
  for (const [background, expected] of [
    ["#a93dcd", "#ffffff"],
    ["#19416c", "#a93dcd"],
    ["transparent", "#a93dcd"],
  ]) {
    // Fresh shadow tree: jsdom does not invalidate computed styles after shadow inline edits.
    const dom = new JSDOM(
      "<body style='background:#009845'><div id='slide'></div></body>",
    );
    const previous = globalThis.ShadowRoot;
    globalThis.ShadowRoot = dom.window.ShadowRoot;
    try {
      const slide = dom.window.document.querySelector("#slide");
      const shadow = slide.attachShadow({ mode: "open" });
      shadow.innerHTML = `<div class="sv-stage" data-atlas-theme="custom"><div class="pr-slide" style="--atlas-brand-slide-accent:#a93dcd;--pr-accent:#009845;--atlas-brand-slide-ink-inverse:#ffffff;--atlas-brand-slide-surface:#ffffff;background:#ffffff"><div id="paint" style="background:${background}"><span id="text" style="background:transparent">Text</span></div></div></div><span data-slot="story-pointer" style="background:red"></span>`;
      shadow.elementsFromPoint = () => [
        shadow.querySelector('[data-slot="story-pointer"]'),
        shadow.querySelector("#text"),
        shadow.querySelector("#paint"),
      ];
      assert.equal(
        pointerColourAt(slide, 30, 50),
        expected,
        `content theme over ${background}; never manifest accent or shell paint`,
      );
    } finally {
      globalThis.ShadowRoot = previous;
      dom.window.close();
    }
  }
});

test("a fading slide composites onto its actual design stage backdrop, not the slide surface fallback or app shell", () => {
  for (const [stageBackground, expected] of [
    ["#19416c", "#ffffff"],
    ["#ffffff", "#19416c"],
  ]) {
    const dom = new JSDOM(
      `<body style="background:#ff0000"><section data-story-stage><div data-slot="slide-scene-stage" style="background:${stageBackground}"><div id="slide" style="opacity:0.5"></div></div></section></body>`,
    );
    const previous = globalThis.ShadowRoot;
    globalThis.ShadowRoot = dom.window.ShadowRoot;
    try {
      const slide = dom.window.document.querySelector("#slide");
      const shadow = slide.attachShadow({ mode: "open" });
      shadow.innerHTML =
        '<div class="pr-slide" style="background:#009845;--atlas-brand-slide-accent:#009845;--atlas-brand-slide-surface:#ffffff;--atlas-brand-slide-ink-inverse:#ffffff;--atlas-brand-slide-ink-strong:#19416c"></div>';
      shadow.elementsFromPoint = () => [shadow.firstElementChild];
      assert.equal(
        pointerColourAt(slide, 30, 50),
        expected,
        `half-opacity green over ${stageBackground}`,
      );
    } finally {
      globalThis.ShadowRoot = previous;
      dom.window.close();
    }
  }
});
