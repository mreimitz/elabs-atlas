// DG-665: a person's face in a real browser: it unrolls into their name and opens into their card.
// The harness is tests/person-card/, served by a throwaway Vite server (port 5377 + the local
// testPortOffset, ATLAS_PERSON_CARD_PORT; never a dev server's port). No Docker, no Atlas server:
// the only requests the faces make are for pictures, which the test answers.
//
// Each in light and dark:
// - the face that was hovered is the face in the name and in the card: one element, which grows
//   from its own corner and goes home again; opening asks the server for nothing;
// - by keyboard: Enter moves into the card, Tab past its last control, Shift+Tab before its first
//   and Escape lead back to the face; the same for a card with nothing to do in it;
// - inside an open dialog: the card opens, takes a click and an Escape, and the dialog stays;
// - near the right edge it unrolls to the left, near the bottom it opens upward, and nothing
//   leaves the window, on a phone neither;
// - sixty faces, one card; with reduced motion nothing moves;
// - an open card closes when its face scrolls away under it, and when the window is resized.
//
// Run: node scripts/tests/person-card-browser.mjs
// ATLAS_PERSON_CARD_SHOTS=<folder> writes pictures; ATLAS_PERSON_CARD_ONLY=<pattern> picks checks.
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { localSettings, testPort } from "../../server/local-settings.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_PERSON_CARD_PORT ?? testPort(5377));
const { devPort, previewPort, serverPort } = localSettings();
if ([devPort, previewPort, serverPort].includes(port))
  throw new Error(
    "That port belongs to a dev server (the pack's local settings); choose another.",
  );
const shots = process.env.ATLAS_PERSON_CARD_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const only = process.env.ATLAS_PERSON_CARD_ONLY
  ? new RegExp(process.env.ATLAS_PERSON_CARD_ONLY)
  : null;

const DESKTOP = { width: 1280, height: 820 };
const PHONE = { width: 390, height: 844 };
const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#6b7280"/></svg>';
/** Only this person has a picture; the others answer as the server does for none. */
const PICTURED = "000000000001";

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: ["tests/person-card/index.html"],
  },
});
let browser;
let failed = false;
let ran = 0;
let skipped = 0;
/** The page and console errors of the check that runs, shown when it fails. */
let heardErrors = [];

const POP = '[data-slot="person-pop"]';
const NAME = `${POP}[data-mode="name"]`;
const CARD = `${POP}[data-mode="card"]`;
const button = (at) => `[data-at="${at}"] [data-slot="person-button"]`;

async function open({ theme, viewport = DESKTOP, reducedMotion, touch }) {
  const context = await browser.newContext({
    viewport,
    ...(touch ? { hasTouch: true, isMobile: true } : {}),
    reducedMotion: reducedMotion ?? "no-preference",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors = [];
  heardErrors.push(errors);
  const requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // The pictures people do not have.
    if (
      message.type() === "error" &&
      !/status of 404/.test(message.text()) &&
      !/\/api\/avatars\//.test(message.text())
    )
      errors.push(message.text());
  });
  page.on("request", (request) => requests.push(request.url()));
  await page.route("**/api/**", (route) =>
    route.request().url().endsWith(PICTURED)
      ? route.fulfill({ contentType: "image/svg+xml", body: PICTURE })
      : route.fulfill({ status: 404, body: "" }),
  );
  await page.goto(
    `http://127.0.0.1:${port}/tests/person-card/index.html?theme=${theme}`,
    { timeout: 120_000 },
  );
  await page.waitForSelector("html[data-harness=ready]");
  await page.waitForLoadState("networkidle");
  const drawn = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext("2d");
    paint.fillStyle = getComputedStyle(document.body).backgroundColor;
    paint.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = paint.getImageData(0, 0, 1, 1).data;
    return {
      scheme: document.documentElement.dataset.colorScheme,
      alpha,
      background: (red + green + blue) / 3 < 128 ? "dark" : "light",
    };
  });
  assert.deepEqual(
    drawn,
    { scheme: theme, alpha: 255, background: theme },
    "the page is drawn in the theme asked for",
  );
  return {
    page,
    requests,
    finish: async () => {
      assert.deepEqual(errors, [], "no page or console error");
      await context.close();
    },
  };
}

async function check(name, fn) {
  if (only && !only.test(name)) {
    skipped += 1;
    return;
  }
  ran += 1;
  heardErrors = [];
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed = true;
    console.log(`not ok - ${name}`);
    console.log(
      `  ${String(error?.stack ?? error)
        .split("\n")
        .slice(0, 8)
        .join("\n  ")}`,
    );
    for (const message of heardErrors.flat())
      console.log(`  page error: ${message}`);
  } finally {
    for (const context of browser.contexts()) await context.close();
  }
}

async function shot(page, name) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
}

/** The pop stands still: every animation on it that ends has ended. */
async function still(page) {
  await page.locator(POP).evaluate(async (pop) => {
    const ends = pop
      .getAnimations({ subtree: true })
      .filter((a) => a.effect.getComputedTiming().iterations !== Infinity);
    await Promise.allSettled(ends.map((a) => a.finished));
  });
}

const box = (target) =>
  target.evaluate((el) => {
    const { left, top, right, bottom, width, height } =
      el.getBoundingClientRect();
    return { left, top, right, bottom, width, height };
  });

const near = (a, b, what, by = 1) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);

/**
 * Does `act` and reads the name it opens, all of it in the page and at one moment: read from here,
 * step by step, the name could become the card in between.
 */
async function nameAfter(page, face, act) {
  const [name] = await Promise.all([
    page.evaluate(
      async ([el, selector]) => {
        const frame = () => new Promise((next) => requestAnimationFrame(next));
        const until = performance.now() + 8_000;
        let pop = null;
        // Until it is placed, the popover lies above the window.
        while (!pop || pop.parentElement.style.transform.includes("-200%")) {
          if (performance.now() > until) throw new Error("no name opened");
          await frame();
          pop = document.querySelector(selector);
        }
        await Promise.allSettled(
          // Its own only: the ring in the face draws for most of the time a name has.
          pop.getAnimations().map((a) => a.finished),
        );
        const rect = (of) => {
          const { left, top, right, bottom, width, height } =
            of.getBoundingClientRect();
          return { left, top, right, bottom, width, height };
        };
        return {
          mode: pop.dataset.mode,
          role: pop.getAttribute("role"),
          morph: pop.hasAttribute("data-morph"),
          animation: getComputedStyle(pop).animationName,
          holdsFace: pop.contains(el),
          pop: rect(pop),
          face: rect(el),
        };
      },
      [face, NAME],
    ),
    act(),
  ]);
  assert.equal(name.mode, "name", "the name was read while it was the name");
  return name;
}

/** Whether the pop moves, and by which keyframes: its own and the face's. */
const motion = (page) =>
  page.locator(POP).evaluate((pop) => ({
    morph: pop.hasAttribute("data-morph"),
    pop: getComputedStyle(pop).animationName,
    face: getComputedStyle(
      pop.querySelector('[data-slot="person-button-face"]'),
    ).animationName,
  }));

/** Nothing is open, and nothing opens again after a moment. */
async function staysClosed(page, what) {
  await page.waitForTimeout(300);
  assert.equal(await page.locator(POP).count(), 0, `${what}: it stays closed`);
}

/** The face lies within the pop's box. */
function within(face, pop, what) {
  assert.ok(
    face.left >= pop.left &&
      face.top >= pop.top &&
      face.right <= pop.right &&
      face.bottom <= pop.bottom,
    `${what}: ${JSON.stringify(face)} is not within ${JSON.stringify(pop)}`,
  );
}

async function inWindow(page, what, seen) {
  const at = seen ?? (await box(page.locator(POP)));
  const { width, height } = page.viewportSize();
  assert.ok(
    at.left >= 0 && at.top >= 0 && at.right <= width && at.bottom <= height,
    `${what} leaves the window: ${JSON.stringify(at)}`,
  );
  return at;
}

/** What has the keyboard, in a word. */
const focused = (page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    if (at?.dataset.slot === "person-button")
      return `face ${at.closest("[data-at]").dataset.at}`;
    if (at?.dataset.slot === "person-pop") return "card";
    return at?.getAttribute("aria-label") ?? at?.textContent?.trim() ?? "";
  });

/** Whether the open name is drawn with the theme's focus ring: its colour and its width. */
const ringOn = (page) =>
  page.locator(POP).evaluate((pop) => {
    const probe = document.createElement("i");
    probe.style.cssText =
      "position:fixed;color:var(--focus-ring-color, var(--ring));width:var(--focus-ring-width)";
    document.body.append(probe);
    const { color, width } = getComputedStyle(probe);
    const { boxShadow } = getComputedStyle(pop);
    probe.remove();
    return {
      ring: boxShadow.startsWith(color),
      wide: boxShadow.startsWith(`${color} 0px 0px 0px ${width}`),
    };
  });

const text = (page, selector) => page.locator(selector).textContent();

/** By keyboard from the button before the faces. */
async function tabTo(page, at) {
  await page.locator("[data-before]").focus();
  for (let n = 0; n < 4; n += 1) {
    await page.keyboard.press("Tab");
    if ((await focused(page)) === `face ${at}`) return;
  }
  assert.fail(`Tab does not reach the face "${at}"`);
}

async function sameFace(theme) {
  const { page, requests, finish } = await open({ theme });
  const face = await page
    .locator(`${button("actions")} [data-slot="person-avatar"]`)
    .elementHandle();
  const img = await page.locator(`${button("actions")} img`).elementHandle();
  const before = await box(face);
  near(before.width, 24, "the face in the page");
  const row = await box(page.locator("[data-row]"));
  const asked = requests.length;
  // Every frame of the face, from before the hover until the card stands.
  await page.evaluate((el) => {
    window.frames665 = [];
    const note = () => {
      const { left, top, width } = el.getBoundingClientRect();
      const pop = el.closest('[data-slot="person-pop"]');
      window.frames665.push({
        left,
        top,
        width,
        mode: pop?.dataset.mode ?? "page",
        runs: (pop?.getAnimations({ subtree: true }) ?? []).map(
          (a) => a.animationName,
        ),
      });
      window.going665 = requestAnimationFrame(note);
    };
    note();
  }, face);

  const name = await nameAfter(page, face, () => page.hover(button("actions")));
  assert.ok(name.holdsFace, "the face itself is in the name");
  near(name.face.left, before.left, "the face in the name, left");
  near(name.face.top, before.top, "the face in the name, top");
  near(name.face.width, before.width, "the face in the name, width");
  assert.equal(name.role, "tooltip", "the name is a tooltip");
  assert.deepEqual(
    [name.morph, name.animation],
    [true, "person-pop-name-start"],
    "the name unrolls",
  );
  await inWindow(page, "the name", name.pop);

  await page.waitForSelector(CARD);
  await still(page);
  assert.ok(
    await face.evaluate((el) => el.closest('[data-mode="card"]') !== null),
    "the face itself is in the card",
  );
  const grown = await box(face);
  near(grown.width, 48, "the face in the card");
  near(grown.left, before.left, "the face in the card, left");
  near(grown.top, before.top, "the face in the card, top");
  const frames = await page.evaluate(() => {
    cancelAnimationFrame(window.going665);
    return window.frames665;
  });
  assert.deepEqual(
    await motion(page),
    {
      morph: true,
      pop: "person-pop-card-down",
      face: "person-pop-face-grow",
    },
    "the card unrolls and the face grows",
  );
  // A name without keyframes is still the computed name; only real ones run.
  const runs = new Set(frames.flatMap((f) => f.runs));
  for (const keyframes of [
    "person-pop-name-start",
    "person-pop-card-down",
    "person-pop-face-grow",
  ])
    assert.ok(runs.has(keyframes), `${keyframes} ran`);
  const growing = frames.filter((f) => f.mode === "card");
  assert.ok(
    growing.some((f) => f.width > 25 && f.width < 47),
    "it grows, it does not jump",
  );
  for (const [n, frame] of growing.entries()) {
    near(frame.left, before.left, `frame ${n}, left`, 1.5);
    near(frame.top, before.top, `frame ${n}, top`, 1.5);
    if (n > 0)
      assert.ok(
        frame.width >= growing[n - 1].width - 0.5,
        `frame ${n} is smaller than the one before`,
      );
  }
  assert.deepEqual(
    await box(page.locator("[data-row]")),
    row,
    "the page around the face does not move",
  );
  assert.ok(
    await img.evaluate((el) => el.isConnected && el.closest("[data-mode]")),
    "its picture came along",
  );
  assert.deepEqual(requests.slice(asked), [], "opening asks for nothing");
  // A resting pointer opened it, so the keyboard stays where it was.
  assert.equal(
    await page.locator(CARD).evaluate((el) => el.matches(":focus-within")),
    false,
  );
  const look = await page.locator(CARD).evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      border: style.borderTopWidth,
      shadow: style.boxShadow,
      ink: getComputedStyle(document.querySelector("[data-ink]")).color,
      name: el.getAttribute("aria-label"),
      role: el.getAttribute("role"),
      buttons: [...el.querySelectorAll("button")].map(
        (b) => b.textContent.trim() || `icon ${b.getAttribute("aria-label")}`,
      ),
      disabled: el.querySelectorAll(":disabled, [aria-disabled=true]").length,
    };
  });
  assert.equal(look.border, "0px", "the pen outline is its one border");
  assert.ok(
    look.shadow.startsWith(`${look.ink} 0px 0px 0px 1.5px inset`),
    `the pen outline is 1.5 px in the person's ink, ${look.ink}: ${look.shadow}`,
  );
  assert.deepEqual(
    [look.role, look.name, look.disabled],
    ["dialog", "Mara Lindqvist", 0],
  );
  assert.deepEqual(look.buttons, ["Reply", "icon Compare", "icon Change role"]);
  await shot(page, `card-${theme}`);

  await page.mouse.move(900, 300);
  await page.waitForSelector(POP, { state: "detached" });
  assert.ok(
    await face.evaluate(
      (el) => el.isConnected && el.closest('[data-slot="person-button"]'),
    ),
    "the face is home again",
  );
  const after = await box(face);
  near(after.left, before.left, "home, left");
  near(after.width, before.width, "home, width");

  // A card with nothing to do in it.
  await page.hover(button("plain"));
  await page.waitForSelector(CARD);
  await still(page);
  assert.equal(await page.locator(`${CARD} button`).count(), 0);
  await shot(page, `card-plain-${theme}`);
  assert.deepEqual(requests.slice(asked), [], "nor does the second");
  await finish();
}

async function byKeyboard(theme) {
  const { page, finish } = await open({ theme });
  await tabTo(page, "actions");
  await page.waitForSelector(NAME);
  await page.waitForTimeout(900);
  assert.equal(
    await page.locator(CARD).count(),
    0,
    "focus alone opens no card",
  );
  // The name lies over the button, so the button's focus ring is drawn on the name.
  assert.deepEqual(
    await ringOn(page),
    { ring: true, wide: true },
    "the name wears the focus ring",
  );
  await shot(page, `focus-${theme}`);
  await page.keyboard.press("Shift+Tab");
  await page.waitForSelector(POP, { state: "detached" });
  await page.hover(button("actions"));
  await page.waitForSelector(NAME);
  assert.deepEqual(
    await ringOn(page),
    { ring: false, wide: false },
    "a name the pointer opened has none",
  );
  await page.mouse.move(5, 5);
  await page.waitForSelector(POP, { state: "detached" });
  await tabTo(page, "actions");
  await page.waitForSelector(NAME);

  await page.keyboard.press("Enter");
  await page.waitForSelector(CARD);
  assert.equal(await focused(page), "Reply", "Enter moves into the card");
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "Compare");
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "Change role");
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "face actions", "Tab past the last");
  await staysClosed(page, "Tab past the last");

  await page.keyboard.press("Enter");
  await page.waitForSelector(CARD);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await focused(page), "face actions", "Shift+Tab off the first");
  await staysClosed(page, "Shift+Tab off the first");

  await page.keyboard.press("Enter");
  await page.waitForSelector(CARD);
  // On an icon its tooltip is open too: one Escape still closes the card.
  await page.keyboard.press("Tab");
  await page.waitForSelector(
    '[data-slot="icon-button-tooltip"]:has-text("Compare")',
  );
  assert.equal(await focused(page), "Compare", "on the icon");
  await page.keyboard.press("Escape");
  assert.equal(await focused(page), "face actions", "Escape");
  assert.equal(await page.locator(POP).count(), 0);

  // The next Tab goes on through the page.
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "face plain");
  await page.keyboard.press("Enter");
  await page.waitForSelector(CARD);
  assert.equal(await focused(page), "card", "no control: the card itself");
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "face plain");
  await staysClosed(page, "Tab on a card with no control");
  await page.keyboard.press("Enter");
  await page.waitForSelector(CARD);
  await page.keyboard.press("Escape");
  assert.equal(await focused(page), "face plain");
  assert.equal(await page.locator(POP).count(), 0);

  await tabTo(page, "actions");
  await page.keyboard.press("Enter");
  await page.waitForSelector(CARD);
  await page.keyboard.press("Enter");
  assert.equal(await text(page, "[data-asked]"), "Reply");
  await page.waitForSelector(POP, { state: "detached" });
  assert.equal(await focused(page), "face actions");
  // Tab and Shift+Tab pressed on the faces themselves are the row's to hear; nothing else is.
  const heard = Number(await text(page, "[data-heard]"));
  await page.keyboard.press("Enter");
  await page.waitForSelector(CARD);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  assert.equal(
    Number(await text(page, "[data-heard]")),
    heard,
    "the row around the face hears nothing from the card",
  );

  // Opened by focus, a name stays a name: these pictures wait for no timer.
  for (const at of ["right", "bottom", "corner"]) {
    await page.locator(button(at)).focus();
    await page.waitForSelector(`${button(at)}[aria-describedby]`);
    await page.waitForSelector(NAME);
    await still(page);
    await inWindow(page, `the name at "${at}", by keyboard`);
    await shot(page, `edge-${at}-name-${theme}`);
  }
  await finish();
}

async function inDialog(theme) {
  const { page, finish } = await open({ theme });
  const dialog = page.locator('[data-slot="dialog-content"]');
  const stays = async (when) => {
    await page.waitForTimeout(250);
    assert.equal(
      await dialog.getAttribute("data-state"),
      "open",
      `the dialog stays open ${when}`,
    );
  };
  await page.click("text=Open dialog");
  await dialog.waitFor();
  await page.waitForTimeout(300);

  await page.hover(button("dialog"));
  await page.waitForSelector(CARD);
  await still(page);
  await stays("when the card opens");
  assert.equal(await focused(page), "Name", "the keyboard stays in the field");
  await inWindow(page, "the card");
  await shot(page, `dialog-${theme}`);
  await page.keyboard.press("Escape");
  await page.waitForSelector(POP, { state: "detached" });
  await stays("on the Escape of a card that has no focus");
  assert.equal(
    await page.locator(POP).count(),
    0,
    "the resting pointer does not open it again",
  );

  await page.mouse.move(5, 5);
  await page.hover(button("dialog"));
  await page.waitForSelector(CARD);
  await still(page);
  await page.click(`${CARD} [data-slot="person-pop-words"]`);
  await stays("on a click in the card");
  assert.equal(await page.locator(CARD).count(), 1, "and so does the card");
  assert.equal(await focused(page), "card");
  await page.keyboard.press("Escape");
  await page.waitForSelector(POP, { state: "detached" });
  await stays("on the card's Escape");
  assert.equal(await focused(page), "face dialog");

  // While a name or a card the pointer opened shows, Tab still goes round in the dialog.
  const inside = () =>
    dialog.evaluate((el) => el.contains(document.activeElement));
  const ends = await dialog.evaluate((el) => {
    const all = [...el.querySelectorAll("button, input")];
    all[0].dataset.end = "first";
    all.at(-1).dataset.end = "last";
    return all.length;
  });
  assert.ok(ends > 2, "the dialog has a first and a last control");
  for (const shows of [NAME, CARD])
    for (const [from, press, to] of [
      ["last", "Tab", "first"],
      ["first", "Shift+Tab", "last"],
    ]) {
      await page.mouse.move(5, 5);
      await page.waitForSelector(POP, { state: "detached" });
      await page.locator(`[data-end="${from}"]`).focus();
      await page.waitForTimeout(300);
      if ((await page.locator(POP).count()) > 0) {
        await page.keyboard.press("Escape");
        await page.waitForSelector(POP, { state: "detached" });
      }
      await page.hover(button("dialog"));
      await page.waitForSelector(shows);
      await page.keyboard.press(press);
      assert.ok(await inside(), `${press} from the ${from}: in the dialog`);
      assert.equal(
        await page.evaluate(() => document.activeElement.dataset.end),
        to,
        `${press} from the ${from} while ${shows} shows`,
      );
    }
  await page.mouse.move(5, 5);
  await page.locator(button("dialog")).focus();
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await page.waitForSelector(CARD);
  assert.equal(await focused(page), "Reply", "Enter, inside a dialog");
  await stays("with the keyboard in the card");
  assert.equal(
    await focused(page),
    "Reply",
    "the dialog does not take it back",
  );
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert.equal(await focused(page), "face dialog");
  await stays("when Tab leaves the card");
  await staysClosed(page, "Tab out, inside a dialog");

  // A click opens it: a card the resting pointer opened would leave the keyboard on the face.
  // Its action is heard, and the dialog's own press still works.
  await page.click(button("dialog"));
  await page.waitForSelector(CARD);
  assert.equal(await focused(page), "Reply", "the click opened the card");
  await page.click(`${CARD} button[aria-label="Compare"]`);
  await page.waitForSelector(POP, { state: "detached" });
  assert.equal(await text(page, "[data-asked]"), "Compare");
  await stays("after an action");
  await page.mouse.click(5, 5);
  await dialog.waitFor({ state: "detached" });
  await finish();
}

async function atTheEdges(theme) {
  const { page, finish } = await open({ theme });
  for (const [at, left, up] of [
    ["right", true, false],
    ["bottom", false, true],
    ["corner", true, true],
  ]) {
    const face = await page
      .locator(`${button(at)} [data-slot="person-avatar"]`)
      .elementHandle();
    const home = await box(face);
    const name = await nameAfter(page, face, () => page.hover(button(at)));
    const pill = await inWindow(page, `the name at "${at}"`, name.pop);
    assert.ok(name.holdsFace, `the face at "${at}" is in the name`);
    within(name.face, pill, `the face at "${at}", in the name`);
    if (left)
      assert.ok(
        home.left - pill.left > pill.right - home.right + 20,
        `the name at "${at}" unrolls to the left`,
      );
    else
      assert.ok(
        pill.right - home.right > home.left - pill.left + 20,
        `the name at "${at}" unrolls to the right`,
      );
    near(name.face.left, home.left, `the face at "${at}", left`, 6);
    await page.waitForSelector(CARD);
    await still(page);
    const card = await inWindow(page, `the card at "${at}"`);
    const grown = await box(face);
    assert.ok(
      await face.evaluate((el) => el.closest('[data-mode="card"]') !== null),
      `the face at "${at}" is in the card`,
    );
    within(grown, card, `the face at "${at}", in the card`);
    near(grown.width, 48, `the face at "${at}", in the card`);
    if (left) near(grown.right, home.right, `the face at "${at}", right`, 12);
    if (up) {
      assert.ok(
        home.top - card.top > card.bottom - home.bottom + 20,
        `the card at "${at}" opens upward`,
      );
      near(grown.bottom, home.bottom, `the face at "${at}", bottom`, 12);
    } else
      near(
        grown.top,
        home.top,
        `the face at "${at}" slipped from its corner beside the two lines of text, top`,
      );
    await shot(page, `edge-${at}-card-${theme}`);
    await page.mouse.move(600, 300);
    await page.waitForSelector(POP, { state: "detached" });
  }
  await finish();

  // A touch page in headless Chromium: taps and a phone's width, not a real phone.
  const phone = await open({ theme, viewport: PHONE, touch: true });
  assert.equal(
    await phone.page.evaluate(() => window.innerWidth),
    PHONE.width,
    "the page is as wide as the phone",
  );
  for (const at of ["bottom", "corner", "right", "actions"]) {
    await phone.page.tap(button(at));
    await phone.page.waitForSelector(CARD);
    await still(phone.page);
    await inWindow(phone.page, `the card at "${at}" on a phone`);
    await shot(phone.page, `phone-${at}-${theme}`);
    await phone.page.keyboard.press("Escape");
    await phone.page.waitForSelector(POP, { state: "detached" });
  }
  await phone.finish();
}

async function oneCard(theme) {
  const { page, requests, finish } = await open({ theme });
  await page.evaluate((selector) => {
    window.most665 = 0;
    new MutationObserver(() => {
      const now = document.querySelectorAll(selector).length;
      window.most665 = Math.max(window.most665, now);
    }).observe(document.body, { childList: true, subtree: true });
  }, POP);
  const asked = requests.length;
  const faces = page.locator(button("many"));
  assert.equal(await faces.count(), 60);
  const hoverFace = async (n) => {
    await faces.nth(n).hover();
    await page.waitForFunction(
      ([selector, name]) =>
        document.querySelector(selector)?.textContent.includes(name),
      [POP, `Person ${n}`],
    );
  };
  for (const n of [7, 21, 0]) {
    await hoverFace(n);
    if (n === 0) break;
    await page.mouse.move(900, 300);
    await page.waitForSelector(POP, { state: "detached" });
  }
  // Straight from one to another: three rows down, clear of the first one's name and card.
  await hoverFace(40);
  await page.waitForSelector(CARD);
  assert.equal(await page.evaluate(() => window.most665), 1, "never two");
  assert.deepEqual(requests.slice(asked), []);
  await finish();

  const quiet = await open({ theme, reducedMotion: "reduce" });
  await quiet.page.hover(button("actions"));
  await quiet.page.waitForSelector(CARD);
  // Not by what runs: the token stylesheet cuts every animation to nothing here anyway.
  assert.deepEqual(
    await motion(quiet.page),
    { morph: false, pop: "none", face: "none" },
    "reduced motion: nothing moves",
  );
  await quiet.finish();
}

async function movedAway(theme) {
  const { page, finish } = await open({ theme });
  // A click puts the keyboard in the card, so a pointer that leaves does not close it.
  const openIt = async () => {
    await page.click(button("scroll"));
    await page.waitForSelector(CARD);
    await still(page);
    await page.waitForTimeout(300);
    assert.equal(await focused(page), "Reply");
  };
  await openIt();
  await page.locator("[data-scroll]").evaluate((el) => {
    el.scrollTop = 16;
  });
  await page.waitForSelector(POP, { state: "detached" });
  assert.equal(await focused(page), "face scroll", "scrolled away");

  await page.mouse.move(900, 300);
  await openIt();
  await page.setViewportSize({ width: 1200, height: 780 });
  await page.waitForSelector(POP, { state: "detached" });
  assert.equal(await focused(page), "face scroll", "the window was resized");
  await finish();
}

try {
  await server.listen();
  browser = await chromium.launch();
  for (const theme of ["light", "dark"]) {
    await check(`(a) the same face grows in place, ${theme}`, () =>
      sameFace(theme),
    );
    await check(`(b) the keyboard goes in and comes back, ${theme}`, () =>
      byKeyboard(theme),
    );
    await check(`(c) a card in an open dialog, ${theme}`, () =>
      inDialog(theme),
    );
    await check(`(d) at the window's edges, ${theme}`, () => atTheEdges(theme));
    await check(`(e) many faces, one card; reduced motion, ${theme}`, () =>
      oneCard(theme),
    );
    await check(`(f) it closes when its face moves away, ${theme}`, () =>
      movedAway(theme),
    );
  }
} finally {
  await browser?.close();
  await server.close();
}
if (only) console.log(`${skipped} of ${ran + skipped} checks skipped`);
if (ran === 0) throw new Error("ATLAS_PERSON_CARD_ONLY matched no check.");
process.exitCode = failed ? 1 : 0;
