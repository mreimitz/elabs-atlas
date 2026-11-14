import { test } from "node:test";
import assert from "node:assert/strict";
import schema from "../../server/managed/story-template-schema.mjs";
import {
  STAGE_ROLES,
  STAGE_TRANSITIONS,
  storyStage,
  storyStageStyle,
} from "../../src/spec/story-stage.mjs";

const template = {
  tokens: {
    "surface-dark-deep": "#142238",
    "surface-dark": "#24486A",
    accent: "#008870",
  },
  artwork: {
    backdrop: { ref: "design/data-lines-on-dark" },
    custom: { ref: "asset:my-image" },
  },
};

test("legacy designs receive a dark role surround and gentle fade without mutating their source", () => {
  const before = structuredClone(template);
  assert.deepEqual(storyStage(template), {
    background: { kind: "colour", colour: "surface-dark-deep" },
    transition: "fade",
  });
  assert.equal(storyStageStyle(template).backgroundColor, "#142238");
  assert.deepEqual(template, before);
  assert.deepEqual(STAGE_ROLES, schema.$defs.role.enum);
  assert.deepEqual(
    STAGE_TRANSITIONS,
    schema.properties.stage.properties.transition.enum,
  );
});

test("gradients resolve the design's token roles outside the slide shadow root", () => {
  const manifest = {
    ...template,
    stage: {
      background: {
        kind: "gradient",
        from: "surface-dark-deep",
        to: "accent",
        angle: 90,
      },
      transition: "none",
    },
  };
  const style = storyStageStyle(manifest);
  assert.equal(style.backgroundColor, "#142238");
  assert.equal(
    style.backgroundImage,
    "linear-gradient(90deg, #142238, #008870)",
  );
  assert.equal(storyStage(manifest).transition, "none");
  assert.equal(
    storyStageStyle(manifest, { colour: (role) => `var(--preview-${role})` })
      .backgroundImage,
    "linear-gradient(90deg, var(--preview-surface-dark-deep), var(--preview-accent))",
  );
});

test("image surround uses the caller's authorised resolver and retains fallback under failed image loads", () => {
  const refs = [];
  const manifest = {
    ...template,
    stage: {
      background: { kind: "image", artwork: "custom", colour: "surface-dark" },
    },
  };
  const style = storyStageStyle(manifest, {
    resolve(ref) {
      refs.push(ref);
      return "/api/v1/assets/my-image?publication=pinned";
    },
  });
  assert.deepEqual(refs, ["asset:my-image"]);
  assert.equal(
    style.backgroundImage,
    'url("/api/v1/assets/my-image?publication=pinned")',
  );
  assert.equal(style.backgroundColor, "#24486A");
  assert.equal(style.backgroundSize, "cover");
  assert.equal(style.backgroundPosition, "center");
  assert.equal(
    storyStageStyle(manifest, { resolve: () => null }).backgroundImage,
    "none",
  );
  assert.equal(
    storyStageStyle(manifest, { resolve: () => null }).backgroundColor,
    "#24486A",
  );
});

test("unsafe source values and resolver URLs cannot inject CSS or execute content", () => {
  const image = {
    ...template,
    stage: { background: { kind: "image", artwork: "backdrop" } },
  };
  for (const url of [
    "javascript:alert(1)",
    "//evil.example/pixel",
    'https://example.com/"),url(evil)',
    "data:text/html,<script>",
    "/image\nnext",
  ]) {
    assert.equal(
      storyStageStyle(image, { resolve: () => url }).backgroundImage,
      "none",
      url,
    );
  }
  const token = {
    ...template,
    tokens: { "surface-dark-deep": "url(https://evil.example)" },
  };
  assert.equal(
    storyStageStyle(token).backgroundColor.includes("evil.example"),
    false,
  );
  const input = {
    stage: {
      background: {
        kind: "gradient",
        from: "red);evil",
        to: "url(x)",
        angle: Infinity,
      },
      transition: "spin",
    },
  };
  assert.deepEqual(storyStage(input), {
    background: {
      kind: "gradient",
      from: "surface-dark-deep",
      to: "surface-dark",
      angle: 135,
    },
    transition: "fade",
  });
  assert.equal(
    storyStageStyle(
      { ...image, artwork: { backdrop: { ref: "https://evil.example" } } },
      {
        resolve: () => {
          throw Error("must not resolve authored URL");
        },
      },
    ).backgroundImage,
    "none",
  );
});
