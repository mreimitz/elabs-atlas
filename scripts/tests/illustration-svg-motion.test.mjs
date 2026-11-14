/**
 * DG-183: a free-drawn SVG inside an illustration file (a "figure") on the client. Covers the
 * sanitiser's figure mode (SMIL animation and the restricted stylesheet kept, refused texts drawn
 * as nothing, the ordinary mode unchanged), id scoping of the stylesheet and of SMIL timing
 * references, the motion runtime (draw-on, flow and pulse state; reduced motion and print stop
 * everything and take the SMIL elements out; dispose restores), the inline drawing's motion and
 * print paths, and a part's card (title and Markdown documentation) on hover and keyboard.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const SVG_NS = "http://www.w3.org/2000/svg";

let win;
let React;
let client;
let M;

/** The reduced-motion and print media queries, switchable by the test. */
const media = {
  reduce: false,
  print: false,
  listeners: new Set(),
  set(name, value) {
    this[name] = value;
    for (const fn of this.listeners) fn();
  },
};

before(async () => {
  win = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  win.matchMedia = (query) => {
    const name = query.includes("reduce") ? "reduce" : "print";
    return {
      get matches() {
        return media[name];
      },
      media: query,
      addEventListener: (_type, fn) => media.listeners.add(fn),
      removeEventListener: (_type, fn) => media.listeners.delete(fn),
    };
  };
  globalThis.matchMedia = win.matchMedia;
  // Radix measures its content; jsdom has no layout.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= class {
    constructor(x = 0, y = 0, width = 0, height = 0) {
      Object.assign(this, { x, y, width, height, top: y, left: x });
      this.right = x + width;
      this.bottom = y + height;
    }
  };
  React = await import("react");
  client = await import("react-dom/client");
  M = (
    await runnerImport("virtual:illustration-svg-motion-test", {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "entry",
          resolveId: (id) =>
            id === "virtual:illustration-svg-motion-test"
              ? "\0illustration-svg-motion-test"
              : null,
          load: (id) =>
            id === "\0illustration-svg-motion-test"
              ? `export * from "${root}src/illustration/inline/sanitise.ts";\n` +
                `export { buildChildren, rootAttributes } from "${root}src/illustration/inline/build-dom.ts";\n` +
                `export { InlineIllustration } from "${root}src/illustration/inline/inline-illustration.tsx";\n` +
                `export { attachIllustrationMotion, stillIllustrations } from "${root}src/illustration/runtime/motion.ts";\n` +
                `export { serializeFigureStyle } from "${root}server/managed/svg-contract.mjs";`
              : null,
        },
      ],
    })
  ).module;
});
after(() => win.close());

const FIGURE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60">
  <style>#blade:hover { opacity: 0.5; } @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } } g#hub { animation: spin 4s linear infinite; }</style>
  <path id="track" d="M10 50 L90 50" stroke="#333" data-motion="draw"/>
  <path id="pipe" d="M10 30 L90 30" stroke="#333" data-motion="flow"/>
  <circle id="lamp" cx="50" cy="10" r="4" fill="#0a0" data-motion="pulse"><animate attributeName="opacity" values="1;0.2;1" dur="2s" repeatCount="indefinite" begin="blade.click;turn.end+1s;2s"/></circle>
  <g id="hub"><rect id="blade" x="40" y="20" width="20" height="4" fill="#555"><animateTransform id="turn" attributeName="transform" type="rotate" from="0 50 22" to="360 50 22" dur="3s" repeatCount="indefinite"/></rect></g>
  <circle r="2" fill="#000"><animateMotion dur="4s" repeatCount="indefinite"><mpath href="#track"/></animateMotion></circle>
</svg>`;
/** The same drawing as an ordinary contract asset (it names a part, so it is one). */
const CONTRACT = FIGURE.replace('<g id="hub">', '<g id="hub" data-part="hub">');

const tags = (tree) => {
  const out = [];
  const walk = (n) => {
    if (typeof n === "string") return;
    out.push(n.tag);
    n.children.forEach(walk);
  };
  walk(tree);
  return out;
};
const find = (tree, test) => {
  if (typeof tree === "string") return null;
  if (test(tree)) return tree;
  for (const child of tree.children) {
    const hit = find(child, test);
    if (hit) return hit;
  }
  return null;
};

/** The figure built into a live `<svg>` in the jsdom document, as InlineIllustration builds it. */
function buildLive(text = FIGURE, prefix = "illt-") {
  const tree = M.scopeIds(
    M.sanitiseIllustration(text, { figure: true }),
    prefix,
  );
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("data-atlas-illustration", "");
  for (const [name, value] of Object.entries(M.rootAttributes(tree)))
    svg.setAttribute(name, value);
  svg.replaceChildren(...M.buildChildren(document, tree));
  document.body.append(svg);
  return svg;
}
const smilCount = (svg) =>
  ["animate", "animateTransform", "animateMotion"].reduce(
    (n, tag) => n + svg.getElementsByTagNameNS(SVG_NS, tag).length,
    0,
  );

// ------------------------------------------------------------------ sanitiser

test("figure mode keeps SMIL animation, mpath and the stylesheet; ordinary mode drops them", () => {
  const figure = M.sanitiseIllustration(FIGURE, { figure: true });
  assert.ok(figure, "a free drawing needs neither a part nor a token");
  const kept = tags(figure);
  for (const tag of [
    "animate",
    "animateTransform",
    "animateMotion",
    "mpath",
    "style",
  ])
    assert.ok(kept.includes(tag), tag);
  const animate = find(figure, (n) => n.tag === "animate");
  assert.equal(animate.attrs.attributeName, "opacity");
  assert.equal(animate.attrs.repeatCount, "indefinite");
  const style = find(figure, (n) => n.tag === "style");
  assert.deepEqual(style.attrs, {});
  assert.deepEqual(style.children, [], "the raw stylesheet text is never kept");
  assert.deepEqual(
    style.sheet.keyframes.map((k) => k.name),
    ["spin"],
  );
  assert.equal(find(figure, (n) => n.tag === "mpath").attrs.href, "#track");

  const ordinary = M.sanitiseIllustration(CONTRACT);
  assert.ok(ordinary);
  const plain = tags(ordinary);
  for (const tag of [
    "animate",
    "animateTransform",
    "animateMotion",
    "mpath",
    "style",
  ])
    assert.equal(plain.includes(tag), false, tag);
  // Without a marker, the ordinary mode still keeps the picture path.
  assert.equal(M.sanitiseIllustration(FIGURE), null);
});

test("a figure the shared contract refuses draws nothing", () => {
  for (const [label, text] of [
    ["set", FIGURE.replace("<animate ", "<set ")],
    ["@import", FIGURE.replace("<style>", "<style>@import url(x); ")],
    [
      "attributeName href",
      FIGURE.replace('attributeName="opacity"', 'attributeName="href"'),
    ],
    ["onbegin", FIGURE.replace("<animate ", '<animate onbegin="alert(1)" ')],
    ["script", FIGURE.replace("</svg>", "<script>alert(1)</script></svg>")],
    [
      "external mpath",
      FIGURE.replace('href="#track"', 'href="https://x.example/a.svg#t"'),
    ],
  ])
    assert.equal(M.sanitiseIllustration(text, { figure: true }), null, label);
});

test("scoping prefixes the stylesheet's ids, keyframes and SMIL timing references", () => {
  const tree = M.scopeIds(
    M.sanitiseIllustration(FIGURE, { figure: true }),
    "illr0-",
  );
  assert.equal(tree.attrs["data-atlas-scope"], "illr0-");
  assert.equal(M.rootAttributes(tree)["data-atlas-scope"], "illr0-");
  const animate = find(tree, (n) => n.tag === "animate");
  assert.equal(animate.attrs.begin, "illr0-blade.click;illr0-turn.end+1s;2s");
  assert.equal(find(tree, (n) => n.tag === "mpath").attrs.href, "#illr0-track");
  const style = find(tree, (n) => n.tag === "style");
  assert.equal(style.sheet, undefined, "no parsed sheet is left");
  assert.equal(style.children.length, 1);
  const css = style.children[0];
  assert.match(
    css,
    /^@media screen and \(prefers-reduced-motion: no-preference\)/,
  );
  assert.ok(
    css.includes(
      'svg[data-atlas-scope="illr0-"]:not([data-motion-off]) #illr0-blade:hover',
    ),
    css,
  );
  assert.ok(css.includes("@keyframes illr0-spin"), css);
  assert.ok(css.includes("animation: illr0-spin 4s linear infinite"), css);
  // The built drawing holds the scoped text in a real style element.
  const nodes = M.buildChildren(document, tree);
  const built = nodes.find((n) => n.localName === "style");
  assert.equal(built.namespaceURI, SVG_NS);
  assert.equal(built.textContent, css);
});

test("the prefix InlineIllustration derives from useId is a valid stylesheet scope", () => {
  const { sheet } = find(
    M.sanitiseIllustration(FIGURE, { figure: true }),
    (n) => n.tag === "style",
  );
  // React 18, React 19.0 and React 19.1+ id shapes.
  for (const id of [":r0:", "«r1»", "_r_2_", ":R1b3:"]) {
    const prefix = `ill${id.replace(/[^A-Za-z0-9_-]/g, "")}-`;
    assert.doesNotThrow(() => M.serializeFigureStyle(sheet, prefix), prefix);
  }
});

// ------------------------------------------------------------------ motion runtime

test("draw, flow and pulse are marked for the stylesheet; draw sets pathLength and staggers", () => {
  media.reduce = false;
  media.print = false;
  const svg = buildLive(
    FIGURE.replace(
      '<path id="pipe"',
      '<path id="second" d="M0 0 L5 5" stroke="#000" data-motion="draw"/><path id="pipe"',
    ),
  );
  const handle = M.attachIllustrationMotion(svg);
  try {
    assert.ok(svg.hasAttribute("data-motion-ready"));
    assert.equal(svg.hasAttribute("data-motion-off"), false);
    const track = svg.querySelector("#illt-track");
    const second = svg.querySelector("#illt-second");
    assert.equal(track.getAttribute("pathLength"), "1");
    assert.equal(track.getAttribute("data-motion-play"), "draw");
    assert.equal(track.style.getPropertyValue("--atlas-motion-length"), "1");
    assert.equal(track.style.getPropertyValue("--atlas-motion-delay"), "0ms");
    assert.equal(
      second.style.getPropertyValue("--atlas-motion-delay"),
      "150ms",
    );
    const pipe = svg.querySelector("#illt-pipe");
    assert.equal(pipe.getAttribute("data-motion-play"), "flow");
    assert.equal(pipe.hasAttribute("pathLength"), false);
    assert.equal(pipe.style.getPropertyValue("--atlas-flow-dash"), "6 4");
    assert.equal(pipe.style.getPropertyValue("--atlas-flow-period"), "10");
    assert.equal(
      svg.querySelector("#illt-lamp").getAttribute("data-motion-play"),
      "pulse",
    );
  } finally {
    handle.dispose();
  }
  // Dispose restores the drawing as authored.
  const track = svg.querySelector("#illt-track");
  assert.equal(track.hasAttribute("pathLength"), false);
  assert.equal(track.hasAttribute("data-motion-play"), false);
  assert.equal(track.style.getPropertyValue("--atlas-motion-length"), "");
  assert.equal(svg.hasAttribute("data-motion-ready"), false);
  svg.remove();
});

test("an authored pathLength is kept and drawn in its own units", () => {
  const svg = buildLive(
    FIGURE.replace('<path id="track"', '<path id="track" pathLength="100"'),
  );
  const handle = M.attachIllustrationMotion(svg);
  const track = svg.querySelector("#illt-track");
  assert.equal(track.getAttribute("pathLength"), "100");
  assert.equal(track.style.getPropertyValue("--atlas-motion-length"), "100");
  handle.dispose();
  assert.equal(track.getAttribute("pathLength"), "100");
  svg.remove();
});

test("reduced motion turns every motion off and takes SMIL out; allowing it puts it back", () => {
  media.reduce = false;
  media.print = false;
  const svg = buildLive();
  const authored = svg.innerHTML;
  assert.equal(smilCount(svg), 3);
  const handle = M.attachIllustrationMotion(svg);
  assert.equal(smilCount(svg), 3, "on screen the SMIL animation stays");
  media.set("reduce", true);
  assert.ok(svg.hasAttribute("data-motion-off"));
  assert.equal(smilCount(svg), 0);
  assert.equal(svg.getElementsByTagNameNS(SVG_NS, "mpath").length, 0);
  media.set("reduce", false);
  assert.equal(svg.hasAttribute("data-motion-off"), false);
  assert.equal(smilCount(svg), 3);
  handle.dispose();
  assert.equal(svg.innerHTML, authored, "every element is back where it was");
  svg.remove();
});

test("printing turns motion off and takes SMIL out; afterprint and dispose restore", () => {
  media.reduce = false;
  media.print = false;
  const svg = buildLive();
  const authored = svg.innerHTML;
  const handle = M.attachIllustrationMotion(svg);
  win.dispatchEvent(new win.Event("beforeprint"));
  assert.ok(svg.hasAttribute("data-motion-off"));
  assert.equal(smilCount(svg), 0);
  win.dispatchEvent(new win.Event("afterprint"));
  assert.equal(svg.hasAttribute("data-motion-off"), false);
  assert.equal(smilCount(svg), 3);
  // The print media query alone does the same.
  media.set("print", true);
  assert.equal(smilCount(svg), 0);
  handle.dispose();
  media.set("print", false);
  assert.equal(svg.hasAttribute("data-motion-off"), false);
  assert.equal(svg.innerHTML, authored);
  svg.remove();
});

test("a picture's copy of the canvas shows every drawing at rest: motion off, no SMIL, no stylesheet", () => {
  media.reduce = false;
  media.print = false;
  const svg = buildLive();
  const handle = M.attachIllustrationMotion(svg);
  const copy = document.createElement("div");
  copy.append(svg.cloneNode(true));
  M.stillIllustrations(copy);
  const still = copy.querySelector("svg");
  assert.ok(still.hasAttribute("data-motion-off"));
  assert.equal(smilCount(still), 0);
  assert.equal(still.getElementsByTagNameNS(SVG_NS, "style").length, 0);
  // The live drawing keeps playing.
  assert.equal(svg.hasAttribute("data-motion-off"), false);
  assert.equal(smilCount(svg), 3);
  handle.dispose();
  svg.remove();
});

test("the reducedMotion option keeps motion off from the start", () => {
  media.reduce = false;
  media.print = false;
  const svg = buildLive();
  const handle = M.attachIllustrationMotion(svg, { reducedMotion: true });
  assert.ok(svg.hasAttribute("data-motion-off"));
  assert.equal(smilCount(svg), 0);
  media.set("reduce", false);
  assert.equal(smilCount(svg), 0, "the option wins over the media query");
  handle.dispose();
  assert.equal(smilCount(svg), 3);
  assert.equal(svg.hasAttribute("data-motion-off"), false);
  svg.remove();
});

test("the motion stylesheet is gated on screen, no reduced motion and the runtime's root state", async () => {
  const css = await readFile(
    `${root}src/illustration/runtime/illustration-motion.css`,
    "utf8",
  );
  const screen = css.indexOf(
    "@media screen and (prefers-reduced-motion: no-preference)",
  );
  assert.ok(screen > 0);
  const gated = css.slice(screen, css.indexOf("@media print"));
  const rules = gated.match(/^\s*\[data-atlas-illustration\][^{]*\{/gm) ?? [];
  assert.ok(rules.length >= 7, "every motion and combination has a rule");
  for (const rule of rules)
    assert.match(
      rule.replace(/\s+/g, " "),
      /\[data-atlas-illustration\]\[data-motion-ready\]:not\(\[data-motion-off\]\)/,
    );
  for (const play of [
    "draw",
    "flow",
    "pulse",
    "draw flow",
    "draw pulse",
    "flow pulse",
    "draw flow pulse",
  ])
    assert.ok(gated.includes(`[data-motion-play="${play}"]`), play);
  assert.match(
    css.slice(css.indexOf("@media print")),
    /animation: none !important/,
  );
});

// ------------------------------------------------------------------ inline drawing

async function render(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = client.createRoot(host);
  await React.act(async () => {
    reactRoot.render(React.createElement(M.InlineIllustration, props));
  });
  return {
    host,
    svg: host.querySelector("svg[data-atlas-illustration]"),
    unmount: async () => {
      await React.act(async () => reactRoot.unmount());
      host.remove();
    },
  };
}

test("InlineIllustration plays a figure's motion even without parts, and print draws it still", async () => {
  media.reduce = false;
  media.print = false;
  const screen = await render({ svg: FIGURE, figure: true });
  try {
    assert.ok(screen.svg, "a figure without parts or tokens is drawn");
    assert.ok(screen.svg.hasAttribute("data-motion-ready"));
    assert.match(
      screen.svg.getAttribute("data-atlas-scope"),
      /^ill[A-Za-z0-9_-]*-$/,
    );
    assert.equal(smilCount(screen.svg), 3);
    const style = screen.svg.querySelector("style");
    assert.ok(
      style.textContent.includes(
        `svg[data-atlas-scope="${screen.svg.getAttribute("data-atlas-scope")}"]`,
      ),
    );
  } finally {
    await screen.unmount();
  }
  const print = await render({ svg: FIGURE, figure: true, design: "plain" });
  try {
    assert.ok(print.svg);
    assert.equal(smilCount(print.svg), 0, "print draws no SMIL");
    assert.equal(print.svg.querySelector("style"), null, "nor the stylesheet");
    assert.equal(print.svg.hasAttribute("data-motion-ready"), false);
  } finally {
    await print.unmount();
  }
  // Without `figure`, the same text is not a contract drawing.
  const ordinary = await render({ svg: FIGURE });
  assert.equal(ordinary.svg, null);
  await ordinary.unmount();
});

const PARTED = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60">
  <g data-part="pump" data-hover="glow"><rect x="5" y="5" width="20" height="20" fill="#555"/></g>
  <g data-part="tank"><rect x="50" y="5" width="20" height="20" fill="#555"/></g>
</svg>`;
const PARTS = {
  pump: {
    title: "Feed pump",
    documentation: "Moves **raw water** into the tank.",
  },
};
const card = () =>
  document.querySelector('[data-slot="illustration-part-card"]');
const settle = () =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, 200)));

test("hovering or stepping to a documented part shows its card; its title is announced", async () => {
  const view = await render({ svg: PARTED, figure: true, parts: PARTS });
  try {
    const pump = view.svg.querySelector('[data-part="pump"]');
    await React.act(async () => {
      pump.dispatchEvent(new win.Event("pointerover", { bubbles: true }));
    });
    const shown = card();
    assert.ok(shown, "the card opens on hover");
    assert.match(shown.textContent, /Feed pump/);
    assert.equal(shown.querySelector("strong")?.textContent, "raw water");
    assert.equal(shown.querySelector("h2")?.textContent, "Feed pump");
    // An undocumented part shows no card.
    const tank = view.svg.querySelector('[data-part="tank"]');
    await React.act(async () => {
      tank.dispatchEvent(new win.Event("pointerover", { bubbles: true }));
    });
    await settle();
    assert.equal(card(), null);
    await React.act(async () => {
      view.svg.dispatchEvent(new win.Event("pointerleave"));
    });
    await settle();
    assert.equal(card(), null, "leaving the drawing closes the card");
    // The keyboard: the first stop is the pump; its title is spoken and its card shown.
    await React.act(async () => {
      view.svg.dispatchEvent(
        new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    assert.equal(
      view.host.querySelector("[aria-live]").textContent,
      "Feed pump",
    );
    assert.match(card()?.textContent ?? "", /raw water/);
  } finally {
    await view.unmount();
  }
});

test("without parts nothing changes: no card, the part's own label is announced", async () => {
  const view = await render({ svg: PARTED, figure: true });
  try {
    const pump = view.svg.querySelector('[data-part="pump"]');
    await React.act(async () => {
      pump.dispatchEvent(new win.Event("pointerover", { bubbles: true }));
    });
    await settle();
    assert.equal(card(), null);
    await React.act(async () => {
      view.svg.dispatchEvent(
        new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    assert.equal(view.host.querySelector("[aria-live]").textContent, "Pump");
    assert.equal(card(), null);
  } finally {
    await view.unmount();
  }
});
