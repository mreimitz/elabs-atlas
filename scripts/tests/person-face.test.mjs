/**
 * DG-664: one face for every person, mounted in jsdom: every kind and state, the six sizes, the
 * initials of the prototype's names, what a face says alone and beside a name, both switches that
 * stop its motion, the one stack, and the old avatar as a thin wrapper. How it looks is a browser
 * step's proof; here the shapes a state is made of are pinned.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
/** The system's reduced-motion setting, switched by the tests. */
const system = { reduced: false, listeners: new Set() };
window.matchMedia = (query) => ({
  media: query,
  get matches() {
    return query.includes("reduce") && system.reduced;
  },
  addEventListener: (_, listener) => system.listeners.add(listener),
  removeEventListener: (_, listener) => system.listeners.delete(listener),
});
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.fetch = () => new Promise(() => {});

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("../../", import.meta.url));
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/person-face-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
after(() => window.close());

/** Mounts `element`, hands its host to `look`, and takes it away again. */
async function shown(element, look) {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  try {
    await act(async () => reactRoot.render(element));
    return await look(host, (next) => act(async () => reactRoot.render(next)));
  } finally {
    await act(async () => reactRoot.unmount());
    host.remove();
  }
}
const face = (props) =>
  h(ui.PersonFace, {
    subjectId: "subject-dana",
    name: "Dana Reviewer",
    ...props,
  });
const one = (host) => host.querySelector('[data-slot="person-avatar"]');
const slot = (host, name) => host.querySelector(`[data-slot="${name}"]`);
/** For what must be absent: comparing an element itself with null hangs when it fails, because the
 * report then prints the whole page. */
const count = (host, selector) => host.querySelectorAll(selector).length;
const worksFor = { subjectId: "subject-omar", name: "Omar Owner" };
const helper = {
  kind: "assistant",
  subjectId: "assistant-1",
  name: "Atlas",
  worksFor,
};

/** What a state looks like: its first ring, its second ring and its badge. */
const looks = (host) => {
  const first = host.querySelector('[data-ring="first"]');
  return JSON.stringify([
    first && [
      first.getAttribute("data-ring-ink"),
      first.getAttribute("stroke-dasharray"),
    ],
    host.querySelector('[data-ring="second"]')?.getAttribute("data-ring-look"),
    host.querySelector("[data-badge]")?.getAttribute("data-badge"),
  ]);
};

const PERSON_STATES = [
  "here",
  "editing",
  "typing",
  "idle",
  "away",
  "follows-you",
  "you-follow",
  "reconnecting",
  "out",
];
const ASSISTANT_STATES = [
  "reading",
  "writing",
  "suggesting",
  "waiting",
  "paused",
];

test("every state is a shape of its own, not a colour", async () => {
  assert.deepEqual(
    Object.keys(ui.STATE_RINGS).sort(),
    [...PERSON_STATES, ...ASSISTANT_STATES].sort(),
  );
  for (const [states, props] of [
    [PERSON_STATES, {}],
    [ASSISTANT_STATES, helper],
  ]) {
    const seen = new Map();
    for (const state of states)
      await shown(face({ ...props, state }), (host) => {
        assert.equal(one(host).getAttribute("data-state"), state);
        const look = looks(host);
        assert.ok(!seen.has(look), `${state} looks like ${seen.get(look)}`);
        seen.set(look, state);
      });
  }
});

test("each state is drawn as the item says", async () => {
  const expected = {
    here: [["own", null], null, null],
    editing: [["own", null], "write", null],
    typing: [["own", null], null, "typing"],
    idle: [["own", "38 12"], null, null],
    away: [["grey", "5 6"], null, null],
    "follows-you": [["own", null], "ticks", "follows-you"],
    "you-follow": [["own", null], "bold", "you-follow"],
    reconnecting: [["own", "0.1 9"], null, null],
    out: [null, null, "out"],
  };
  for (const [state, look] of Object.entries(expected))
    await shown(face({ state }), (host) =>
      assert.equal(looks(host), JSON.stringify(look), state),
    );
  await shown(face({ state: "typing" }), (host) =>
    assert.equal(host.querySelectorAll("[data-badge] > i").length, 3),
  );
  await shown(face({}), (host) =>
    assert.equal(
      count(host, '[data-slot="person-face-ring"]'),
      0,
      "no state, no ring",
    ),
  );
  await shown(face({ ring: true }), (host) =>
    assert.ok(slot(host, "person-face-ring"), "the hand on request"),
  );
});

test("six sizes and no others; below 20 px no badge and no second ring", async () => {
  assert.deepEqual(Object.values(ui.FACE_SIZES), [16, 20, 24, 32, 48, 64]);
  const css = readFileSync(`${root}src/index.css`, "utf8");
  for (const [size, px] of Object.entries(ui.FACE_SIZES)) {
    const rule = css.match(
      new RegExp(
        `\\[data-face-size="${size}"\\] \\{\\s*--face-size: ([\\d.]+)rem;`,
      ),
    );
    assert.equal(Number(rule[1]) * 16, px, size);
    await shown(face({ size, state: "follows-you", guest: true }), (host) => {
      assert.equal(one(host).getAttribute("data-face-size"), size);
      const marked = px >= 20;
      assert.equal(slot(host, "person-face-badge") !== null, marked, size);
      assert.equal(slot(host, "person-face-guest") !== null, marked, size);
      assert.equal(
        host.querySelector('[data-ring="second"]') !== null,
        marked,
        size,
      );
      assert.ok(host.querySelector('[data-ring="first"]'), size);
    });
  }
  await shown(face({}), (host) =>
    assert.equal(one(host).getAttribute("data-face-size"), "sm"),
  );
  // No size and no look by class name: a class name handed in anyway changes nothing.
  await shown(face({ className: "size-40" }), (host) =>
    assert.doesNotMatch(one(host).className, /size-40/),
  );
});

test("a ring is drawn in the person's own hand and ink", async () => {
  const people = Array.from({ length: 40 }, (_, i) => `person-${i}`);
  const strokes = new Map();
  for (const hand of ui.HANDS) {
    const id = people.find((person) => ui.personHand(person) === hand);
    await shown(face({ subjectId: id, state: "here" }), (host) => {
      assert.equal(one(host).getAttribute("data-hand"), hand);
      assert.equal(one(host).getAttribute("data-ink"), ui.personInk(id));
      assert.equal(
        one(host).style.getPropertyValue("--face-ink"),
        ui.personInk(id),
      );
      const path = host.querySelector('[data-ring="first"]');
      strokes.set(path.getAttribute("d"), hand);
    });
    await shown(face({ subjectId: id, state: "here", size: "2xs" }), (host) =>
      assert.equal(one(host).getAttribute("data-hand"), "round"),
    );
  }
  assert.equal(strokes.size, 4);
  await shown(face({ subjectId: null, state: "here" }), (host) => {
    assert.equal(one(host).getAttribute("data-ink"), null, "grey");
    assert.match(host.textContent, /DR/);
  });
  await shown(face({ resolved: true, state: "here" }), (host) =>
    assert.equal(one(host).getAttribute("data-ink"), "var(--muted-foreground)"),
  );
});

test("an assistant is a square with a spark in its person's ink, broken in pencil", async () => {
  await shown(face(helper), (host) => {
    const root = one(host);
    assert.equal(root.getAttribute("data-kind"), "assistant");
    assert.equal(root.getAttribute("data-ink"), ui.personInk("subject-omar"));
    assert.ok(slot(host, "person-face-glyph"));
    assert.equal(host.textContent, "");
    assert.equal(count(host, '[data-slot="person-face-ring"]'), 0);
  });
  const dash = (host) =>
    host.querySelector('[data-ring="first"]').getAttribute("stroke-dasharray");
  await shown(face({ ...helper, state: "writing" }), (host) =>
    assert.equal(dash(host), null),
  );
  for (const state of [undefined, "reading", "writing", "waiting"])
    await shown(face({ ...helper, pencil: true, state }), (host) =>
      assert.equal(dash(host), ui.PENCIL_DASH, `${state}`),
    );
  await shown(
    face({ ...helper, withPerson: true, size: "md", state: "writing" }),
    (host) => {
      const faces = [...host.querySelectorAll('[data-slot="person-avatar"]')];
      assert.deepEqual(
        faces.map((each) => [
          each.getAttribute("data-kind"),
          each.getAttribute("data-face-size"),
        ]),
        [
          ["person", "md"],
          ["assistant", "2xs"],
        ],
      );
      assert.match(faces[0].textContent, /OO/);
    },
  );
});

test("a team, an invited person, one who is gone, and a loading face", async () => {
  await shown(face({ kind: "team" }), (host) => {
    assert.ok(slot(host, "person-face-glyph"));
    assert.equal(host.textContent, "");
  });
  await shown(face({ kind: "invited" }), (host) => {
    assert.equal(one(host).getAttribute("data-kind"), "invited");
    assert.equal(host.textContent, "", "no initials");
  });
  await shown(face({ kind: "gone" }), (host) => {
    assert.ok(slot(host, "person-face-gone"), "struck through");
    assert.match(host.textContent, /DR/);
  });
  await shown(face({ loading: true, state: "editing" }), (host) => {
    assert.ok(slot(host, "person-face-loading"));
    assert.equal(host.textContent, "");
    assert.equal(count(host, '[data-slot="person-face-ring"]'), 0);
  });
  const css = readFileSync(`${root}src/index.css`, "utf8");
  assert.match(css, /\[data-kind="invited"\][^{]*\{[^}]*dashed/);
  assert.match(css, /\[data-loading\][^{]*\{[^}]*transparent/);
});

test("initials: first and last word, by grapheme, in any script", async () => {
  for (const [name, initials] of [
    ["Maria-Alexandra von Hohenberg-Lindqvist", "MH"],
    ["Dana Reviewer", "DR"],
    ["王芳", "王"],
    ["Ægir Þórsson", "ÆÞ"],
    ["Sukarno", "S"],
    ["  ada   lovelace  ", "AL"],
    ["E\u0301mile Zola", "E\u0301Z"],
    ["हिमांशु शर्मा", "हिश"],
    ["(Sam) Lee", "SL"],
    ["👩‍🚀 Kim", "K"],
    ["ßeta", "ß"],
    ["", ""],
    ["—", ""],
  ])
    assert.equal(
      ui.faceInitials(name).normalize("NFC"),
      initials.normalize("NFC"),
      name,
    );
  await shown(face({ name: "" }), (host) =>
    assert.ok(slot(host, "person-face-glyph"), "no name: a glyph"),
  );
  await shown(
    face({ name: "Maria-Alexandra von Hohenberg-Lindqvist" }),
    (host) => {
      assert.equal(host.textContent, "MH");
      assert.match(one(host).className, /shrink-0/);
    },
  );
  await shown(face({ textless: true }), (host) => {
    assert.equal(host.textContent, "", "the text around reads the name alone");
    assert.equal(
      host.querySelector("[data-face-initials]").dataset.faceInitials,
      "DR",
    );
  });
});

test("alone a face carries name and state; beside a name it is decoration", async () => {
  await shown(face({ state: "editing" }), (host) => {
    assert.equal(one(host).getAttribute("aria-hidden"), "true");
    assert.equal(count(host, '[role="img"]'), 0);
  });
  for (const [props, label] of [
    [{}, "Dana Reviewer"],
    [{ state: "editing" }, "Dana Reviewer, editing"],
    [
      { state: "follows-you", guest: true },
      "Dana Reviewer, guest, follows you",
    ],
    [{ kind: "team" }, "Dana Reviewer, team"],
    [{ kind: "invited" }, "Dana Reviewer, invited, not joined yet"],
    [{ kind: "gone" }, "Dana Reviewer, no longer here"],
    [{ loading: true }, "loading"],
    [
      { ...helper, pencil: true, state: "waiting" },
      "Atlas, assistant, works for Omar Owner, may only suggest, waiting for an answer",
    ],
    [
      { ...helper, withPerson: true, size: "md", state: "reading" },
      "Atlas, assistant, works for Omar Owner, reading",
    ],
  ])
    await shown(face({ ...props, standalone: true }), (host) => {
      const images = host.querySelectorAll('[role="img"]');
      assert.equal(images.length, 1);
      assert.equal(images[0].getAttribute("aria-label"), label);
      assert.equal(images[0].getAttribute("aria-hidden"), null);
    });
  const words = JSON.stringify(ui.FACE_LABELS);
  assert.doesNotMatch(words, /\b(agent|bot)\b/i);
});

test("both switches stop every movement, and it starts again", async () => {
  const moving = (host) => one(host).hasAttribute("data-face-motion");
  await shown(face({ state: "editing" }), async (host) => {
    assert.equal(moving(host), true);
    assert.equal(
      host.querySelector('[data-ring="first"]').dataset.moves,
      "draw",
    );
    assert.equal(
      host.querySelector('[data-ring="second"]').dataset.moves,
      "write",
    );
    system.reduced = true;
    await act(async () => system.listeners.forEach((listener) => listener()));
    assert.equal(moving(host), false, "the system's setting");
    system.reduced = false;
    await act(async () => system.listeners.forEach((listener) => listener()));
    assert.equal(moving(host), true);
    await act(async () => {
      document.documentElement.setAttribute("data-motion-pref", "reduced");
    });
    assert.equal(moving(host), false, "Atlas's own setting");
    await act(async () => {
      document.documentElement.removeAttribute("data-motion-pref");
    });
    assert.equal(moving(host), true);
  });
  assert.equal(system.listeners.size, 0, "the last face ends the watch");
  await shown(
    h(ui.FaceQuiet.Provider, { value: true }, face({ state: "editing" })),
    async (host, render) => {
      assert.equal(moving(host), false, "a quiet view");
      assert.ok(host.querySelector('[data-ring="second"]'), "still drawn");
      await render(
        h(ui.FaceQuiet.Provider, { value: false }, face({ state: "editing" })),
      );
      assert.equal(moving(host), true);
    },
  );
  // Every animation of a face hangs on that one mark.
  const css = readFileSync(`${root}src/index.css`, "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
  const rules = [
    ...css.matchAll(/([^{}]+)\{([^{}]*animation:\s*face-[^{}]*)\}/g),
  ];
  assert.equal(rules.length, 5);
  for (const [, selector] of rules)
    assert.match(selector.trim(), /^\[data-face-motion\] /);
});

const crowd = [
  { subjectId: "r1", name: "Rita Reader", role: "reader", state: "here" },
  { subjectId: "e1", name: "Eva Editor", role: "editor", state: "editing" },
  { subjectId: "r2", name: "Ron Reader", role: "reader" },
  { subjectId: "e2", name: "Emil Editor", role: "editor", state: "here" },
  { subjectId: "r3", name: "Rosa Reader", role: "reader" },
];

test("a stack: editors with rings, a hairline, smaller readers without, a count", async () => {
  await shown(
    h(ui.FaceStack, { people: crowd, max: 4, label: "People here" }),
    (host) => {
      const items = [...host.querySelectorAll('[data-slot="face-stack-item"]')];
      assert.deepEqual(
        items.map((item) => [
          one(item).textContent,
          item.dataset.role,
          one(item).dataset.faceSize,
          slot(item, "person-face-ring") !== null,
          item.hasAttribute("data-parted"),
        ]),
        [
          ["EE", "editor", "sm", true, false],
          ["EE", "editor", "sm", true, false],
          ["RR", "reader", "xs", false, true],
          ["RR", "reader", "xs", false, false],
        ],
      );
      assert.equal(slot(host, "face-stack-more").textContent, "+1 more");
      const list = host.querySelector('[role="list"]');
      assert.equal(list.getAttribute("aria-label"), "People here");
      assert.equal(list.querySelectorAll('[role="listitem"]').length, 5);
      assert.equal(
        items[0].querySelector('[role="img"]').getAttribute("aria-label"),
        "Eva Editor, editing",
      );
    },
  );
  await shown(h(ui.FaceStack, { people: crowd, max: 9, total: 12 }), (host) => {
    assert.match(slot(host, "face-stack-more").textContent, /^\+7/);
    assert.equal(slot(host, "face-stack").getAttribute("aria-hidden"), "true");
    assert.equal(count(host, '[role="img"]'), 0);
  });
  await shown(h(ui.FaceStack, { people: crowd, max: 5 }), (host) =>
    assert.equal(count(host, '[data-slot="face-stack-more"]'), 0),
  );
  await shown(h(ui.FaceStack, { people: [] }), (host) =>
    assert.equal(host.innerHTML, ""),
  );
  const cards = crowd.map(({ subjectId, name }) => ({ subjectId, name }));
  await shown(h(ui.FaceStack, { people: cards }), (host) =>
    assert.equal(count(host, '[data-slot="person-face-ring"]'), 0),
  );
  await shown(h(ui.FaceStack, { people: cards, ringed: true }), (host) =>
    assert.equal(
      host.querySelectorAll('[data-slot="person-face-ring"]').length,
      4,
    ),
  );
});

test("a stack names each face once, as it is drawn, and shows that name to a pointer", async () => {
  const pair = {
    ...helper,
    withPerson: true,
    state: "writing",
    worksFor: { ...worksFor, state: "editing" },
  };
  const people = [
    ...crowd,
    { ...pair, id: "a1", role: "editor" },
    { ...pair, id: "a2", role: "reader" },
  ];
  await shown(
    h(ui.FaceStack, { people, max: 9, size: "md", label: "People here" }),
    (host) => {
      const items = [...host.querySelectorAll('[data-slot="face-stack-item"]')];
      const spoken = items.map((item) => {
        const names = [item, ...item.querySelectorAll("*")]
          .filter((node) => !node.closest('[aria-hidden="true"]'))
          .flatMap((node) =>
            ["title", "aria-label"].map((name) => node.getAttribute(name)),
          )
          .filter(Boolean);
        assert.equal(names.length, 1, `said once: ${names.join(" | ")}`);
        const titles = [item, ...item.querySelectorAll("[title]")]
          .map((node) => node.getAttribute("title"))
          .filter(Boolean);
        assert.deepEqual(titles, names, "a pointer reads the same name");
        return names[0];
      });
      assert.deepEqual(spoken, [
        "Eva Editor, editing",
        "Emil Editor, here",
        "Atlas, assistant, works for Omar Owner (editing), writing",
        "Rita Reader",
        "Ron Reader",
        "Rosa Reader",
        "Atlas, assistant, works for Omar Owner",
      ]);
    },
  );
  await shown(h(ui.FaceStack, { people }), (host) =>
    assert.equal(count(host, "[title]"), 0, "decoration has no name"),
  );
});

test("an assistant drawn with its person says the person's state too", async () => {
  const pair = {
    ...helper,
    withPerson: true,
    standalone: true,
    state: "reading",
    worksFor: { ...worksFor, state: "follows-you" },
  };
  const label = (host) =>
    host.querySelector('[role="img"]').getAttribute("aria-label");
  await shown(face({ ...pair, size: "md" }), (host) => {
    assert.ok(slot(host, "person-face-pair"));
    assert.equal(one(host).dataset.state, "follows-you", "the state is drawn");
    assert.equal(
      label(host),
      "Atlas, assistant, works for Omar Owner (follows you), reading",
    );
  });
  // Under 32 px the assistant would hide an initial: the person is not drawn, nor their state said.
  for (const size of ["2xs", "xs", "sm", undefined])
    await shown(face({ ...pair, size }), (host) => {
      assert.equal(count(host, '[data-slot="person-face-pair"]'), 0, `${size}`);
      assert.equal(one(host).dataset.kind, "assistant");
      assert.equal(
        label(host),
        "Atlas, assistant, works for Omar Owner, reading",
      );
    });
});

test("in a stack, an assistant drawn with its person stands as the person, as wide as either ring", async () => {
  const at = (props, stack) =>
    shown(
      h(ui.FaceStack, {
        people: [{ ...helper, withPerson: true, ...props }],
        size: "md",
        ...stack,
      }),
      (host) => {
        const item = slot(host, "face-stack-item");
        return {
          kind: item.dataset.faceKind,
          wide: item.hasAttribute("data-ringed"),
          rings: [...item.querySelectorAll('[data-slot="person-avatar"]')].map(
            (node) => count(node, '[data-slot="person-face-ring"]'),
          ),
        };
      },
    );
  const editing = { worksFor: { ...worksFor, state: "editing" } };
  assert.deepEqual(await at({}), {
    kind: "person",
    wide: false,
    rings: [0, 0],
  });
  assert.deepEqual(await at({}, { ringed: true }), {
    kind: "person",
    wide: true,
    rings: [1, 1],
  });
  assert.deepEqual(await at(editing), {
    kind: "person",
    wide: true,
    rings: [1, 0],
  });
  // Under 32 px it stands alone: square, and the person's ring is not drawn.
  assert.deepEqual(await at(editing, { size: "sm" }), {
    kind: "assistant",
    wide: false,
    rings: [0],
  });
  // The broken outline of one that may only suggest is a ring too.
  assert.deepEqual(await at({ pencil: true }, { size: "sm" }), {
    kind: "assistant",
    wide: true,
    rings: [1],
  });
});

test("a face of a resolved thread says so, alone and in a stack", async () => {
  const label = "Dana Reviewer, resolved";
  await shown(face({ standalone: true, resolved: true }), (host) =>
    assert.equal(one(host).getAttribute("aria-label"), label),
  );
  await shown(
    h(ui.FaceStack, {
      people: [
        { subjectId: "subject-dana", name: "Dana Reviewer", resolved: true },
      ],
      label: "Wrote here",
    }),
    (host) => {
      assert.equal(one(host).getAttribute("aria-label"), label);
      assert.equal(slot(host, "face-stack-name").getAttribute("title"), label);
    },
  );
  await shown(
    face({
      ...helper,
      withPerson: true,
      standalone: true,
      resolved: true,
      size: "md",
    }),
    (host) =>
      assert.equal(
        slot(host, "person-face-pair").getAttribute("aria-label"),
        "Atlas, assistant, works for Omar Owner, resolved",
      ),
  );
});

test("a stacked face covers at most 14% of the one before it, halo included", () => {
  const css = readFileSync(`${root}src/index.css`, "utf8");
  const item = '[data-slot="face-stack-item"]';
  /** The share of the face size a rule sets, the rule found by its whole selector. */
  const share = (selector, property) => {
    const start = css.indexOf(`\n${selector} {`);
    assert.ok(start >= 0, selector);
    const body = css.slice(start, css.indexOf("}", start));
    const found = body.match(
      new RegExp(
        `${property}:[^;]*calc\\(var\\(--face-size\\) \\* (-?[\\d.]+)\\)`,
      ),
    );
    assert.ok(found, `${selector} sets ${property}`);
    return Number(found[1]);
  };
  for (const ringed of ["", "[data-ringed]"]) {
    const halo = share(`${item}${ringed}`, "box-shadow");
    const margin = share(`${item} + ${item}${ringed}`, "margin-inline-start");
    assert.ok(halo > 0, "a halo parts the faces");
    const covered = halo - margin;
    assert.ok(
      covered <= 0.14 + 1e-9,
      `${ringed || "plain"}: ${(covered * 100).toFixed(1)}% of the face before is covered`,
    );
  }
});

test("the stroke across a person who is gone runs behind the initials, in front of all else", async () => {
  for (const textless of [false, true])
    await shown(face({ kind: "gone", textless }), (host) => {
      const stroke = slot(host, "person-face-gone");
      assert.equal(
        stroke.querySelector("path").getAttribute("stroke-width"),
        "5",
      );
      const content = slot(host, "avatar-fallback");
      const letters = content.firstElementChild;
      assert.equal(letters?.dataset.faceInitials ?? letters?.textContent, "DR");
      assert.match(letters.className, /\brelative z-\[1\]/, "letters above it");
      // Later in the same layer than what fills the face, which has no depth of its own: so the
      // stroke is over the wash, and over a picture, which takes the place of the letters.
      assert.equal(stroke.parentElement, one(host));
      assert.ok(
        content.compareDocumentPosition(stroke) &
          window.Node.DOCUMENT_POSITION_FOLLOWING,
      );
      for (const node of [content, stroke])
        assert.doesNotMatch(node.getAttribute("class"), /\bz-/);
      assert.match(
        one(host).className,
        /\bisolate\b/,
        "the depth stays inside",
      );
    });
});

test("pointing at a face in a stack moves no other", async () => {
  // Depth is the only thing hovering changes: no rule and no class touches a box.
  await shown(h(ui.FaceStack, { people: crowd }), (host) => {
    for (const node of host.querySelectorAll("*")) {
      const classes = (node.getAttribute("class") ?? "").split(/\s+/);
      assert.deepEqual(
        classes.filter((name) => /(hover|focus)[^:]*:/.test(name)),
        node.dataset.slot === "face-stack-item" ? ["hover:z-10"] : [],
      );
    }
    assert.match(slot(host, "face-stack").className, /isolate/);
  });
  const css = readFileSync(`${root}src/index.css`, "utf8");
  assert.doesNotMatch(css, /(face-stack|person-face|data-face)[^{},]*:hover/);
});

test("the signed-in person's name comes from their profile, on both faces", async () => {
  const session = {
    subject: { id: "subject-dana", displayName: "Session Name" },
  };
  const mine = (type, id = "subject-dana") =>
    h(
      ui.GateSessionProvider,
      { value: session },
      h(type, { subjectId: id, name: "You" }),
    );
  const before = ui.profileStore.get();
  try {
    for (const type of [ui.PersonFace, ui.PersonAvatar]) {
      ui.profileStore.set(before);
      await shown(mine(type), async (host) => {
        assert.equal(
          host.textContent,
          "SN",
          "the session's until it is loaded",
        );
        await act(async () =>
          ui.profileStore.set({
            status: "ready",
            profile: { displayName: "New Dana", avatarUrl: null },
          }),
        );
        assert.equal(host.textContent, "ND", "a change shows at once");
      });
      await shown(mine(type, "subject-omar"), (host) =>
        assert.equal(host.textContent, "Y", "somebody else keeps their name"),
      );
    }
  } finally {
    ui.profileStore.set(before);
  }
});

test("a table's person cell: the face in the person's ink, and the name alone as its text", async () => {
  const column = { key: "owner", label: "Owner", type: "person" };
  const cell = (raw, name) =>
    h(ui.CellView, { column, raw, personName: () => name });
  await shown(cell("subject-dana", "Dana Reviewer"), (host) => {
    const avatar = one(host);
    assert.equal(avatar.dataset.faceSize, "xs");
    assert.equal(avatar.dataset.ink, ui.personInk("subject-dana"));
    assert.equal(avatar.getAttribute("aria-hidden"), "true");
    assert.equal(
      host.querySelector("[data-face-initials]").dataset.faceInitials,
      "DR",
    );
    assert.equal(host.textContent, "Dana Reviewer");
  });
  // A template's example row names whoever will create the table: nobody's colour, no request.
  await shown(cell("@me", "You"), (host) => {
    assert.equal(one(host).dataset.ink, undefined);
    assert.equal(host.textContent, "You");
  });
});

test("the old avatar is a thin wrapper with today's props", async () => {
  await shown(
    h(ui.PersonAvatar, {
      subjectId: "subject-dana",
      name: "Dana Reviewer",
      className: "size-5",
      tint: "var(--muted-foreground)",
    }),
    (host) => {
      const avatar = one(host);
      assert.equal(avatar.getAttribute("aria-hidden"), "true");
      assert.equal(avatar.dataset.ink, "var(--muted-foreground)");
      assert.match(avatar.className, /\bsize-5\b/);
      assert.doesNotMatch(avatar.className, /\bsize-6\b/);
      assert.equal(avatar.dataset.faceSize, undefined);
      assert.equal(host.textContent, "DR");
      assert.equal(count(host, '[data-slot="person-face-ring"]'), 0);
    },
  );
});
