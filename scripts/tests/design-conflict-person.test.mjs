// DG-325 (owner rule: avatars wherever people appear): the conflict state of the theme and story
// design editors names the person the conflict answer names, with their avatar, never the
// DG-322 prototype's fixture colleague. The prototype keeps its fixtures (Dana for themes, Sam
// for story designs) through the default data.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/design/${path}`);
const data = await load("design-data.tsx");
const shared = await load("design-shared.tsx");
const { StoryDesignEditor } = await load("story-design-editor.tsx");
const { ThemeEditor } = await load("theme-editor.tsx");
const fixtures = await load("design-fixtures.ts");
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
);

const REAL = { id: "6f7a1c2e-0b3d-4e5f-8a9b-0c1d2e3f4a5b", name: "Rita Real" };

/** The editor in the conflict state, drawing `value` as its data. */
function conflictMarkup(editor, name, value) {
  const view = {
    state: "conflict",
    navigate: () => {},
    phone: false,
    canEdit: true,
  };
  return renderToStaticMarkup(
    createElement(
      data.DesignDataProvider,
      { value },
      createElement(
        shared.DesignViewProvider,
        { value: view },
        createElement(TooltipProvider, null, createElement(editor, { name })),
      ),
    ),
  );
}

/** The conflict notice's markup alone. */
function notice(markup) {
  const start = markup.indexOf('data-design-notice="conflict"');
  assert.ok(start >= 0, "the conflict notice is shown");
  return markup.slice(start, markup.indexOf("</div>", start));
}

for (const [label, editor, section, name] of [
  ["story design", StoryDesignEditor, "stories", "corporate"],
  ["theme", ThemeEditor, "themes", "event"],
]) {
  test(`the ${label} conflict names the conflict answer's publisher with their avatar`, () => {
    const text = notice(
      conflictMarkup(editor, name, {
        ...data.FIXTURE_DESIGN_DATA,
        conflictBy: { [section]: REAL },
      }),
    );
    assert.match(text, /Rita Real/);
    assert.match(text, /data-person-name/);
    assert.match(text, /data-slot="person-avatar"/);
    for (const person of Object.values(fixtures.PEOPLE))
      assert.doesNotMatch(text, new RegExp(person.name));
  });

  test(`the ${label} conflict without a publisher names no one`, () => {
    const text = notice(
      conflictMarkup(editor, name, {
        ...data.FIXTURE_DESIGN_DATA,
        conflictBy: undefined,
      }),
    );
    assert.match(text, /was published while you were editing/);
    assert.doesNotMatch(text, /data-person-name/);
  });
}

test("the prototype's fixtures keep their colleagues in the conflict state", () => {
  assert.match(
    notice(
      conflictMarkup(StoryDesignEditor, "corporate", data.FIXTURE_DESIGN_DATA),
    ),
    /Sam Okafor/,
  );
  assert.match(
    notice(conflictMarkup(ThemeEditor, "event", data.FIXTURE_DESIGN_DATA)),
    new RegExp(fixtures.PEOPLE.dana.name),
  );
});
