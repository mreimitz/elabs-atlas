import test from "node:test";
import assert from "node:assert/strict";
import * as oidc from "openid-client";
import {
  MAX_SEARCH_SKIPTOKEN,
  createEntraDirectory,
} from "../../server/managed/directory.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { configInput, objectId, groupId } from "./helpers/identity-harness.mjs";
const json = (v, status = 200) =>
  new Response(JSON.stringify(v), {
    status,
    headers: { "content-type": "application/json" },
  });
const unavailable = (e) => e.code === "identity-unavailable";
const USERS = "https://graph.microsoft.com/v1.0/users";
const GROUPS = "https://graph.microsoft.com/v1.0/groups";

/**
 * The Entra directory over an isolated Graph fixture. `people` are the
 * directory's users (eligible unless `member: false`); `list(url)` answers
 * the `/users` and `/groups` search requests. Nothing leaves the process.
 */
function fixture({ search = {}, input = {}, response, people, list } = {}) {
  const config = validateIdentityConfig({
      ...configInput,
      ...input,
      search: {
        enabled: true,
        groupReadPermission: "Group.ReadBasic.All",
        ...search,
      },
    }),
    requests = [],
    headers = [];
  const directoryUsers = new Map(
    Object.entries(
      people ?? {
        [objectId]: {
          userType: "Member",
          accountEnabled: true,
          displayName: "Employee",
        },
      },
    ),
  );
  const configuration = new oidc.Configuration(
    {
      issuer: config.issuer,
      token_endpoint: "https://login.microsoftonline.com/token",
    },
    config.clientId,
    config.clientSecret,
  );
  configuration[oidc.customFetch] = async () =>
    json({
      access_token: "fixture-private-token",
      expires_in: 3600,
      token_type: "Bearer",
    });
  const transport = async (url, options) => {
    const target = new URL(url);
    requests.push(target);
    headers.push(options.headers);
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer fixture-private-token");
    if (response) return response(target, options, requests.length);
    const path = target.pathname,
      id = path.split("/")[3];
    if (path === "/v1.0/users" || path === "/v1.0/groups")
      return json(
        list?.(target) ??
          (path === "/v1.0/users"
            ? { value: [{ id: objectId, displayName: "Employee" }] }
            : { value: [{ id: groupId, displayName: "Group" }] }),
      );
    if (path === `/v1.0/groups/${groupId}`)
      return json({ id: groupId, displayName: "Group" });
    const person = directoryUsers.get(id);
    if (!person)
      return json({ error: { code: "Request_ResourceNotFound" } }, 404);
    if (person.status) return json({}, person.status);
    if (path.endsWith("transitiveMemberOf"))
      return json({
        value:
          person.member === false
            ? []
            : [{ id: groupId, "@odata.type": "#microsoft.graph.group" }],
      });
    return json({
      id,
      userType: person.userType,
      accountEnabled: person.accountEnabled,
      displayName: person.displayName,
    });
  };
  return {
    directory: createEntraDirectory({
      config,
      getOidcConfiguration: async () => configuration,
      fetch: transport,
    }),
    requests,
    headers,
    config,
  };
}
/** A Graph next link for `url` carrying `skiptoken`. */
const nextLink = (url, skiptoken) => {
  const next = new URL(url);
  next.searchParams.set("$skiptoken", skiptoken);
  return next.href;
};

test("$search is one escaped phrase per property with ConsistencyLevel eventual; displays are exact", async () => {
  const f = fixture(),
    query = 'O"ä\\x',
    page = await f.directory.search({ query, type: "user", limit: 1 });
  assert.equal(page.exhausted, true);
  assert.equal(page.nextPosition, null);
  assert.deepEqual(page.items, [
    {
      type: "user",
      tenantId: configInput.tenantId,
      objectId,
      displayName: "Employee",
      subjectId: null,
    },
  ]);
  const searched = f.requests[0];
  assert.equal(searched.origin + searched.pathname, USERS);
  // Quotes and backslashes are escaped, so the text can never close the
  // phrase and add search terms, properties or operators.
  assert.equal(
    searched.searchParams.get("$search"),
    '"displayName:O\\"ä\\\\x" OR "mail:O\\"ä\\\\x"',
  );
  assert.equal(
    searched.searchParams.get("$select"),
    "id,displayName,userType,accountEnabled",
  );
  assert.equal(searched.searchParams.get("$top"), "1");
  assert.deepEqual(
    [...searched.searchParams.keys()].sort(),
    ["$search", "$select", "$top"],
    "no filter, order, count or expansion",
  );
  assert.equal(f.headers[0].ConsistencyLevel, "eventual");
  // The candidate then gets the full sign-in eligibility check (user,
  // membership), which is no advanced query.
  assert.deepEqual(
    f.requests.slice(1).map((u) => u.pathname),
    [`/v1.0/users/${objectId}`, `/v1.0/users/${objectId}/transitiveMemberOf`],
  );
  for (const sent of f.headers.slice(1))
    assert.equal(sent.ConsistencyLevel, undefined);
  // Group lookup with a declared group permission stays exact.
  assert.equal((await f.directory.inspectGroup(groupId)).objectId, groupId);
  const groups = await f.directory.search({ query: "Gr", type: "group" });
  assert.deepEqual(groups.items[0], {
    type: "group",
    tenantId: configInput.tenantId,
    objectId: groupId,
    displayName: "Group",
    subjectId: null,
  });
  const groupSearch = f.requests.at(-1);
  assert.equal(groupSearch.origin + groupSearch.pathname, GROUPS);
  assert.equal(groupSearch.searchParams.get("$select"), "id,displayName");
  assert.equal(f.headers.at(-1).ConsistencyLevel, "eventual");
});

test("people search without a group permission: users only, an empty group search, no group inspection", async () => {
  const f = fixture({ search: { groupReadPermission: null } });
  assert.equal(f.config.search.enabled, true);
  assert.equal(f.config.search.groupReadPermission, null);
  const page = await f.directory.search({ query: "Em" });
  assert.equal(page.exhausted, true);
  assert.deepEqual(
    page.items.map((item) => item.type),
    ["user"],
  );
  assert.ok(
    f.requests.every((u) => u.pathname.startsWith("/v1.0/users")),
    "no group request",
  );
  const before = f.requests.length;
  assert.deepEqual(await f.directory.search({ query: "Gr", type: "group" }), {
    items: [],
    exhausted: true,
    nextPosition: null,
  });
  await assert.rejects(f.directory.inspectGroup(groupId), unavailable);
  // No continuation exists for an empty search.
  await assert.rejects(
    f.directory.search({
      query: "Gr",
      type: "group",
      position: { stream: 0, skiptoken: null },
    }),
    unavailable,
  );
  assert.equal(f.requests.length, before);
});

test("search stays unavailable unless enabled and rejects bound violations before network", async () => {
  const off = fixture({
    search: { enabled: false, groupReadPermission: null },
  });
  await assert.rejects(off.directory.search({ query: "Ab" }), unavailable);
  await assert.rejects(off.directory.inspectGroup(groupId), unavailable);
  assert.equal(off.requests.length, 0);
  // A group permission alone enables nothing.
  const groupOnly = fixture({ search: { enabled: false } });
  await assert.rejects(groupOnly.directory.inspectGroup(groupId), unavailable);
  await assert.rejects(groupOnly.directory.search({ query: "Ab" }));
  assert.equal(groupOnly.requests.length, 0);
  const enabled = fixture();
  for (const query of [
    "",
    String.fromCharCode(1),
    "a".repeat(129),
    "😀".repeat(129),
    "\ud800",
  ])
    await assert.rejects(enabled.directory.search({ query }), unavailable);
  for (const type of ["all", "user?$expand=members"])
    await assert.rejects(enabled.directory.search({ query: "A", type }));
  for (const limit of [0, 101, 1.5])
    await assert.rejects(enabled.directory.search({ query: "A", limit }));
  for (const position of [
    "opaque",
    { stream: 0 },
    { stream: 2, skiptoken: null },
    { stream: -1, skiptoken: null },
    { stream: 0, skiptoken: "" },
    { stream: 0, skiptoken: "with space" },
    { stream: 0, skiptoken: "x".repeat(MAX_SEARCH_SKIPTOKEN + 1) },
    { stream: 0, skiptoken: null, next: `${USERS}?$skiptoken=1` },
  ])
    await assert.rejects(
      enabled.directory.search({ query: "A", position }),
      unavailable,
    );
  assert.equal(enabled.requests.length, 0);
  for (const search of [
    { enabled: true, groupReadPermission: "Directory.Read.All" },
    { enabled: true, groupReadPermission: "Group.Read.All" },
    {
      enabled: true,
      groupReadPermission: "Group.ReadBasic.All",
      maxCandidates: 101,
    },
    { enabled: "true", groupReadPermission: null },
    { enabled: true, groupReadPermission: null, unknown: 1 },
  ])
    assert.throws(() => validateIdentityConfig({ ...configInput, search }));
  // People search alone is a valid configuration.
  assert.equal(
    validateIdentityConfig({
      ...configInput,
      search: { enabled: true, groupReadPermission: null },
    }).search.enabled,
    true,
  );
});

test("bounded mixed-stream continuation never claims exhaustion while groups remain", async () => {
  const f = fixture(),
    first = await f.directory.search({ query: "Ab", limit: 1 });
  assert.equal(first.exhausted, false);
  assert.deepEqual(first.nextPosition, { stream: 1, skiptoken: null });
  assert.equal(first.items[0].type, "user");
  const next = await f.directory.search({
    query: "Ab",
    limit: 1,
    position: first.nextPosition,
  });
  assert.equal(next.items[0].type, "group");
  assert.equal(next.exhausted, true);
  assert.equal(next.nextPosition, null);
});

test("a continuation carries only the skip token and requests the same search again", async () => {
  const other = "55555555-5555-4555-8555-555555555555",
    f = fixture({
      search: { groupReadPermission: null },
      people: {
        [objectId]: {
          userType: "Member",
          accountEnabled: true,
          displayName: "Employee",
        },
        [other]: {
          userType: "Member",
          accountEnabled: true,
          displayName: "Colleague",
        },
      },
      list: (url) =>
        url.searchParams.get("$skiptoken") === "page-2"
          ? { value: [{ id: other }] }
          : {
              value: [{ id: objectId }],
              "@odata.nextLink": nextLink(url, "page-2"),
            },
    });
  const first = await f.directory.search({ query: "Em", limit: 1 });
  assert.deepEqual(first.nextPosition, { stream: 0, skiptoken: "page-2" });
  assert.deepEqual(
    first.items.map((item) => item.objectId),
    [objectId],
  );
  const second = await f.directory.search({
    query: "Em",
    limit: 1,
    position: first.nextPosition,
  });
  assert.deepEqual(
    second.items.map((item) => item.objectId),
    [other],
  );
  assert.equal(second.exhausted, true);
  const resumed = f.requests.filter((u) => u.pathname === "/v1.0/users").at(-1);
  assert.equal(
    resumed.searchParams.get("$search"),
    '"displayName:Em" OR "mail:Em"',
  );
  assert.equal(resumed.searchParams.get("$skiptoken"), "page-2");
  // The public continuation is small enough for a sealed cursor.
  assert.ok(JSON.stringify(first.nextPosition).length < 64);
});

test("next links are validated but never followed: origin, path, search scope, duplicates and loops deny", async () => {
  for (const mutate of [
    (u) => {
      u.hostname = "evil.test";
    },
    (u) => {
      u.pathname = "/v1.0/directoryObjects";
    },
    (u) => {
      u.searchParams.set("$search", '"displayName:A"');
    },
    (u) => {
      u.searchParams.set("$filter", "startswith(displayName,'All')");
    },
    (u) => {
      u.hash = "secret";
    },
    (u) => {
      u.searchParams.set("$expand", "members");
    },
    (u) => {
      u.searchParams.append("$select", "id");
    },
    (u) => {
      u.searchParams.set("$skiptoken", "x".repeat(MAX_SEARCH_SKIPTOKEN + 1));
    },
    (u) => {
      u.searchParams.set("$skiptoken", "two words");
    },
  ]) {
    const f = fixture({
      response: (url) => {
        const next = new URL(nextLink(url, "opaque"));
        mutate(next);
        return json({ value: [], "@odata.nextLink": next.href });
      },
    });
    await assert.rejects(
      f.directory.search({ query: "Ab", type: "group" }),
      unavailable,
    );
    assert.equal(f.requests.length, 1);
  }
  // A token that repeats the current one is a loop.
  const f = fixture({
    response: (url) =>
      json({ value: [], "@odata.nextLink": nextLink(url, "same") }),
  });
  await assert.rejects(
    f.directory.search({ query: "Ab", type: "group" }),
    unavailable,
  );
  assert.equal(f.requests.length, 2);
});

test("only eligible employees are returned; guests, disabled and ineligible users are dropped without partial outages", async () => {
  const guest = "66666666-6666-4666-8666-666666666666",
    disabled = "77777777-7777-4777-8777-777777777777",
    outsider = "88888888-8888-4888-8888-888888888888",
    gone = "99999999-9999-4999-8999-999999999999",
    listedGuest = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const people = {
    [objectId]: {
      userType: "Member",
      accountEnabled: true,
      displayName: "Employee",
    },
    [guest]: { userType: "Guest", accountEnabled: true, displayName: "Guest" },
    [disabled]: {
      userType: "Member",
      accountEnabled: false,
      displayName: "Disabled",
    },
    [outsider]: {
      userType: "Member",
      accountEnabled: true,
      displayName: "Outsider",
      member: false,
    },
  };
  const f = fixture({
    search: { groupReadPermission: null },
    people,
    list: () => ({
      value: [
        { id: guest },
        { id: objectId },
        { id: disabled },
        { id: outsider },
        { id: gone },
        // Explicit negatives in the search page need no inspection.
        { id: listedGuest, userType: "Guest", accountEnabled: true },
        { id: listedGuest.replace(/a/g, "b"), accountEnabled: false },
      ],
    }),
  });
  const page = await f.directory.search({ query: "Em", limit: 10 });
  assert.deepEqual(
    page.items.map((item) => item.displayName),
    ["Employee"],
  );
  assert.equal(page.exhausted, true);
  for (const skipped of [listedGuest, listedGuest.replace(/a/g, "b")])
    assert.ok(
      !f.requests.some((u) => u.pathname.includes(skipped)),
      "no inspection of an explicit negative",
    );
  // A page of only ineligible candidates is an empty page that still
  // continues (never a fake end of the results).
  const empty = fixture({
    search: { groupReadPermission: null, maxCandidatePages: 1 },
    people,
    list: (url) => ({
      value: [{ id: guest }],
      "@odata.nextLink": nextLink(url, "opaque"),
    }),
  });
  const continued = await empty.directory.search({ query: "Gu", limit: 1 });
  assert.deepEqual(continued.items, []);
  assert.equal(continued.exhausted, false);
  assert.deepEqual(continued.nextPosition, { stream: 0, skiptoken: "opaque" });
  // An outage for one candidate fails the whole search: no partial page.
  const flaky = fixture({
    search: { groupReadPermission: null },
    people: { ...people, [gone]: { status: 503 } },
    list: () => ({ value: [{ id: objectId }, { id: gone }] }),
  });
  await assert.rejects(flaky.directory.search({ query: "Em" }), unavailable);
  for (const status of [429, 403, 503]) {
    const failed = fixture({ response: () => new Response("{}", { status }) });
    await assert.rejects(
      failed.directory.search({ query: "Ab", type: "user" }),
      unavailable,
    );
  }
});

test("a further candidate page is requested only while the page is empty, within the page bound", async () => {
  const f = fixture({
    search: { groupReadPermission: null },
    list: (url) =>
      url.searchParams.get("$skiptoken")
        ? { value: [{ id: objectId }] }
        : { value: [], "@odata.nextLink": nextLink(url, "second") },
  });
  const page = await f.directory.search({ query: "Em", limit: 5 });
  assert.equal(page.items.length, 1);
  assert.equal(
    f.requests.filter((u) => u.pathname === "/v1.0/users").length,
    2,
  );
  const bounded = fixture({
    search: { groupReadPermission: null, maxCandidatePages: 1 },
    list: (url) => ({
      value: [],
      "@odata.nextLink": nextLink(url, `t${url.searchParams.size}`),
    }),
  });
  const stopped = await bounded.directory.search({ query: "Em" });
  assert.deepEqual(stopped.items, []);
  assert.equal(stopped.exhausted, false);
  assert.equal(bounded.requests.length, 1);
});

test("response/aggregate byte caps and operation deadline deny as unavailable", async () => {
  const f = fixture({ input: { maxGraphResponseBytes: 10 } });
  await assert.rejects(
    f.directory.search({ query: "Ab", type: "group" }),
    unavailable,
  );
  const aggregate = fixture({ search: { maxAggregateBytes: 10 } });
  await assert.rejects(
    aggregate.directory.search({ query: "Ab", type: "group" }),
  );
  const deadline = fixture({
    input: { networkTimeoutMs: 20 },
    response: (_url, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("Aborted")), {
          once: true,
        }),
      ),
  });
  await assert.rejects(
    deadline.directory.search({ query: "Ab", type: "group" }),
    unavailable,
  );
});
