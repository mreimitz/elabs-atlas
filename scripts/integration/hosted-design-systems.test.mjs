import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import {
  requestCost,
  withRequestCost,
} from "../../server/managed/request-cost.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { createDesignDefaultServices } from "../../server/managed/design-default-services.mjs";
import { clearDesignResolutionCache } from "../../server/managed/design-resolution.mjs";
import { parseDesignMd } from "../../server/managed/design-md.mjs";
import { packageWorld } from "./design-packages-fixture.mjs";
import { mcpFacade } from "./mcp-facade-fixture.mjs";
import { hidingStore } from "./per-item-store.mjs";
import { assertError } from "./template-versions-fixture.mjs";

/**
 * DG-603 slice (a): the design system reads `GET /api/v1/design-systems` and
 * `GET /api/v1/design-systems/{system}` over HTTP on PostgreSQL, on `packageWorld` after the
 * backfill made the corporate package (Design › Themes, 1.0.0). Owner reads the Brand folder,
 * Stranger only their Hidden folder, Nick nothing but what everyone signed in reads. A package
 * appears only to whoever may read its current publication; anyone else gets the same 404 as an
 * unknown ID. `base` is readable by everyone signed in. Usage counts only content the caller
 * may read, and under a small read budget the set reads count as the per-document reads do.
 * The MCP `design` read with part overview answers the route's body for the same person.
 *
 * DG-623: the Slides part names, per layout, the slides and stories the caller may read that use
 * it (a story naming no design counts under the tenant's default story design), and the Documents
 * part the documents drawn with each document design; MCP parts slides and documents answer the
 * route's parts.
 *
 * Run: node scripts/test-managed-db.mjs --suite hosted-design-systems
 */
const HEX = /^#[0-9a-f]{6}$/;
/** DG-604: every role row of a Colours part, across its families and groups. */
const colourRows = (part) =>
  part.families.flatMap((family) =>
    family.groups.flatMap((group) => group.rows),
  );
const names = (people) => people.map((p) => p.displayName).sort();

test("DG-603 design systems over HTTP and MCP on PostgreSQL", async (t) => {
  const d = await packageWorld(t);
  const { w, nick, ids } = d;
  await d.backfill();
  const { design } = mcpFacade(w, {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const ok = (response) => {
    assert.equal(response.status, 200, response.body);
    assert.equal(response.headers["cache-control"], "no-store");
    return response.json;
  };
  const list = async (who) => ok(await w.get(who, "/api/v1/design-systems"));
  const detail = async (who, id) =>
    ok(await w.get(who, `/api/v1/design-systems/${id}`));
  const packageId = (await d.packageRecord()).id;

  // One readable piece of content following the package: a story the Owner published in
  // Brand. One the Owner may not read: the Stranger's story in Hidden, never proposed.
  const readable = await d.story("Readable story");
  const hidden = await w.presentation(
    w.stranger,
    w.hidden.id,
    "Hidden story",
    d.storyText("Hidden story"),
  );

  await t.test("the list: the package and base, official first", async () => {
    const { systems } = await list(w.owner);
    // Both are official; the default comes first, then the label (Base before Corporate).
    const corporate = systems.find((s) => s.id === packageId);
    assert.deepEqual(
      systems.map((s) => s.id),
      corporate?.isDefault ? [packageId, "base"] : ["base", packageId],
    );
    const [summary] = systems.filter((s) => s.id === packageId);
    assert.equal(summary.name, "corporate");
    assert.equal(summary.version, "1.0.0");
    assert.equal(summary.official, true);
    assert.equal("members" in summary, false, "a summary has no members");
    const base = systems.find((s) => s.id === "base");
    assert.deepEqual(
      [base.name, base.version, base.publicationId, base.official, base.lives],
      [
        "base",
        null,
        null,
        true,
        { area: "built-in", folderId: null, path: [] },
      ],
    );
    assert.deepEqual(base.owners, []);
    assert.equal(base.lastPublished, null);
    // Nick reads the Design area as everyone signed in does.
    assert.deepEqual(
      (await list(nick)).systems.map((s) => s.id).sort(),
      [packageId, "base"].sort(),
    );
    // DG-619: view=names answers the same systems in the same order, by name only.
    for (const who of [w.owner, nick]) {
      const full = (await list(who)).systems;
      const names = ok(
        await w.get(who, "/api/v1/design-systems?view=names"),
      ).systems;
      assert.deepEqual(
        names,
        full.map(({ id, name, label, official, isDefault }) => ({
          id,
          name,
          label,
          official,
          isDefault,
        })),
      );
    }
    assert.equal(
      (await w.get(w.owner, "/api/v1/design-systems?view=cards")).status,
      400,
    );
  });

  await t.test("the overview of the seeded package", async () => {
    const body = await detail(w.owner, packageId);
    const record = await w.record(packageId);
    assert.equal(body.id, packageId);
    assert.equal(body.publicationId, record.publicationId);

    // Members: the package version's designs, theme first.
    assert.equal(body.members.length, 5);
    assert.equal(body.members[0].kind, "theme");
    assert.equal(body.members[0].documentId, ids.theme);
    assert.deepEqual(
      body.members.map((m) => m.documentId).sort(),
      [ids.theme, ids.house, ids.notes, ids.whitepaper, ids.brief].sort(),
    );
    assert.deepEqual(body.counts, {
      slideLayouts: body.counts.slideLayouts,
      documentDesigns: 2,
      storyDesigns: 2,
    });
    assert.ok(body.counts.slideLayouts > 0, "the story designs have layouts");

    // Colours in both modes, resolved (DG-604: the Colours part, rows by family and group).
    const rows = colourRows(body.colours);
    assert.ok(rows.length > 0);
    for (const row of rows) {
      assert.equal(typeof row.light, "object", row.role);
      assert.equal(typeof row.dark, "object", row.role);
    }
    assert.ok(
      rows.some(
        (row) =>
          HEX.test(row.light?.hex ?? "") && HEX.test(row.dark?.hex ?? ""),
      ),
    );
    // Every contrast pair once per scheme.
    assert.ok(body.contrast.length > 0);
    const pairs = new Map();
    for (const row of body.contrast) {
      const key = `${row.role}|${row.on}`;
      pairs.set(key, [...(pairs.get(key) ?? []), row.scheme]);
    }
    for (const [key, schemes] of pairs)
      assert.deepEqual(schemes.sort(), ["dark", "light"], key);
    // Health has the contrast item, ok or warning.
    const contrastItem = body.health.find((item) => item.id === "contrast");
    assert.ok(contrastItem, JSON.stringify(body.health));
    assert.ok(["ok", "warning"].includes(contrastItem.status));

    // Where it lives: the real folder chain of Design › Themes.
    const { rows: chain } = await w.db.query(
      "WITH RECURSIVE up(id,parent_id,name,slot,depth) AS (SELECT f.id,f.parent_id,f.name,f.slot,0 FROM folders f JOIN documents d ON d.folder_id=f.id WHERE d.id=$1 UNION ALL SELECT f.id,f.parent_id,f.name,f.slot,up.depth+1 FROM folders f JOIN up ON f.id=up.parent_id) SELECT id,name,slot FROM up ORDER BY depth DESC",
      [packageId],
    );
    assert.deepEqual(
      chain.map((f) => f.slot),
      ["design-root", "design-themes"],
    );
    assert.deepEqual(body.lives, {
      area: "design",
      folderId: d.sections["design-themes"].id,
      path: chain.map((f) => f.name),
    });
    // Owners: the named design owners of Design › Themes, as the Design area's viewer names
    // them: Paula and Theo. Erin owns the section too, through the administrator's provisioned
    // grant, which names nobody (policy.mjs, designOwners).
    const areaPage = await w.get(w.owner, "/api/v1/design-area");
    assert.equal(areaPage.status, 200, areaPage.body);
    const area = areaPage.json;
    const byId = (people) =>
      [...people].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    assert.deepEqual(names(body.owners), ["Paula", "Theo"]);
    assert.deepEqual(
      byId(body.owners),
      byId(
        area.viewer.sections.find(
          (s) => s.folderId === d.sections["design-themes"].id,
        ).owners,
      ),
    );
    for (const person of body.owners)
      assert.deepEqual(Object.keys(person).sort(), ["displayName", "id"]);
    // The current publication's publisher and time.
    const { rows: published } = await w.db.query(
      "SELECT s.id,s.display_name,p.created_at FROM publications p JOIN subjects s ON s.id=p.approver_id WHERE p.id=$1",
      [record.publicationId],
    );
    assert.deepEqual(body.lastPublished, {
      by: { id: published[0].id, displayName: published[0].display_name },
      at: published[0].created_at.toISOString(),
    });

    // The default flag agrees with the Design area's defaults for the same reader.
    assert.equal(body.isDefault, area.defaults.theme === ids.theme);

    // The list's summary is this overview's summary part.
    const summary = (await list(w.owner)).systems.find(
      (s) => s.id === packageId,
    );
    for (const [key, value] of Object.entries(summary))
      if (key !== "usage") assert.deepEqual(body[key], value, key);
    // DG-611-c: the summary's usage carries `chosen` beside `total` (DesignSystemSummary).
    assert.deepEqual(summary.usage, {
      total: body.usage.total,
      chosen: body.usage.chosen,
    });
  });

  await t.test("usage counts only content the caller may read", async () => {
    const owner = await detail(w.owner, packageId);
    const stranger = await detail(w.stranger, packageId);
    const nobody = await detail(nick, packageId);
    assert.equal(owner.usage.total, 1, JSON.stringify(owner.usage));
    assert.deepEqual(owner.usage.byKind, [{ kind: "story", count: 1 }]);
    assert.deepEqual(owner.usage.byVersion, [
      { version: "1.0.0", count: 1, current: true },
    ]);
    assert.equal(stranger.usage.total, 1, JSON.stringify(stranger.usage));
    assert.equal(nobody.usage.total, 0, JSON.stringify(nobody.usage));
    assert.deepEqual(nobody.usage.byVersion, [
      { version: "1.0.0", count: 0, current: true },
    ]);
    // The summaries count the same.
    const total = async (who) =>
      (await list(who)).systems.find((s) => s.id === packageId).usage.total;
    assert.deepEqual(
      [await total(w.owner), await total(w.stranger), await total(nick)],
      [1, 1, 0],
    );
  });

  // DG-625: the page draws from `view=without-usage`, then asks for the counts.
  await t.test("view=without-usage answers the system uncounted", async () => {
    const aboutUse = ["adoption", "usage-partial"];
    /** A body with every field that depends on content emptied. */
    const uncounted = (body) => {
      const copy = structuredClone(body);
      copy.usage = null;
      for (const row of colourRows(copy.colours)) row.usedBy.count = null;
      for (const group of copy.artwork.kinds)
        for (const piece of group.pieces) piece.usage = null;
      for (const design of copy.slides.designs)
        for (const layout of design.layouts) {
          layout.usage = null;
          layout.stories = null;
        }
      for (const design of copy.documents.designs)
        design.usage = { documents: null, assets: [] };
      copy.health = copy.health.filter((i) => !aboutUse.includes(i.id));
      return copy;
    };
    for (const who of [w.owner, nick])
      for (const id of [packageId, "base"]) {
        const plain = await detail(who, `${id}?view=without-usage`);
        assert.equal(plain.usage, null, id);
        assert.deepEqual(plain, uncounted(plain), `${id} holds no count`);
        assert.deepEqual(plain, uncounted(await detail(who, id)), id);
      }
    // Refused alike: an unknown system, and a view nobody defined.
    for (const query of ["", "?view=without-usage"])
      assert.equal(
        (await w.get(nick, `/api/v1/design-systems/${randomUUID()}${query}`))
          .status,
        404,
      );
    assert.equal(
      (await w.get(w.owner, `/api/v1/design-systems/${packageId}?view=names`))
        .status,
      400,
    );
    const reads = createManagedReadServices({
      store: w.store,
      tenantId,
      clock: Date.now,
      administratorEvidence: w.administratorEvidence,
    });
    await assert.rejects(
      reads.designSystem({
        actor: w.owner.actor,
        system: packageId,
        view: "names",
      }),
      { code: "invalid-input" },
    );
  });

  await t.test(
    "under a small read budget usage counts as the per-document reads do",
    async () => {
      // DG-603 timing: the design system reads enter the packages and the following documents
      // as one set read first (designSetReads). Locked here: under a request read budget
      // smaller than that set, the answer (counts, `usage-partial`, or the refusal) is the one
      // the per-document reads give, with the set reads hidden (hidingStore).
      for (const title of [
        "Budget story 1",
        "Budget story 2",
        "Budget story 3",
      ])
        await d.story(title);
      for (const title of ["Hidden budget story 1", "Hidden budget story 2"])
        await w.presentation(
          w.stranger,
          w.hidden.id,
          title,
          d.storyText(title),
        );
      // The Owner reads four of the seven following stories: the Brand ones.
      const readable = 4;
      // One counter lowered to `amount`, every other one at its full budget.
      const budgetWith = (counter, amount) =>
        counter
          ? { ...FACTS_READ_BUDGET, [counter]: amount }
          : FACTS_READ_BUDGET;
      const services = (budget, perDocument) =>
        createManagedReadServices({
          store: perDocument
            ? hidingStore(w.store, [
                "documents.prefetchRecords",
                "folders.prefetchTree",
              ])
            : w.store,
          tenantId,
          clock: Date.now,
          administratorEvidence: w.administratorEvidence,
          readBudget: budget,
        });
      const outcome = async (read) => {
        try {
          return { value: await read() };
        } catch (error) {
          if (!error?.code) throw error;
          return { error: error.code };
        }
      };
      const overview = (budget, perDocument) =>
        outcome(async () => {
          const body = await services(budget, perDocument).designSystem({
            actor: w.owner.actor,
            system: packageId,
          });
          return {
            usage: body.usage,
            partial: body.health.some((i) => i.id === "usage-partial"),
          };
        });
      const listed = (budget, perDocument) =>
        outcome(
          async () =>
            (
              await services(budget, perDocument).designSystems({
                actor: w.owner.actor,
              })
            ).systems.find((s) => s.id === packageId)?.usage ?? null,
        );
      // The set reads answer what the per-document reads answer, overview and list.
      const same = async (counter, amount) => {
        const budget = budgetWith(counter, amount);
        const label = `${counter ?? "full budget"} ${amount ?? ""}`;
        const one = await overview(budget, true);
        assert.deepEqual(await overview(budget, false), one, label);
        assert.deepEqual(
          await listed(budget, false),
          await listed(budget, true),
          label,
        );
        return one;
      };
      const complete = (o) => o.value?.partial === false;

      // The full budget counts every readable story, in both reads.
      const full = await same(null);
      assert.equal(full.value?.usage.total, readable, JSON.stringify(full));
      assert.equal(full.value.partial, false);

      const partway = [];
      for (const counter of [
        "nodes",
        "edges",
        "rawBytes",
        "catalogMetadataBytes",
        "metadataBytes",
        "assetBytes",
      ]) {
        // The smallest amount of this counter at which the per-document reads count all.
        let low = -1,
          high = FACTS_READ_BUDGET[counter];
        while (high - low > 1) {
          const mid = Math.floor((low + high) / 2);
          if (complete(await overview(budgetWith(counter, mid), true)))
            high = mid;
          else low = mid;
        }
        assert.ok(complete(await same(counter, high)), `${counter} ${high}`);
        if (low < 0) continue; // this read charges nothing to the counter
        // One below it the per-document reads stop partway (usage-partial) or refuse.
        const below = await same(counter, low);
        if (below.value?.partial) partway.push(below.value.usage.total);
        // Further below, down to nothing, the two reads still answer the same.
        for (const share of [0.9, 0.5, 0.1, 0])
          await same(counter, Math.floor(low * share));
      }
      // At least one counter ends the count partway: some readable stories, not all.
      assert.ok(
        partway.some((total) => total > 0 && total < readable),
        JSON.stringify(partway),
      );
    },
  );

  await t.test("base, unknown IDs and malformed IDs", async () => {
    const base = await detail(nick, "base");
    assert.equal(base.id, "base");
    assert.deepEqual(base.members, []);
    assert.ok(colourRows(base.colours).length > 0);
    assert.ok(base.health.some((item) => item.id === "contrast"));
    assertError(
      await w.get(nick, `/api/v1/design-systems/${randomUUID()}`),
      404,
      "not-found",
    );
    // A design that is not a package is no design system.
    assertError(
      await w.get(nick, `/api/v1/design-systems/${ids.theme}`),
      404,
      "not-found",
    );
    assertError(
      await w.get(nick, "/api/v1/design-systems/themes"),
      400,
      "invalid-request",
    );
  });

  await t.test("MCP read part overview answers the route's body", async () => {
    // DG-610: the off-brand list is not in the tool's answer yet.
    const told = async (who, id) => {
      const body = await detail(who, id);
      assert.ok(body.usage.offBrand);
      delete body.usage.offBrand;
      return body;
    };
    for (const who of [w.owner, nick]) {
      const one = await design(who, {
        verb: "read",
        part: "overview",
        documentId: packageId,
      });
      assert.equal(one.ok, true, JSON.stringify(one.value));
      const { verb, ...overview } = one.value;
      assert.equal(verb, "read");
      assert.deepEqual(overview, await told(who, packageId));
      const all = await design(who, { verb: "read", part: "overview" });
      assert.equal(all.ok, true, JSON.stringify(all.value));
      const { verb: listVerb, ...systems } = all.value;
      assert.equal(listVerb, "read");
      assert.deepEqual(systems, await list(who));
    }
    const base = await design(nick, {
      verb: "read",
      part: "overview",
      documentId: "base",
    });
    assert.equal(base.ok, true, JSON.stringify(base.value));
    const { verb: _verb, ...baseBody } = base.value;
    assert.deepEqual(baseBody, await told(nick, "base"));
    const unknown = await design(nick, {
      verb: "read",
      part: "overview",
      documentId: randomUUID(),
    });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.value.code, "not-found");
  });

  // DG-607: the same read written as DESIGN.md, over HTTP and as MCP read part design-md.
  const exportOf = (who, id, query = "?format=design-md") =>
    w.get(who, `/api/v1/design-systems/${id}/export${query}`);

  await t.test(
    "DG-607 the DESIGN.md export: the read's file, a download, one format",
    async () => {
      for (const who of [w.owner, nick]) {
        const response = await exportOf(who, packageId);
        assert.equal(response.status, 200, response.body);
        assert.equal(
          response.headers["content-type"],
          "text/markdown; charset=utf-8",
        );
        assert.equal(response.headers["cache-control"], "no-store");
        assert.equal(response.headers["x-content-type-options"], "nosniff");
        assert.equal(
          response.headers["content-disposition"],
          "attachment; filename=\"DESIGN.md\"; filename*=UTF-8''DESIGN.md",
        );
        assert.equal(
          response.headers["content-security-policy"],
          "default-src 'none'; sandbox",
        );
        assert.equal(
          Number(response.headers["content-length"]),
          response.bytes.length,
        );
        assert.ok(response.headers["x-request-id"]);
        const body = await detail(who, packageId);
        const parsed = parseDesignMd(response.body);
        assert.deepEqual(parsed.problems, []);
        assert.equal(parsed.name, body.label);
        assert.equal(parsed.packageName, "corporate");
        assert.equal(parsed.version, "1.0.0");
        assert.ok(parsed.colours.length > 0);
        assert.ok(
          parsed.colours.every((c) => c.light === null || HEX.test(c.light)),
        );
        // The type and rules sections are written from the real read too, not only colours.
        assert.ok(parsed.type.length > 0, "corporate's typefaces are written");
        const families = new Set(
          body.type.families.map((family) => family.family),
        );
        assert.ok(
          parsed.type.every((row) => families.has(row.family)),
          JSON.stringify(parsed.type),
        );
        assert.ok(parsed.rules.length > 0, "corporate's rules are written");
        assert.ok(
          parsed.rules.some((rule) => rule.startsWith("Minimum contrast")),
          parsed.rules.join("\n"),
        );
        // MCP read part design-md answers the same text.
        const mcp = await design(who, {
          verb: "read",
          part: "design-md",
          documentId: packageId,
        });
        assert.equal(mcp.ok, true, JSON.stringify(mcp.value));
        assert.equal(mcp.value.text, response.body);
        const usage = await design(who, {
          verb: "read",
          part: "usage",
          documentId: packageId,
        });
        assert.equal(usage.ok, true, JSON.stringify(usage.value));
        // DG-610: the off-brand list is not in the tool's answer yet.
        const { offBrand, ...counted } = body.usage;
        assert.ok(offBrand);
        assert.deepEqual(usage.value.usage, counted);
        assert.deepEqual(usage.value.health, body.health);
      }
      const base = await exportOf(nick, "base");
      assert.equal(base.status, 200, base.body);
      assert.equal(parseDesignMd(base.body).packageName, "base");
      assertError(await exportOf(nick, randomUUID()), 404, "not-found");
      assertError(await exportOf(nick, ids.theme), 404, "not-found");
      assertError(await exportOf(nick, "themes"), 400, "invalid-request");
      for (const query of [
        "",
        "?format=json",
        "?format=design-md&format=design-md",
      ])
        assertError(
          await exportOf(nick, packageId, query),
          400,
          "invalid-request",
        );
      assertError(
        await exportOf(nick, packageId, "?format=design-md&extra=1"),
        400,
        "invalid-request",
      );
    },
  );

  await t.test(
    "DG-623: layout and document usage name only what the caller may read",
    async () => {
      const slidesOf = async (who) => (await detail(who, packageId)).slides;
      const house = (slides) =>
        slides.designs.find((s) => s.name === "house-brand");
      const section = (slides) =>
        house(slides).layouts.find((layout) => layout.id === "section");
      const uses = (layout) => [
        layout.usage,
        layout.stories?.count,
        layout.stories?.assets.map((a) => [a.id, a.title, a.slides]),
      ];
      // Each story design carries its theme link.
      for (const each of (await slidesOf(w.owner)).designs)
        assert.equal(each.theme, "corporate", each.name);
      // Every story here is the one-slide deck on layout section, so each names its one slide.
      // The small-budget test above adds Budget stories for the Owner and Hidden budget
      // stories for the Stranger; each reader sees only their own.
      const named = (layout) => [
        layout.usage,
        layout.stories?.count,
        layout.stories?.assets.map((a) => [a.title, a.slides]).sort(),
      ];
      const ownerStories = [
        "Budget story 1",
        "Budget story 2",
        "Budget story 3",
        "Readable story",
      ];
      const strangerStories = [
        "Hidden budget story 1",
        "Hidden budget story 2",
        "Hidden story",
      ];
      const ownerSection = section(await slidesOf(w.owner));
      assert.deepEqual(named(ownerSection), [
        ownerStories.length,
        ownerStories.length,
        ownerStories.map((title) => [title, 1]),
      ]);
      assert.ok(
        ownerSection.stories.assets.some((a) => a.id === readable),
        JSON.stringify(ownerSection),
      );
      const strangerSection = section(await slidesOf(w.stranger));
      assert.deepEqual(named(strangerSection), [
        strangerStories.length,
        strangerStories.length,
        strangerStories.map((title) => [title, 1]),
      ]);
      assert.ok(
        strangerSection.stories.assets.some((a) => a.id === hidden.id),
        JSON.stringify(strangerSection),
      );
      const nobody = await slidesOf(nick);
      assert.deepEqual(uses(section(nobody)), [0, 0, []]);
      // Every other layout is used by nothing anyone reads.
      for (const layout of house(await slidesOf(w.owner)).layouts)
        if (layout.id !== "section")
          assert.deepEqual(uses(layout), [0, 0, []], layout.id);

      // A published document on whitepaper: the Owner sees it named, Nick and the Stranger do not.
      const paperId = await d.paper("Readable paper");
      const papers = async (who) =>
        (await detail(who, packageId)).documents.designs.find(
          (each) => each.name === "whitepaper",
        ).usage;
      assert.deepEqual(await papers(w.owner), {
        documents: 1,
        assets: [{ id: paperId, title: "Readable paper" }],
      });
      for (const who of [nick, w.stranger])
        assert.deepEqual(await papers(who), { documents: 0, assets: [] });

      // C1: a story naming no design counts under the tenant's default story design.
      const defaults = createDesignDefaultServices({
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
      });
      await defaults.setDefault({
        actor: d.erin.actor,
        input: { kind: "story-template", name: "house-brand" },
        requestId: randomUUID(),
      });
      clearDesignResolutionCache();
      const plain = d
        .storyText("Default story")
        .replace("template: house-brand\n", "");
      assert.doesNotMatch(plain, /^template:/m);
      const defaulted = await w.presentation(
        w.author,
        w.brand.id,
        "Default story",
        plain,
      );
      d.published(
        await w.approve(w.owner, await w.propose(w.author, defaulted.id)),
      );
      // Five stories now, still within the five the list names.
      const after = section(await slidesOf(w.owner));
      assert.equal(after.usage, ownerStories.length + 1, JSON.stringify(after));
      assert.deepEqual(
        after.stories.assets.map((a) => a.title).sort(),
        [...ownerStories, "Default story"].sort(),
      );
      assert.deepEqual(uses(section(await slidesOf(nick))), [0, 0, []]);

      // C1, documents half: a document naming no design counts under the default document design.
      await defaults.setDefault({
        actor: d.erin.actor,
        input: { kind: "document-design", name: "whitepaper" },
        requestId: randomUUID(),
      });
      clearDesignResolutionCache();
      const plainPaper = (
        await w.content.create({
          actor: w.author.actor,
          input: {
            folderId: w.brand.id,
            title: "Default paper",
            kind: "doc",
            yaml: "---\ntitle: Default paper\n---\n\n# Default paper\n",
            schemaVersion: "1",
            dependencySelections: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      d.published(
        await w.approve(w.owner, await w.propose(w.author, plainPaper.id)),
      );
      const defaultPapers = await papers(w.owner);
      assert.equal(defaultPapers.documents, 2, JSON.stringify(defaultPapers));
      assert.deepEqual(defaultPapers.assets.map((a) => a.title).sort(), [
        "Default paper",
        "Readable paper",
      ]);
      assert.deepEqual(await papers(nick), { documents: 0, assets: [] });

      // MCP parts slides and documents answer the route's parts for the same person.
      for (const who of [w.owner, nick])
        for (const part of ["slides", "documents"]) {
          const body = await detail(who, packageId);
          const read = await design(who, {
            verb: "read",
            part,
            documentId: packageId,
          });
          assert.equal(read.ok, true, JSON.stringify(read.value));
          assert.deepEqual(read.value, {
            verb: "read",
            id: body.id,
            label: body.label,
            version: body.version ?? null,
            [part]: body[part],
          });
        }
    },
  );

  await t.test(
    "a package the caller may not read is absent and 404, like an unknown one",
    async () => {
      // Every folder of the Design area is read by everyone signed in, so only a package
      // outside it can be unreadable (DG-611 will place packages in any folder). Until then
      // no service moves a package, so the test moves it through the repository: into Hidden,
      // which only the Stranger reads.
      await w.store.transaction(
        async (tx) =>
          tx.documents.move({
            id: packageId,
            expectedVersion: (await tx.documents.get(packageId)).version,
            folderId: w.hidden.id,
            audit: {
              actorId: w.stranger.actor.id,
              action: "design-systems.fixture",
              requestId: randomUUID(),
            },
          }),
        { policyMutation: true },
      );
      for (const who of [w.owner, nick]) {
        assert.deepEqual(
          (await list(who)).systems.map((s) => s.id),
          ["base"],
        );
        const refused = await w.get(who, `/api/v1/design-systems/${packageId}`);
        const unknown = await w.get(
          who,
          `/api/v1/design-systems/${randomUUID()}`,
        );
        assertError(refused, 404, "not-found");
        assertError(unknown, 404, "not-found");
        assert.equal(refused.json.error, unknown.json.error);
        const mcp = await design(who, {
          verb: "read",
          part: "overview",
          documentId: packageId,
        });
        assert.equal(mcp.ok, false);
        assert.equal(mcp.value.code, "not-found");
      }
      // The Stranger reads Hidden, so the package and its place there.
      const moved = await detail(w.stranger, packageId);
      assert.equal(moved.official, false);
      assert.deepEqual(moved.lives, {
        area: "folder",
        folderId: w.hidden.id,
        path: ["Hidden"],
      });
      assert.ok(
        (await list(w.stranger)).systems.some((s) => s.id === packageId),
      );
      // DG-607: the export refuses exactly as the read does.
      for (const who of [w.owner, nick]) {
        const refused = await exportOf(who, packageId);
        const unknown = await exportOf(who, randomUUID());
        assertError(refused, 404, "not-found");
        assertError(unknown, 404, "not-found");
        assert.equal(refused.json.error, unknown.json.error);
        for (const part of ["design-md", "usage"]) {
          const mcp = await design(who, {
            verb: "read",
            part,
            documentId: packageId,
          });
          assert.equal(mcp.ok, false);
          assert.equal(mcp.value.code, "not-found");
        }
      }
      assert.equal((await exportOf(w.stranger, packageId)).status, 200);
    },
  );

  await t.test(
    "DG-603 carry-over 2: the path names only the folders the reader may read",
    async () => {
      // Nested, a restricted folder inside Hidden that Nick reads; Hidden he may not.
      const nested = await w.store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            audit: {
              actorId: w.stranger.actor.id,
              action: "design-systems.fixture",
              requestId: randomUUID(),
            },
            parentId: w.hidden.id,
            name: "Nested",
            ownerIds: [w.stranger.actor.id],
            accessMode: "restricted",
          });
          for (const [who, role] of [
            [w.stranger, "folder-owner"],
            [nick, "reader"],
          ])
            await tx.grants.add({
              folderId: f.id,
              tenantId,
              principalType: "user",
              objectId: who.actor.objectId,
              role,
            });
          return f;
        },
        { policyMutation: true },
      );
      await w.store.transaction(
        async (tx) =>
          tx.documents.move({
            id: packageId,
            expectedVersion: (await tx.documents.get(packageId)).version,
            folderId: nested.id,
            audit: {
              actorId: w.stranger.actor.id,
              action: "design-systems.fixture",
              requestId: randomUUID(),
            },
          }),
        { policyMutation: true },
      );
      assert.deepEqual((await detail(nick, packageId)).lives, {
        area: "folder",
        folderId: nested.id,
        path: ["Nested"],
      });
      const summary = (await list(nick)).systems.find(
        (s) => s.id === packageId,
      );
      assert.deepEqual(summary.lives.path, ["Nested"]);
      assert.deepEqual((await detail(w.stranger, packageId)).lives, {
        area: "folder",
        folderId: nested.id,
        path: ["Hidden", "Nested"],
      });
    },
  );

  // Last, because it adds stories the cases above would count.
  await t.test(
    "view=without-usage: more content, no more statements",
    async () => {
      const reads = createManagedReadServices({
        store: w.store,
        tenantId,
        clock: Date.now,
        administratorEvidence: w.administratorEvidence,
      });
      const statements = (form = { view: "without-usage" }) =>
        withRequestCost(async () => {
          clearDesignResolutionCache();
          const body = await reads.designSystem({
            actor: nick.actor,
            system: packageId,
            ...form,
          });
          assert.equal(body.usage === null, form.view !== undefined);
          return requestCost().dbStatements;
        });
      const before = await statements();
      assert.ok(before > 0);
      // The control: the whole read of the same system does more.
      const whole = await statements({});
      assert.ok(before < whole, `${before} of ${whole}`);
      for (let i = 1; i <= 4; i++) await d.story(`Uncounted ${i}`);
      assert.equal(await statements(), before);
      // For the record of DG-625 and DG-610 (the list of off-brand assets adds none).
      t.diagnostic(`statements: ${whole} counted, ${before} not counted`);
    },
  );

  // After the case above, for the same reason.
  await t.test(
    "DG-610: usage.offBrand names the off-brand assets the caller may read",
    async () => {
      const offBrandOf = async (who) =>
        (await detail(who, packageId)).usage.offBrand;
      const none = { total: 0, complete: true, assets: [] };
      // The system now lives in Nested, which the Stranger and Nick read and the Owner does not.
      for (const who of [w.stranger, nick])
        assert.deepEqual(await offBrandOf(who), none);
      const text = d
        .storyText("Off-brand story")
        .replace("\ntemplate:", "\nbrand: off\ntemplate:");
      assert.match(text, /^brand: off$/m);
      const before = await detail(nick, packageId);
      const made = await w.presentation(
        w.stranger,
        w.hidden.id,
        "Off-brand story",
        text,
      );
      assert.deepEqual(await offBrandOf(w.stranger), {
        total: 1,
        complete: true,
        assets: [{ id: made.id, kind: "story", title: "Off-brand story" }],
      });
      // Nick may not open it: nothing at all in his answer changes.
      assert.deepEqual(await detail(nick, packageId), before);
    },
  );
});
