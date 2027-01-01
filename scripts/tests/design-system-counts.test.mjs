// DG-625: a design system's page draws from a read without usage counts and the counts follow.
// In jsdom, with the page's two reads held open by the test: what every count says while it is
// counted and when it failed (never a zero), one read of each kind per opened system, and a
// switch of system while the first one's counts are still out.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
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
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.CustomEvent = window.CustomEvent;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const { managedValidator } = await import("./helpers/managed-ui-fixtures.mjs");
const { withoutUsage } =
  await import("./helpers/design-system-without-usage.mjs");

const server = await ssrTestServer(
  fileURLToPath(new URL("../../", import.meta.url)),
);
after(async () => {
  await server.close();
  window.close();
});
const load = (path) => server.ssrLoadModule(path);
const data = await load("/src/design/design-data.tsx");
const shared = await load("/src/design/design-shared.tsx");
const source = await load("/src/design/design-source.ts");
const { DesignSystemPage } = await load("/src/design/design-system-page.tsx");
const fixtures = await load("/src/design/design-system-fixtures.ts");
const guards = await load("/src/managed/guards.ts");
const { createManagedClient, ManagedApiError } = await load(
  "/src/managed/client.ts",
);
const store = await load("/src/managed/store.ts");
const { TooltipProvider } = await load("@elabs-ai/components-ui");
const { FIXTURE_CORPORATE: CORPORATE, FIXTURE_BASE: BASE } = fixtures;

/** A reader whose every answer the test gives. */
function reader() {
  const calls = [];
  const read = (id, signal) =>
    new Promise((resolve, reject) => {
      calls.push({ id, signal, resolve, reject });
    });
  return { calls, read };
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  });

/** The page on `id`, with its two readers; `go` shows another system or page. */
async function open(id, page, run) {
  const plain = reader();
  const counting = reader();
  const value = {
    ...data.FIXTURE_DESIGN_DATA,
    loadSystem: counting.read,
    loadSystemWithoutUsage: plain.read,
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const view = {
    state: "filled",
    navigate: () => {},
    phone: false,
    canEdit: false,
  };
  const go = async (nextId, nextPage) => {
    const screen = h(DesignSystemPage, {
      id: nextId,
      page: nextPage,
      renderScreen: () => h("p", null, "screen"),
    });
    await act(async () =>
      root.render(
        h(
          data.DesignDataProvider,
          { value },
          h(
            shared.DesignViewProvider,
            { value: view },
            h(TooltipProvider, null, screen),
          ),
        ),
      ),
    );
    await settle();
  };
  const answer = async (call, body) => {
    await act(async () => call.resolve(body));
    await settle();
  };
  const fail = async (call, error) => {
    await act(async () => call.reject(error));
    await settle();
  };
  const counts = () =>
    host
      .querySelector('[data-surface="system"]')
      .getAttribute("data-system-counts");
  try {
    await go(id, page);
    await run({ host, go, answer, fail, counts, plain, counting });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
}

const LOADING = /Counting/;
const FAILED = /Use count not available|Not available/;
const ZERO =
  /Not used yet|\b0 (?:assets?|documents?|stories|slides?)\b|\bnone\b/;

test("the client reads the system without its counts and refuses an answer that counted", () => {
  const plain = withoutUsage(CORPORATE);
  const validate = managedValidator("DesignSystemWithoutUsage");
  assert.ok(validate(plain), JSON.stringify(validate.errors?.slice(0, 3)));
  assert.deepEqual(guards.parseDesignSystemWithoutUsage(plain), plain);
  assert.throws(() => guards.parseDesignSystemWithoutUsage(CORPORATE));
  assert.throws(
    () =>
      guards.parseDesignSystemWithoutUsage({
        ...plain,
        colours: CORPORATE.colours,
      }),
    /usedBy\.count/,
  );
  assert.throws(
    () => guards.parseDesignSystemWithoutUsage({ ...plain, usage: undefined }),
    /usage/,
  );
  // Every other count is refused on its own too, by the client and by the contract.
  const counted = {
    "artwork piece": [(c) => (c.artwork = CORPORATE.artwork), /pieces.*usage/],
    "layout usage": [
      (c) => (c.slides.designs[0].layouts[0].usage = 0),
      /layouts\[0\]\.usage/,
    ],
    "layout stories": [
      (c) =>
        (c.slides.designs[0].layouts[0].stories = { count: 0, assets: [] }),
      /layouts\[0\]\.stories/,
    ],
    "document design": [
      (c) => (c.documents.designs[0].usage.documents = 0),
      /designs\[0\]\.usage\.documents/,
    ],
    "document design's assets": [
      (c) =>
        (c.documents.designs[0].usage.assets = [
          { id: CORPORATE.id, title: "Plan" },
        ]),
      /designs\[0\]\.usage\.assets/,
    ],
  };
  for (const [name, [count, where]] of Object.entries(counted)) {
    const copy = structuredClone(plain);
    count(copy);
    assert.throws(
      () => guards.parseDesignSystemWithoutUsage(copy),
      where,
      name,
    );
    assert.equal(validate(copy), false, `${name} in the contract`);
  }
  // The whole read still refuses a missing count.
  assert.throws(() => guards.parseDesignSystem(plain));
});

test("hosted data reads the count-free form through the client, by one function", async () => {
  const urls = [];
  const client = createManagedClient(async (url) => {
    urls.push(String(url));
    return new Response(JSON.stringify(withoutUsage(CORPORATE)), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  store.configureManaged({ client });
  try {
    const first = source.emptyHostedDesign([]).data;
    const again = source.emptyHostedDesign([]).data;
    // A new function would start an open system's reads again whenever the area reads again.
    assert.equal(first.loadSystemWithoutUsage, again.loadSystemWithoutUsage);
    const answer = await first.loadSystemWithoutUsage(CORPORATE.id);
    assert.equal(answer.usage, null);
    assert.equal(urls.length, 1);
    assert.ok(
      urls[0].endsWith(
        `/api/v1/design-systems/${CORPORATE.id}?view=without-usage`,
      ),
      urls[0],
    );
  } finally {
    store.configureManaged({});
  }
});

for (const page of [
  undefined,
  "usage",
  "colours",
  "artwork",
  "slides",
  "documents",
]) {
  const name = page ?? "overview";
  test(`${name}: drawn before its counts, which then arrive`, async () => {
    await open(CORPORATE.id, page, async (t) => {
      assert.equal(t.counting.calls.length, 0, "nothing is counted yet");
      await t.answer(t.plain.calls[0], withoutUsage(CORPORATE));
      assert.equal(t.counts(), "loading");
      const before = t.host.textContent;
      assert.doesNotMatch(before, /Reading the design system/);
      assert.match(before, LOADING);
      assert.doesNotMatch(before, ZERO, "no count is not a zero");
      assert.doesNotMatch(before, FAILED);

      await t.answer(t.counting.calls[0], CORPORATE);
      assert.equal(t.counts(), "ready");
      const then = t.host.textContent;
      assert.doesNotMatch(then, LOADING);
      assert.doesNotMatch(then, FAILED);
      // One read of each kind, however the page drew in between.
      assert.equal(t.plain.calls.length, 1);
      assert.equal(t.counting.calls.length, 1);
    });
  });

  test(`${name}: a count that failed is not available, and the rest stays`, async () => {
    await open(CORPORATE.id, page, async (t) => {
      await t.answer(t.plain.calls[0], withoutUsage(CORPORATE));
      const before = t.host.textContent;
      await t.fail(t.counting.calls[0], new Error("offline"));
      assert.equal(t.counts(), "failed");
      const then = t.host.textContent;
      assert.match(then, FAILED);
      assert.doesNotMatch(then, LOADING);
      assert.doesNotMatch(then, ZERO);
      // Word for word the page that was drawn, its count labels aside.
      assert.equal(
        then.replace(/Use count not available|Not available/g, "#"),
        before.replace(/Counting uses…|Counting…/g, "#"),
      );
      assert.equal(t.counting.calls.length, 1, "it is not asked again");
    });
  });
}

test("another system opened while the first is counted never shows the first one's counts", async () => {
  await open(CORPORATE.id, "usage", async (t) => {
    await t.answer(t.plain.calls[0], withoutUsage(CORPORATE));
    const [first] = t.counting.calls;
    await t.go("base", "usage");
    assert.equal(first.signal.aborted, true, "the first count is let go");
    assert.match(t.host.textContent, /Reading the design system/);
    await t.answer(t.plain.calls[1], withoutUsage(BASE));
    assert.equal(t.counts(), "loading");
    const waiting = t.host.textContent;
    // The first system's answer arrives late.
    await t.answer(first, CORPORATE);
    assert.equal(t.counts(), "loading");
    assert.equal(t.host.textContent, waiting);
    await t.answer(t.counting.calls[1], BASE);
    assert.equal(t.counts(), "ready");
    const ids = (calls) => calls.map((call) => call.id);
    assert.deepEqual(ids(t.plain.calls), [CORPORATE.id, "base"]);
    assert.deepEqual(ids(t.counting.calls), [CORPORATE.id, "base"]);
  });
});

test("another page of the same system asks for nothing again", async () => {
  await open(CORPORATE.id, "usage", async (t) => {
    await t.answer(t.plain.calls[0], withoutUsage(CORPORATE));
    await t.go(CORPORATE.id, "colours");
    await t.answer(t.counting.calls[0], CORPORATE);
    assert.equal(t.counts(), "ready");
    assert.equal(t.plain.calls.length, 1);
    assert.equal(t.counting.calls.length, 1);
  });
});

test("a system that is gone by the time it is counted does not stay on screen", async () => {
  await open(CORPORATE.id, "usage", async (t) => {
    await t.answer(t.plain.calls[0], withoutUsage(CORPORATE));
    await t.fail(
      t.counting.calls[0],
      new ManagedApiError(404, "not-found", "Gone"),
    );
    assert.equal(t.counts(), null);
    assert.equal(t.host.querySelector("[data-usage-card]"), null);
  });
});

test("the downloads that hold counts wait for them", async () => {
  await open(CORPORATE.id, "colours", async (t) => {
    await t.answer(t.plain.calls[0], withoutUsage(CORPORATE));
    const downloads = () =>
      [...t.host.querySelectorAll("button[aria-label]")]
        .filter((button) => button.ariaLabel.startsWith("Download"))
        .map((button) => button.disabled || button.ariaDisabled === "true");
    assert.ok(downloads().length > 0);
    assert.ok(downloads().every(Boolean), "disabled while counting");
    await t.answer(t.counting.calls[0], CORPORATE);
    assert.ok(!downloads().some(Boolean), "enabled once counted");
  });
});
