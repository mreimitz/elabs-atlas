/**
 * DG-283: the link layer's rules without drawing anything.
 *
 * - `classifyLink`: an Atlas link (a full Atlas address or a hash route), an outside link, or a
 *   plain one (in-page anchor, `mailto:`, a same-origin file, nothing parseable).
 * - `followAtlasLink`: a plain click on an Atlas link navigates in this window (acceptance 1, the
 *   layer part); Ctrl/Cmd/Shift/Alt and middle clicks stay the browser's (acceptance 2).
 * - `parseLinkInfo` / `fetchLinkInfo`: the server's link details, and the fallback (site and
 *   address) for every refusal and failure (acceptance 5).
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { ORIGIN, links, server } from "./helpers/links-dom.mjs";

after(() => server.close());

const {
  classifyLink,
  followAtlasLink,
  isPlainClick,
  outsideLinkAttributes,
  parseLinkInfo,
  fetchLinkInfo,
  createLinkCache,
} = links;

const here = { href: `${ORIGIN}/`, origin: ORIGIN, pathname: "/" };
const DOC = "00000000-0000-4000-8000-0000000000aa";

test("a full Atlas address and a hash route are Atlas links to the same document", () => {
  const full = classifyLink(`${ORIGIN}/#m/doc/${DOC}`, here);
  const hash = classifyLink(`#m/doc/${DOC}`, here);
  for (const link of [full, hash]) {
    assert.equal(link.kind, "atlas");
    assert.deepEqual(link.target, { kind: "document", id: DOC });
    assert.equal(link.hash, `#m/doc/${DOC}`);
  }
  // The authored address is kept as written.
  assert.equal(full.href, `${ORIGIN}/#m/doc/${DOC}`);
  assert.equal(hash.href, `#m/doc/${DOC}`);
  assert.equal(
    classifyLink(`${ORIGIN}/index.html#m/doc/${DOC}`, here).kind,
    "atlas",
  );
});

test("Atlas pages, catalog entries and Home are Atlas links with their own targets", () => {
  assert.deepEqual(classifyLink("#catalog/aws/lambda", here).target, {
    kind: "catalog",
    name: "aws/lambda",
  });
  assert.deepEqual(classifyLink("#settings", here).target, {
    kind: "page",
    page: "settings",
  });
  assert.deepEqual(classifyLink("#m/reviews", here).target, {
    kind: "page",
    page: "reviews",
  });
  assert.deepEqual(classifyLink("#home", here).target, {
    kind: "page",
    page: "home",
  });
  assert.deepEqual(classifyLink(`${ORIGIN}/`, here).target, {
    kind: "page",
    page: "home",
  });
});

test("an in-page anchor, mailto, a same-origin file and nonsense stay plain links", () => {
  for (const href of [
    "#fnref-1",
    "#section-two",
    "mailto:team@example.com",
    "tel:+4912345",
    `${ORIGIN}/api/v1/files/report.pdf`,
    "/docs/guide.html",
    "",
    "   ",
    "http://[broken",
    undefined,
  ]) {
    assert.equal(classifyLink(href, here).kind, "plain", String(href));
  }
});

test("another host, another port and another scheme's host are outside links", () => {
  const other = classifyLink("https://www.example.com/a?b=c#d", here);
  assert.equal(other.kind, "outside");
  assert.equal(other.domain, "example.com");
  assert.equal(other.href, "https://www.example.com/a?b=c#d");
  assert.equal(
    classifyLink("https://atlas.test:8443/#home", here).kind,
    "outside",
  );
  assert.equal(classifyLink("http://atlas.test/#home", here).kind, "outside");
  assert.equal(classifyLink("//cdn.example.org/x", here).kind, "outside");
});

/** A click event as `followAtlasLink` reads it, recording `preventDefault`. */
function click(overrides = {}) {
  const event = {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    prevented: 0,
    preventDefault() {
      this.prevented += 1;
      this.defaultPrevented = true;
    },
    ...overrides,
  };
  return event;
}
const at = (hash = "") => ({
  href: `${ORIGIN}/${hash}`,
  origin: ORIGIN,
  pathname: "/",
  search: "",
  hash,
});

test("a plain click on a full-address or hash-route Atlas link is followed in this window", () => {
  for (const href of [`${ORIGIN}/#m/doc/${DOC}`, `#m/doc/${DOC}`]) {
    const location = at("#home");
    const event = click();
    // The browser's own click changes only the hash: the layer keeps it and adds nothing.
    assert.equal(
      followAtlasLink(event, classifyLink(href, here), location),
      true,
    );
    assert.equal(event.prevented, 0);
    assert.equal(location.hash, "#home");
  }
  // An Atlas address without a hash would reload the page: it is turned into Home in-window.
  const location = at(`#m/doc/${DOC}`);
  const event = click();
  assert.equal(
    followAtlasLink(event, classifyLink(`${ORIGIN}/`, here), location),
    true,
  );
  assert.equal(event.prevented, 1);
  assert.equal(location.hash, "#home");
  // The app opened under another path: a link to the root is the same app, set in-window.
  const nested = { ...at(), pathname: "/atlas/", href: `${ORIGIN}/atlas/` };
  const deep = click();
  const link = classifyLink(`${ORIGIN}/#m/doc/${DOC}`, nested);
  assert.equal(followAtlasLink(deep, link, nested), true);
  assert.equal(deep.prevented, 1);
  assert.equal(nested.hash, `#m/doc/${DOC}`);
});

test("Ctrl, Cmd, Shift, Alt and middle clicks on an Atlas link stay the browser's", () => {
  const link = classifyLink(`${ORIGIN}/`, here);
  for (const overrides of [
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ]) {
    const location = at("#settings");
    const event = click(overrides);
    assert.equal(isPlainClick(event), false);
    assert.equal(
      followAtlasLink(event, link, location),
      false,
      JSON.stringify(overrides),
    );
    assert.equal(event.prevented, 0);
    assert.equal(location.hash, "#settings");
  }
  // A click a handler already took, and a link that is no Atlas link, are left alone.
  const taken = click({ defaultPrevented: true });
  assert.equal(followAtlasLink(taken, link, at()), false);
  assert.equal(
    followAtlasLink(click(), classifyLink("https://example.com", here), at()),
    false,
  );
});

// DG-318, DG-351: Atlas's earlier address is the active pack's (wording `links.earlierOrigins`);
// a pack that lists none (the neutral pack) has no moved links, checked with a made-up address.
const [EARLIER] = links.EARLIER_ATLAS_ORIGINS;
const FORMER = "https://atlas-former.example.com";

test("DG-318: a link to an earlier Atlas address is an Atlas link moved onto this origin", () => {
  if (!EARLIER) {
    // No earlier address: such a link is an outside link, never moved.
    const link = classifyLink(`${FORMER}/#m/doc/${DOC}`, here);
    assert.equal(link.kind, "outside");
    assert.equal(link.moved, undefined);
    assert.equal(links.isEarlierAtlasOrigin(FORMER, here), false);
    return;
  }
  assert.ok(links.EARLIER_ATLAS_ORIGINS.includes(EARLIER));
  const authored = `${EARLIER}/#m/doc/${DOC}`;
  const link = classifyLink(authored, here);
  assert.equal(link.kind, "atlas");
  assert.equal(link.moved, true);
  assert.deepEqual(link.target, { kind: "document", id: DOC });
  assert.equal(link.hash, `#m/doc/${DOC}`);
  assert.equal(link.href, `${ORIGIN}/#m/doc/${DOC}`, "the anchor's address");
  assert.equal(link.url, `${ORIGIN}/#m/doc/${DOC}`);
  // The board and Home on the old host are Atlas pages too.
  assert.deepEqual(classifyLink(`${EARLIER}/#m/projects`, here).target, {
    kind: "page",
    page: "projects",
  });
  assert.equal(classifyLink(`${EARLIER}/`, here).href, `${ORIGIN}/`);
  // Not the app's page on the old host (an API address, a file): an outside link, as before.
  assert.equal(classifyLink(`${EARLIER}/api/v1/health`, here).kind, "outside");
  // Another scheme or a look-alike host is not an earlier Atlas address.
  assert.equal(
    classifyLink(`${EARLIER.replace("https:", "http:")}/#home`, here).kind,
    "outside",
  );
  assert.equal(
    classifyLink(`${EARLIER}.example.com/#home`, here).kind,
    "outside",
  );
  // A link written on this host is not moved.
  assert.equal(classifyLink(`${ORIGIN}/#m/doc/${DOC}`, here).moved, undefined);
  // Served from the earlier host itself, its links are this origin's, not moved ones.
  const old = { href: `${EARLIER}/`, origin: EARLIER, pathname: "/" };
  assert.equal(links.isEarlierAtlasOrigin(EARLIER, old), false);
  assert.equal(classifyLink(authored, old).moved, undefined);
  assert.equal(classifyLink(authored, old).href, authored);
});

test("DG-318: a plain click on an earlier Atlas address changes only the hash, never loads the old host", () => {
  if (!EARLIER) {
    // No earlier address: the click is the browser's own.
    const event = click();
    const location = at("#home");
    const link = classifyLink(`${FORMER}/#m/doc/${DOC}`, here);
    assert.equal(followAtlasLink(event, link, location), false);
    assert.equal(event.prevented, 0);
    assert.equal(location.hash, "#home");
    return;
  }
  const location = at("#home");
  const event = click();
  const link = classifyLink(`${EARLIER}/#m/doc/${DOC}`, here);
  assert.equal(followAtlasLink(event, link, location), true);
  assert.equal(
    event.prevented,
    1,
    "the browser's own load of the old host is stopped",
  );
  assert.equal(location.hash, `#m/doc/${DOC}`);
  // Ctrl/Cmd stays the browser's: the anchor already carries this origin's address.
  const ctrl = click({ ctrlKey: true });
  assert.equal(followAtlasLink(ctrl, link, at("#home")), false);
  assert.equal(ctrl.prevented, 0);
});

test("an outside link opens a new tab without opener or referrer", () => {
  assert.deepEqual(outsideLinkAttributes, {
    target: "_blank",
    rel: "noopener noreferrer",
  });
});

test("parseLinkInfo keeps the documented shape and drops what does not fit it", () => {
  assert.deepEqual(
    parseLinkInfo({
      url: "https://example.com/a",
      domain: "example.com",
      title: "  Example  ",
      description: "A page",
      image: "https://example.com/og.png",
      siteName: "Example",
      frameable: false,
    }),
    {
      url: "https://example.com/a",
      domain: "example.com",
      title: "Example",
      description: "A page",
      image: "https://example.com/og.png",
      siteName: "Example",
      frameable: false,
    },
  );
  const loose = parseLinkInfo({
    url: "https://example.com/a",
    domain: "example.com",
    title: null,
    image: "http://example.com/plain.png",
    frameable: "yes",
  });
  assert.equal(loose.title, null);
  assert.equal(loose.image, null, "only an https picture is drawn");
  assert.equal(loose.frameable, null);
  assert.equal(parseLinkInfo({ domain: "example.com" }), null);
  assert.equal(parseLinkInfo("nope"), null);
  assert.equal(parseLinkInfo(null), null);
});

test("fetchLinkInfo asks the server once and falls back on every refusal and failure", async () => {
  const calls = [];
  const answer = (status, body) => async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  const ok = await fetchLinkInfo(
    "https://example.com/a b",
    answer(200, {
      url: "https://example.com/a%20b",
      domain: "example.com",
      frameable: true,
    }),
  );
  assert.equal(ok.status, "ready");
  assert.equal(ok.info.frameable, true);
  assert.equal(
    calls[0].url,
    `/api/v1/link-info?url=${encodeURIComponent("https://example.com/a b")}`,
  );
  assert.equal(calls[0].init.credentials, "same-origin");
  for (const status of [400, 401, 429, 500]) {
    assert.deepEqual(
      await fetchLinkInfo(
        "https://example.com",
        answer(status, { code: "refused" }),
      ),
      { status: "failed" },
      String(status),
    );
  }
  assert.deepEqual(
    await fetchLinkInfo(
      "https://example.com",
      answer(200, { title: "no url" }),
    ),
    { status: "failed" },
  );
  assert.deepEqual(
    await fetchLinkInfo("https://example.com", async () => {
      throw new TypeError("network down");
    }),
    { status: "failed" },
  );
});

test("the link cache reads each key once, at most `concurrency` at a time", async () => {
  let running = 0;
  let peak = 0;
  const reads = [];
  const cache = createLinkCache(
    async (key) => {
      reads.push(key);
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return key.toUpperCase();
    },
    { concurrency: 2 },
  );
  const keys = ["a", "b", "c", "a", "d", "b", "e"];
  const values = await Promise.all(keys.map((key) => cache.get(key)));
  assert.deepEqual(values, ["A", "B", "C", "A", "D", "B", "E"]);
  assert.deepEqual(reads.sort(), ["a", "b", "c", "d", "e"]);
  assert.ok(peak <= 2, `peak ${peak}`);
  assert.equal(cache.peek("c"), "C");
});
