/** Two presentations of one story in one browser must remain independent. */
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const SESSION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const parameters = (page) =>
  new URLSearchParams(new URL(page.url()).hash.split("&").slice(1).join("&"));
const sessionId = (page) => parameters(page).get("session");
const presenter = (page) => page.locator('[data-slot="presenter-view"]');
const audience = (page) => page.locator('[data-slot="audience-window"]');
const control = (page, action) =>
  page.locator(`[data-present-control="${action}"]`);
const pointer = (page) =>
  page.locator('[data-slot="story-pointer"][data-active="true"]');

export async function runStorySessionIsolationWalk(
  origin,
  { admin },
  { api, check, shot, personalRootId },
) {
  const waitingTitle = "Session isolation waiting screen";
  const source = readFileSync(
    new URL(
      "../../../tests/fixtures/stories/concept-data-to-decisions.md",
      import.meta.url,
    ),
    "utf8",
  )
    .replace(
      "story:\n",
      `waitingScreen:\n  source: |\n    --- {#s-waiting layout=cover}\n    # ${waitingTitle}\nstory:\n`,
    )
    .replace(
      "Decisions wait for answers. Answers wait for data.",
      "Decisions wait for answers. Answers wait for data.\n\n- First reveal. {.fragment}\n- Second reveal. {.fragment}",
    );
  expect(source).toContain("Second reveal. {.fragment}");
  expect(source).toContain("waitingScreen:");
  const created = await api(admin, "POST", "/api/v1/stories", {
    folderId: await personalRootId(admin),
    title: `Independent presentation sessions ${Date.now()}`,
    yaml: source,
  });
  expect(created.status).toBe(201);
  const id = created.body.id;
  const head = await api(admin, "GET", `/api/v1/documents/${id}`);
  const revision = head.body.headRevisionId;
  const original = await api(
    admin,
    "GET",
    `/api/v1/documents/${id}/revisions/${revision}`,
  );
  const context = admin.context();
  const pages = new Set();
  const errors = [],
    writes = [];
  const track = (page) => {
    pages.add(page);
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const request = (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path === `/api/v1/documents/${id}/visit`)
      return;
    if (request.method() !== "GET" && path.startsWith("/api/v1/"))
      writes.push(`${request.method()} ${path}`);
  };
  context.on("request", request);
  const newPage = async () => {
    const page = track(await context.newPage());
    await page.setViewportSize({ width: 1440, height: 1000 });
    return page;
  };
  const launch = async () => {
    const page = await newPage();
    await page.goto(`${origin}/#story/${id}&view=revision-live`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('[data-slot="explore-opening"]')).toBeVisible({
      timeout: 60000,
    });
    await page
      .locator('[data-story-action="present"]')
      .filter({ visible: true })
      .click();
    await expect(presenter(page)).toBeVisible({ timeout: 60000 });
    return page;
  };
  const openAudience = async (page) => {
    const opened = context.waitForEvent("page", { timeout: 30000 });
    await control(page, "open-audience").click();
    const result = track(await opened);
    await result.setViewportSize({ width: 1000, height: 800 });
    await expect(audience(result)).toBeVisible({ timeout: 60000 });
    expect(await result.evaluate(() => window.opener)).toBeNull();
    return result;
  };
  const pair = async (p, a, scene, beat, blank = false) => {
    for (const view of [presenter(p), audience(a)]) {
      await expect(view).toHaveAttribute("data-scene", scene, {
        timeout: 15000,
      });
      await expect(view).toHaveAttribute("data-beat", String(beat));
    }
    await expect
      .poll(() => new URL(p.url()).hash.split("&")[0])
      .toBe(`#story/${id}/${scene}${beat ? `/${beat}` : ""}`);
    if (blank) {
      await expect(audience(a)).toHaveAttribute("data-blank", "");
      const waiting = a.locator('[data-slot="audience-blank"]');
      await expect(waiting).toHaveAttribute("data-waiting-state", "designed", {
        timeout: 30000,
      });
      await expect(
        waiting.getByText(waitingTitle, { exact: true }),
      ).toBeVisible();
      expect(
        await a
          .locator('[data-slot="audience-stage-host"]')
          .evaluate((element) => element.hidden),
      ).toBe(true);
    } else {
      await expect(audience(a)).not.toHaveAttribute("data-blank");
      await expect(a.locator('[data-slot="audience-blank"]')).toHaveCount(0);
    }
    await expect(audience(a)).not.toHaveAttribute("data-ended");
  };
  const right = async (page) => {
    await page.bringToFront();
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ArrowRight");
  };
  try {
    const p1 = await launch();
    await expect(
      p1.locator('[data-slot="present-stage"] [data-fragment="true"]'),
    ).toHaveCount(2);
    let a1 = await openAudience(p1);
    const p2 = await launch();
    const a2 = await openAudience(p2);
    // Exercise existing behavior first: the old story-wide channel displaces P1 here.
    await control(p1, "continue").click();
    await pair(p1, a1, "s-open", 1);
    await pair(p2, a2, "s-open", 0);
    await control(p1, "continue").click();
    await pair(p1, a1, "s-open", 2);
    await right(a2);
    await pair(p2, a2, "s-open", 1);
    await pair(p1, a1, "s-open", 2);
    await control(p2, "continue").click();
    await pair(p2, a2, "s-open", 2);
    await right(a1);
    await pair(p1, a1, "s-overview", 0);
    await pair(p2, a2, "s-open", 2);
    check(
      "Two presenters of one story keep independent navigation and beats; audience keys control only their paired presenter",
      true,
    );

    const firstId = sessionId(p1),
      secondId = sessionId(p2);
    expect(firstId).toMatch(SESSION_ID);
    expect(secondId).toMatch(SESSION_ID);
    expect(firstId).not.toBe(secondId);
    expect(sessionId(a1)).toBe(firstId);
    expect(sessionId(a2)).toBe(secondId);
    for (const page of [p1, a1, p2, a2]) {
      expect(parameters(page).get("view")).toBe("revision-live");
      expect(parameters(page).get("revision")).toBe(revision);
    }
    check(
      "Each real launch owns a distinct session ID shared only with its audience and exact viewed revision",
      true,
    );

    for (const [p, a, otherP, otherA] of [
      [p1, a1, p2, a2],
      [p2, a2, p1, a1],
    ]) {
      const slide = p.locator(
        '[data-story-stage]:not([hidden]):not([data-stage-layer="leave"]):not([inert]) [aria-roledescription="slide"]',
      );
      await expect(slide).toBeVisible();
      await p.bringToFront();
      await slide.evaluate(async (element) => {
        await Promise.all(
          element.getAnimations().map((animation) => animation.finished),
        );
      });
      const box = await slide.boundingBox();
      expect(box).not.toBeNull();
      await p.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.65);
      await p.mouse.down({ button: "right" });
      try {
        await expect(pointer(p)).toHaveCount(1);
        await expect(pointer(a)).toHaveCount(1);
        await expect(pointer(otherP)).toHaveCount(0);
        await expect(pointer(otherA)).toHaveCount(0);
      } finally {
        await p.mouse.up({ button: "right" });
      }
      await expect(pointer(a)).toHaveCount(0);
    }
    check(
      "Pointer gestures appear only in the matching presenter and audience pair",
      true,
    );

    await control(p1, "blank").click();
    await pair(p1, a1, "s-overview", 0, true);
    await pair(p2, a2, "s-open", 2);
    await control(p1, "continue").click();
    await pair(p1, a1, "s-value", 0, true);
    await pair(p2, a2, "s-open", 2);
    await control(p1, "back").click();
    await pair(p1, a1, "s-overview", 0, true);
    await pair(p2, a2, "s-open", 2);
    await shot(a1, "story-session-isolation-waiting-audience-one");
    await shot(a2, "story-session-isolation-active-audience-two");
    check(
      "An authored waiting screen covers one audience during private navigation while the other presentation stays visible",
      true,
    );
    await a1.reload({ waitUntil: "domcontentloaded" });
    await pair(p1, a1, "s-overview", 0, true);
    await p1.reload({ waitUntil: "domcontentloaded" });
    await pair(p1, a1, "s-overview", 0, true);
    expect(sessionId(p1)).toBe(firstId);
    expect(sessionId(a1)).toBe(firstId);
    expect(parameters(p1).get("revision")).toBe(revision);
    await pair(p2, a2, "s-open", 2);
    check(
      "Reloading an audience and its presenter retains pairing, version, scene and blank state without touching the other pair",
      true,
    );
    await control(p1, "blank").click();
    await right(a1);
    await pair(p1, a1, "s-value", 0);
    await pair(p2, a2, "s-open", 2);

    await a1.close();
    a1 = await openAudience(p1);
    expect(sessionId(a1)).toBe(firstId);
    await pair(p1, a1, "s-value", 0);
    await pair(p2, a2, "s-open", 2);
    check(
      "Reopening the audience reconnects to its existing presentation only",
      true,
    );
    await control(p2, "blank").click();
    await pair(p2, a2, "s-open", 2, true);
    await pair(p1, a1, "s-value", 0);
    await control(p2, "blank").click();
    await pair(p2, a2, "s-open", 2);

    const copied = await newPage();
    await copied.goto(p1.url(), { waitUntil: "domcontentloaded" });
    await expect(presenter(copied)).toBeVisible({ timeout: 60000 });
    expect(sessionId(copied)).toMatch(SESSION_ID);
    expect(sessionId(copied)).not.toBe(firstId);
    expect(sessionId(copied)).not.toBe(secondId);
    await control(copied, "continue").click();
    await expect(presenter(copied)).toHaveAttribute("data-scene", "s-demo");
    await pair(p1, a1, "s-value", 0);
    await pair(p2, a2, "s-open", 2);
    await copied.close();
    check(
      "A copied presenter URL creates an independent session and cannot silently take over either live pair",
      true,
    );

    const fresh = [];
    for (let n = 0; n < 2; n++) {
      const direct = await newPage();
      await direct.goto(
        `${origin}/#story/${id}/s-next&present&view=revision-live`,
        { waitUntil: "domcontentloaded" },
      );
      await expect(presenter(direct)).toHaveAttribute("data-scene", "s-next", {
        timeout: 60000,
      });
      expect(sessionId(direct)).toMatch(SESSION_ID);
      fresh.push(sessionId(direct));
      await pair(p1, a1, "s-value", 0);
      await pair(p2, a2, "s-open", 2);
      await direct.close();
    }
    expect(new Set([firstId, secondId, ...fresh]).size).toBe(4);
    check(
      "Repeated bare direct presentation links receive fresh session IDs without displacing existing sessions",
      true,
    );

    for (const suffix of ["", "&session=malformed"]) {
      const invalid = await newPage();
      await invalid.goto(
        `${origin}/#story/${id}&present=audience&view=revision-live&revision=${revision}${suffix}`,
        { waitUntil: "domcontentloaded" },
      );
      await expect(
        invalid.locator('[data-slot="audience-session-unavailable"]'),
      ).toContainText("Presentation session unavailable", { timeout: 60000 });
      await expect(audience(invalid)).toHaveCount(0);
      await pair(p1, a1, "s-value", 0);
      await pair(p2, a2, "s-open", 2);
      await invalid.close();
    }
    check(
      "Audience links with a missing or malformed session ID fail safely without joining a live presentation",
      true,
    );

    const rehearsal = await newPage();
    await rehearsal.goto(
      `${origin}/#story/${id}/s-open&rehearse&view=revision-live`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(presenter(rehearsal)).toBeVisible({ timeout: 60000 });
    await expect(
      rehearsal.locator('[data-slot="story-page"][data-story-ready="true"]'),
    ).toBeVisible({ timeout: 60000 });
    await expect(
      rehearsal.locator('[data-slot="present-stage"] [data-fragment="true"]'),
    ).toHaveCount(2);
    await expect(control(rehearsal, "open-audience")).toHaveCount(0);
    await control(rehearsal, "continue").click();
    await expect(presenter(rehearsal)).toHaveAttribute("data-scene", "s-open");
    await expect(presenter(rehearsal)).toHaveAttribute("data-beat", "1");
    await pair(p1, a1, "s-value", 0);
    await pair(p2, a2, "s-open", 2);
    await rehearsal.close();
    check(
      "Rehearsal remains local and cannot displace either live presentation",
      true,
    );

    for (const [page, label] of [
      [p1, "presenter-one"],
      [a1, "audience-one"],
      [p2, "presenter-two"],
      [a2, "audience-two"],
    ])
      await shot(page, `story-session-isolation-${label}`);
    await control(p1, "end").click();
    await expect(a1.locator('[data-slot="audience-ending"]')).toBeVisible();
    await pair(p2, a2, "s-open", 2);
    await control(p2, "continue").click();
    await pair(p2, a2, "s-overview", 0);
    await expect(a1.locator('[data-slot="audience-ending"]')).toBeVisible();
    await control(p2, "end").click();
    await expect(a2.locator('[data-slot="audience-ending"]')).toBeVisible();
    check(
      "Ending one presentation ends only its audience; the other pair continues and ends independently",
      true,
    );

    const after = await api(admin, "GET", `/api/v1/documents/${id}`);
    expect(after.body.headRevisionId).toBe(revision);
    const unchanged = await api(
      admin,
      "GET",
      `/api/v1/documents/${id}/revisions/${revision}`,
    );
    expect(unchanged.body.yaml).toBe(original.body.yaml);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
    check(
      "Isolated presentation sessions never write story content or change its source revision",
      true,
    );
  } finally {
    context.off("request", request);
    await Promise.all(
      [...pages].filter((page) => !page.isClosed()).map((page) => page.close()),
    );
  }
}
