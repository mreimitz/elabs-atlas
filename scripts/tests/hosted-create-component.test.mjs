/**
 * DG-110 step 2: Catalog's "Create component" in hosted mode. Local mode's drawer button opens
 * the Create dialog in `components/` with the entry's name and description and writes the entry's
 * icon and full `component.catalog` reference. Hosted mode shows the same button, opens the same
 * dialog in Personal/Components (found by its slot, DG-127), and sends kind `component`, that
 * folder and exactly the text local mode writes for the same entry. No DOM, no server: static rendering and a scripted fetch.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { parse } from "yaml";
import {
  CSRF,
  documentBody,
  folder,
  managedSession,
  respond,
  SUBJECT,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: {
    hash: "#home",
    pathname: "/",
    search: "",
    origin: "http://x",
    replace(hash) {
      this.hash = hash;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};

// Static rendering reads the client snapshot of `useSyncExternalStore` (as hosted-template-copy).
const SHIM = "/@hosted-create-component-react-shim";
const plugins = [
  {
    name: "hosted-create-component-react-shim",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(`${root}src/`)) return;
      const next = code.replace(/from "react";/g, `from "${SHIM}";`);
      return next === code ? undefined : { code: next, map: null };
    },
    resolveId(id) {
      if (id === SHIM) return `\0${SHIM}`;
    },
    load(id) {
      if (id !== `\0${SHIM}`) return;
      return [
        'import * as React from "react";',
        'export * from "react";',
        "export default React.default ?? React;",
        "export function useSyncExternalStore(subscribe, get, server) {",
        "  return React.useSyncExternalStore(subscribe, get, server ?? get);",
        "}",
      ].join("\n");
    },
  },
];
const ui = (
  await runnerImport(
    `${root}scripts/tests/helpers/hosted-create-component-entry.ts`,
    { root, configFile: false, logLevel: "error", plugins },
  )
).module;
globalThis.document = {
  getElementById: () => ({ isConnected: true, focus() {} }),
  querySelector: () => null,
};

/** A catalog entry whose icon is not its name, so the test sees which one is written. */
const ENTRY = {
  name: "acme/analytics/ai/answers",
  folder: "analytics/ai",
  vendor: "acme",
  slug: "answers",
  label: "Acme Answers",
  capability: "Generative AI",
  description: "Answers questions from unstructured content, with sources.",
  tags: ["ai"],
  aliases: [],
  icon: "acme/answers",
  curated: true,
};
const REFERENCE = `catalog/${ENTRY.name}`;

const personal = folder({ name: "Dana's area", ownerIds: [SUBJECT] });
const components = folder({
  name: "Components",
  parentId: personal.id,
  ownerIds: [SUBJECT],
});
const analytics = folder({ name: "Analytics", parentId: components.id });
const team = folder({ name: "Team Platform" });

const session = managedSession();
const unlisted = managedSession({ "document.create": undefined });
const refused = managedSession({
  "document.create": { allowed: false, reason: "read-only" },
});
const localSession = {
  version: 1,
  mode: "local",
  user: null,
  role: "admin",
  capabilities: {},
};

function prepare({ withComponents = true, ready = true, fetcher } = {}) {
  ui.configureManaged(
    fetcher ? { client: ui.createManagedClient(fetcher) } : {},
  );
  ui.workspaceStore.set({ tree: null, treeError: null });
  ui.managedNavStore.set({
    personal: {
      status: ready ? "ready" : "idle",
      error: null,
      area: !ready
        ? null
        : {
            status: "ready",
            root: personal,
            folders: withComponents ? [components] : [],
            cursor: null,
            createFolder: async () => personal,
          },
    },
    shared: {
      status: "ready",
      error: null,
      folders: [team],
      cursor: null,
    },
    index: {
      status: "ready",
      error: null,
      folders: withComponents ? [analytics] : [],
    },
    expanded: new Set(),
    documents: {},
  });
}

const catalogItem = () => {
  const item = ui.buildBrowseItems(null, [ENTRY]).at(0);
  assert.equal(item?.source, "catalog");
  return item;
};

function drawer(value, options) {
  prepare(options);
  return renderToStaticMarkup(
    h(
      ui.GateSessionProvider,
      { value },
      h(
        ui.SidebarProvider,
        { open: true, onOpenChange() {} },
        h(
          ui.TooltipProvider,
          null,
          h(ui.BrowserPreview, { item: catalogItem() }),
        ),
      ),
    ),
  );
}

const BUTTON =
  /aria-haspopup="dialog"[^>]*>(<svg[^]*?<\/svg>)?Create component</;

/** What `CreateComponentButton` hands its dialog, without opening anything. */
function dialogProps(props) {
  const seen = [];
  const Spy = (received) => {
    seen.push(received);
    return null;
  };
  renderToStaticMarkup(
    h(ui.CreateComponentButton, { entry: ENTRY, dialog: Spy, ...props }),
  );
  assert.equal(seen.length, 1);
  return seen[0];
}

/** The input the Create dialog submits for `initial` and `target`, with its default kind. */
function dialogInput(target, initial, kind, sources) {
  const folderValue = target.initialFolder(initial);
  const starters = ui.listStarters(kind, sources);
  return {
    kind,
    role: target.roleOf(folderValue, initial.role),
    name: initial.name.trim(),
    description: initial.description.trim(),
    folder: folderValue,
    starter:
      starters.find((entry) => entry.id === ui.BLANK_STARTER) ??
      starters[0] ??
      null,
    link: initial.link ?? null,
  };
}

test("hosted offers Create component for a catalog entry when document.create is not refused", () => {
  assert.match(drawer(session), BUTTON);
  // Absent from the session is not refused: write authority is per folder, decided by the server.
  assert.match(drawer(unlisted), BUTTON);
  // DG-297: no Components folder is needed; the component starts at the Personal top.
  assert.equal(ui.hostedComponentFolder(session, personal.id), personal.id);
  assert.match(drawer(session, { withComponents: false }), BUTTON);
});

test("hosted does not offer it when document.create is refused or the Personal area is not loaded", () => {
  assert.doesNotMatch(drawer(refused), BUTTON);
  assert.doesNotMatch(drawer(session, { ready: false }), BUTTON);
  assert.equal(ui.hostedComponentFolder(refused, personal.id), null);
  assert.equal(ui.hostedComponentFolder(session, null), null);
  assert.equal(ui.hostedComponentFolder(null, personal.id), null);
  assert.equal(ui.hostedComponentFolder(localSession, personal.id), null);
});

test("the dialog is prefilled: the Personal top, the entry's name, description and link", async () => {
  prepare();
  const { open, initial } = dialogProps({ folder: personal.id });
  assert.equal(open, false);
  assert.deepEqual(initial, {
    role: "component",
    folder: personal.id,
    name: ENTRY.label,
    description: ENTRY.description,
    link: { catalog: REFERENCE, icon: ENTRY.icon, label: ENTRY.label },
  });
  assert.deepEqual(initial, ui.componentFromEntry(ENTRY, personal.id));
  // The hosted target starts there; the folder alone decides nothing in Personal (a folder
  // named Components is ordinary), the requested role does.
  const target = ui.managedCreateTarget;
  assert.equal(target.initialFolder(initial), personal.id);
  assert.equal(target.roleOf(components.id), "diagram");
  assert.equal(target.roleOf(personal.id), "diagram");
  assert.equal(target.roleOf(components.id, "component"), "component");
  assert.equal(target.roleOf(analytics.id, "component"), "component");
  assert.equal(target.roleOf(personal.id, "component"), "component");
  assert.deepEqual(target.trail(components.id), ["Personal", "Components"]);
  assert.equal(
    target.location("component", ENTRY.label, components.id),
    "Personal / Components / Acme Answers",
  );
  const { folders } = await target.load();
  const paths = (nodes) => nodes.flatMap((n) => [n.path, ...paths(n.children)]);
  assert.ok(paths(folders(components.id)).includes(components.id));
});

test("creating sends kind component, the folder, and the text local mode writes for the entry", async () => {
  const sent = [];
  const fetcher = async (input, init = {}) => {
    const path = new URL(String(input), "http://x").pathname;
    if (path === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (path === "/api/v1/documents" && init.method === "POST") {
      const body = JSON.parse(init.body);
      sent.push(body);
      return respond(
        201,
        documentBody({
          folderId: body.folderId,
          title: body.title,
          kind: body.kind,
        }),
        { ETag: '"1"' },
      );
    }
    return respond(200, { items: [], nextCursor: null });
  };
  prepare({ fetcher });
  ui.setManagedRoutes(true);
  const { sources } = await ui.managedCreateTarget.load();
  const hostedInitial = ui.componentFromEntry(ENTRY, personal.id);
  // Local mode's own prefill and its write path (one exclusive create of `textFor`'s text).
  const localInitial = dialogProps({}).initial;
  assert.equal(localInitial.folder, "");
  for (const kind of ["architecture", "sequence", "marketecture", "process"]) {
    const hosted = dialogInput(
      ui.managedCreateTarget,
      hostedInitial,
      kind,
      sources,
    );
    const local = {
      ...dialogInput(ui.localCreateTarget, localInitial, kind, sources),
      // The same starter text on both sides: hosted bundles the shipped starters.
      starter: hosted.starter,
    };
    assert.equal(local.folder, "components");
    assert.equal(local.role, "component");
    const written = [];
    await ui.writeNew(local, {
      createUniqueFile: async (dir, stem, text) => {
        written.push({ dir, text });
        return `${dir}/${stem}.yaml`;
      },
    });
    assert.equal(written[0].dir, "components");

    const before = sent.length;
    const result = await ui.managedCreateTarget.create(hosted);
    assert.equal(sent.length, before + 1, kind);
    const body = sent.at(-1);
    assert.equal(body.kind, "component", kind);
    assert.equal(body.folderId, personal.id, kind);
    assert.equal(body.title, ENTRY.label, kind);
    // Byte for byte what local mode writes for the same entry, starter and kind.
    assert.equal(body.yaml, written[0].text, kind);
    const component = parse(body.yaml).component;
    assert.equal(component.icon, ENTRY.icon, kind);
    assert.equal(component.catalog, REFERENCE, kind);
    // Opened for editing; the new document has no publication, so it is a Draft.
    assert.ok("open" in result);
    result.open();
    const opened = window.location.hash.replace("#m/doc/", "");
    assert.equal(ui.modeStore.get().modes[`atlas:managed:${opened}`], "edit");
  }
  // A component asked for in any Personal subfolder is a component too.
  await ui.managedCreateTarget.create(
    dialogInput(
      ui.managedCreateTarget,
      ui.componentFromEntry(ENTRY, analytics.id),
      "architecture",
      sources,
    ),
  );
  assert.equal(sent.at(-1).kind, "component");
  assert.equal(sent.at(-1).folderId, analytics.id);
  assert.equal(parse(sent.at(-1).yaml).component.catalog, REFERENCE);
  ui.setManagedRoutes(false);
});

test("local mode is unchanged: the same button, local dialog, components/ and the entry's link", () => {
  assert.match(drawer(localSession), BUTTON);
  assert.match(drawer(null), BUTTON);
  const { initial } = dialogProps({});
  assert.deepEqual(initial, {
    role: "component",
    folder: "",
    name: ENTRY.label,
    description: ENTRY.description,
    link: { catalog: REFERENCE, icon: ENTRY.icon, label: ENTRY.label },
  });
  assert.equal(ui.localCreateTarget.initialFolder(initial), "components");
  // The default dialog is local mode's own Create dialog (closed: nothing rendered).
  const markup = renderToStaticMarkup(
    h(ui.CreateComponentButton, { entry: ENTRY }),
  );
  assert.match(markup, BUTTON);
});
