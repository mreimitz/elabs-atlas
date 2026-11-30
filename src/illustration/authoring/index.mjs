/** Synchronous pure authoring API. No filesystem, managed services, React or runtime controllers. */
import { auditIllustration } from "./audit-v1.mjs";
export { auditIllustration } from "./audit-v1.mjs";
import {
  BRAND_LIGHT,
  BRAND_PROFILE,
  PROFILE_RADIUS,
  applyBuildProfile,
  applyFilePalette,
} from "./profiles-v1.mjs";
import { LINE_THEMES, THEMES, readFilePalette } from "../kit/file-palette.mjs";
import { DEFAULT_HERO, LINE_LOOK, LINE_PROFILE } from "../kit/tokens.mjs";
import { schemaDiagnostics } from "./validation.mjs";
import { iso } from "../kit/camera.mjs";
import { group } from "../kit/primitives.mjs";
import { render } from "../kit/scene.mjs";
import {
  BUILD_SCHEMA_VERSION,
  TOOLKIT_VERSION,
  TOOLKIT_VERSIONS,
  BUILD_LIMITS,
  BUILD_PROFILES,
  LINE_BUILD_OPTIONS,
  LINE_REFUSED_RECIPES,
} from "./contract.mjs";
import { RECIPE_COST, recipeV1 } from "./recipes-v1.mjs";
import { SOURCE_PINS } from "./provenance-v1.mjs";
export { SOURCE_PINS } from "./provenance-v1.mjs";
export { illustrationDocument } from "./native-file.mjs";
import { sha256 } from "./hash.mjs";
export {
  BUILD_SCHEMA,
  BUILD_SCHEMA_VERSION,
  TOOLKIT_VERSION,
  TOOLKIT_VERSIONS,
  THEME_PROFILE,
  BUILD_LIMITS,
  BUILD_PROFILES,
} from "./contract.mjs";
const bytes = (s) => new TextEncoder().encode(s).length;
const compare = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const failure = (code, path, message) => ({
  ok: false,
  normalizedInput: null,
  diagnostics: [{ code, path, message }],
});

/** Copy JSON data without invoking getters/toJSON; bound traversal before schema compilation/geometry. */
function jsonData(input) {
  let nodes = 0,
    chars = 0;
  const active = new Set();
  const visit = (value, depth) => {
    if (++nodes > BUILD_LIMITS.inputNodes || depth > BUILD_LIMITS.inputDepth)
      throw new Error("Input nesting or node budget exceeded.");
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new Error("Numbers must be finite.");
      return Object.is(value, -0) ? 0 : value;
    }
    if (typeof value === "string") {
      chars += value.length;
      if (chars > BUILD_LIMITS.inputBytes)
        throw new Error("Input text budget exceeded.");
      if (
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|[\uFFFE\uFFFF]/u.test(
          value,
        )
      )
        throw new Error("Input must contain valid Unicode text.");
      return value;
    }
    if (typeof value !== "object")
      throw new Error("Input must be plain JSON data.");
    const array = Array.isArray(value);
    if (
      Object.getPrototypeOf(value) !==
        (array ? Array.prototype : Object.prototype) &&
      !(Object.getPrototypeOf(value) === null && !array)
    )
      throw new Error("Input must contain plain objects and arrays.");
    if (active.has(value)) throw new Error("Cyclic input is not supported.");
    active.add(value);
    const keys = Reflect.ownKeys(value);
    if (keys.length > BUILD_LIMITS.inputNodes)
      throw new Error("Input object budget exceeded.");
    const result = array ? [] : {};
    if (array && value.length > BUILD_LIMITS.inputNodes)
      throw new Error("Input array budget exceeded.");
    for (const key of keys) {
      if (array && key === "length") continue;
      if (
        typeof key !== "string" ||
        ["__proto__", "constructor", "prototype"].includes(key)
      )
        throw new Error("Unsupported input key.");
      if (array && !/^(0|[1-9][0-9]*)$/.test(key))
        throw new Error("Arrays must contain only indexed values.");
      chars += key.length;
      if (chars > BUILD_LIMITS.inputBytes)
        throw new Error("Input text budget exceeded.");
      const property = Object.getOwnPropertyDescriptor(value, key);
      if (!property.enumerable || !Object.hasOwn(property, "value"))
        throw new Error("Accessors and hidden properties are not JSON data.");
      result[key] = visit(property.value, depth + 1);
    }
    if (array && keys.length !== value.length + 1)
      throw new Error("Sparse arrays are not JSON data.");
    active.delete(value);
    return result;
  };
  const copy = visit(input, 0);
  if (bytes(JSON.stringify(copy)) > BUILD_LIMITS.inputBytes)
    throw new Error("Input exceeds the UTF-8 byte budget.");
  return copy;
}

/** Validate and normalize the closed v1 input. Does not mutate the caller's data. */
export function validateBuildInput(input) {
  let data;
  try {
    data = jsonData(input);
  } catch (error) {
    return failure("invalid-input", "", error.message);
  }
  if (data && !Array.isArray(data) && typeof data === "object") {
    // DG-358: toolkit 1.1.0 reads the 1.0.0 input unchanged; only the file colours moved.
    for (const [key, expected] of Object.entries({
      schemaVersion: [BUILD_SCHEMA_VERSION],
      toolkitVersion: TOOLKIT_VERSIONS,
    })) {
      if (Object.hasOwn(data, key) && !expected.includes(data[key]))
        return failure(
          "unsupported-version",
          `/${key}`,
          `Supported ${key}: ${expected.join(", ")}.`,
        );
    }
  }
  if (
    data &&
    typeof data === "object" &&
    Object.hasOwn(data, "themeProfile") &&
    !BUILD_PROFILES.includes(data.themeProfile)
  )
    return failure(
      "unsupported-version",
      "/themeProfile",
      `Supported theme profiles: ${BUILD_PROFILES.join(", ")}.`,
    );
  const schemaErrors = schemaDiagnostics(data);
  if (schemaErrors.length)
    return { ok: false, normalizedInput: null, diagnostics: schemaErrors };
  let count = 0,
    leaves = 0,
    cost = 0,
    emphasis = 0;
  const ids = new Set();
  const diagnostics = [];
  const add = (code, path, message) =>
    diagnostics.push({ code, path, message });
  // DG-471: the line options belong to the line profile, which draws no dashboard.
  const line = data.themeProfile === LINE_PROFILE;
  if (!line)
    for (const key of LINE_BUILD_OPTIONS)
      if (Object.hasOwn(data, key))
        add(
          "profile-option",
          `/${key}`,
          `${key} is an option of ${LINE_PROFILE} only.`,
        );
  const normalize = (items, depth, path) =>
    items
      .map((item, i) => {
        const here = `${path}/${i}`;
        count++;
        if (ids.has(item.id))
          add(
            "duplicate-id",
            `${here}/id`,
            "Part IDs must be globally unique, including groups.",
          );
        ids.add(item.id);
        if (depth > BUILD_LIMITS.assemblyDepth)
          add("complexity-limit", here, "Assembly depth exceeds 3 levels.");
        if (item.children)
          return {
            id: item.id,
            ...(item.title ? { title: item.title } : {}),
            ...(item.documentation
              ? { documentation: item.documentation }
              : {}),
            children: normalize(item.children, depth + 1, `${here}/children`),
          };
        leaves++;
        cost += RECIPE_COST[item.recipe];
        if (line && LINE_REFUSED_RECIPES.includes(item.recipe))
          add(
            "line-recipe",
            `${here}/recipe`,
            `Recipe ${item.recipe} carries text and charts; a figure under ${LINE_PROFILE} stays wordless.`,
          );
        if (item.emphasis) emphasis++;
        return {
          id: item.id,
          ...(item.title ? { title: item.title } : {}),
          ...(item.documentation ? { documentation: item.documentation } : {}),
          recipe: item.recipe,
          version: item.version,
          at: item.at,
          radius: item.radius ?? PROFILE_RADIUS[data.themeProfile],
          emphasis: item.emphasis ?? false,
          hover: item.hover ?? "none",
          ...(item.motion ? { motion: item.motion } : {}),
          ...(item.values ? { values: item.values } : {}),
        };
      })
      .sort(compare);
  const parts = normalize(data.parts, 1, "/parts");
  if (
    count > BUILD_LIMITS.parts ||
    leaves > BUILD_LIMITS.leaves ||
    cost > BUILD_LIMITS.solids
  )
    add(
      "complexity-limit",
      "/parts",
      `Build exceeds the ${BUILD_LIMITS.parts}-part, ${BUILD_LIMITS.leaves}-recipe or ${BUILD_LIMITS.solids}-solid budget.`,
    );
  if (emphasis > 1)
    add("emphasis-limit", "/parts", "Only one recipe may carry emphasis.");
  if (line && emphasis === 0)
    add(
      "line-hero",
      "/parts",
      `A figure under ${LINE_PROFILE} has one hero: set emphasis on one recipe.`,
    );
  if (line && cost > LINE_LOOK.solids && data.dense !== true)
    add(
      "line-dense",
      "/dense",
      `${cost} solids is more than ${LINE_LOOK.solids}: a figure under ${LINE_PROFILE} that dense must say so (dense: true).`,
    );
  if (diagnostics.length)
    return { ok: false, normalizedInput: null, diagnostics };
  return {
    ok: true,
    diagnostics: [],
    normalizedInput: {
      schemaVersion: BUILD_SCHEMA_VERSION,
      toolkitVersion: TOOLKIT_VERSION,
      themeProfile: data.themeProfile,
      // DG-471: a line build records its hero drawing and its dense flag; no other profile has them.
      ...(line
        ? { hero: data.hero ?? DEFAULT_HERO, dense: data.dense ?? false }
        : {}),
      title: data.title,
      source: data.source,
      parts,
    },
  };
}

/** The recipe of the leaf `id` among normalized `parts`. */
function findRecipe(parts, id) {
  for (const n of parts) {
    if (n.id === id) return n.recipe;
    if (n.children) {
      const found = findRecipe(n.children, id);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * Build normalized SVG/sidecar, or diagnostics with no partial asset. Full native audit is a
 * separate boundary check. DG-358 (toolkit 1.1.0): `options.palette` is the seven backup colours
 * (`#RRGGBB`) the file carries behind its tokens, taken from the theme in use by the caller
 * (`src/themes/drawing-palette.mjs`); absent, the toolkit's neutral defaults for the profile. The
 * sidecar records it.
 */
export function buildIllustration(input, options = {}) {
  const validation = validateBuildInput(input);
  if (!validation.ok) return { ...validation, svg: null, sidecar: null };
  const normalizedInput = validation.normalizedInput;
  let palette;
  try {
    palette = readFilePalette(
      options?.palette ??
        (normalizedInput.themeProfile === BRAND_PROFILE
          ? BRAND_LIGHT
          : normalizedInput.themeProfile === LINE_PROFILE
            ? { ...THEMES.light, ...LINE_THEMES.light }
            : THEMES.light),
    );
  } catch (error) {
    return {
      ...failure("invalid-palette", "", error.message),
      svg: null,
      sidecar: null,
    };
  }
  try {
    const camera = iso();
    const leaves = [];
    const make = (item) => {
      if (item.children)
        return group(camera, {
          id: item.id,
          parts: item.children.map(make),
          hover: "none",
        });
      const p = recipeV1(camera, item, normalizedInput.themeProfile);
      leaves.push(p);
      return p;
    };
    const parts = normalizedInput.parts.map(make);
    // Native world boxes, not a second geometry engine. Check every leaf even inside groups.
    for (let i = 0; i < leaves.length; i++)
      for (let j = i + 1; j < leaves.length; j++) {
        const a = leaves[i],
          b = leaves[j];
        if (
          [0, 1, 2].every(
            (k) =>
              Math.min(a.box[k + 3], b.box[k + 3]) -
                Math.max(a.box[k], b.box[k]) >
              0.5,
          )
        )
          return {
            ...failure(
              "overlap",
              "/parts",
              `Parts ${a.id} and ${b.id} occupy the same space.`,
            ),
            svg: null,
            sidecar: null,
          };
      }
    const line = normalizedInput.themeProfile === LINE_PROFILE;
    const { svg: nativeSvg, meta } = render(parts, {
      camera,
      title: normalizedInput.title,
      family: "technical-assembly",
      source: normalizedInput.source,
      // DG-471: a line build is drawn by `render` alone, which counts the solids it draws.
      ...(line
        ? {
            profile: LINE_PROFILE,
            hero: normalizedInput.hero,
            dense: normalizedInput.dense,
          }
        : {}),
    });
    // The sidecar's solid count is what the audit's dense rule reads: it must be the recipes' own.
    const solids = leaves.reduce(
      (n, p) => n + RECIPE_COST[findRecipe(normalizedInput.parts, p.id)],
      0,
    );
    if (line && meta.line?.solids !== solids)
      throw new Error(
        `the line record counts ${meta.line?.solids} solids, the recipes ${solids}`,
      );
    const svg = applyFilePalette(
      applyBuildProfile(nativeSvg, normalizedInput.themeProfile),
      palette,
    );
    const canonicalInput = JSON.stringify(normalizedInput);
    const sidecar = {
      ...meta,
      authoring: {
        schemaVersion: BUILD_SCHEMA_VERSION,
        toolkitVersion: TOOLKIT_VERSION,
        themeProfile: normalizedInput.themeProfile,
        palette: { ...palette },
        sourcePins: SOURCE_PINS,
        sourceHash: `sha256:${sha256(canonicalInput)}`,
        svgHash: `sha256:${sha256(svg)}`,
        recipes: leaves
          .map((p) => p.id)
          .sort()
          .map((id) => {
            const find = (nodes) => {
              for (const n of nodes) {
                if (n.id === id) return n;
                if (n.children) {
                  const found = find(n.children);
                  if (found) return found;
                }
              }
            };
            const item = find(normalizedInput.parts);
            return { id, recipe: item.recipe, version: item.version };
          }),
      },
    };
    if (
      bytes(svg) > BUILD_LIMITS.svgBytes ||
      (svg.match(/<[a-z]/g) ?? []).length > BUILD_LIMITS.elements ||
      bytes(JSON.stringify(sidecar)) > BUILD_LIMITS.sidecarBytes
    )
      return {
        ...failure(
          "output-limit",
          "",
          "Native SVG or sidecar exceeds the output budget.",
        ),
        svg: null,
        sidecar: null,
      };
    const audit = auditIllustration(svg, { meta: sidecar });
    if (audit.findings.length)
      return {
        ok: false,
        svg: null,
        sidecar: null,
        normalizedInput: null,
        diagnostics: audit.findings.map((f) => ({
          code: `audit-${f.rule}`,
          path: f.part ? `/parts/${f.part}` : "",
          message: f.message,
        })),
      };
    return { ok: true, svg, sidecar, normalizedInput, diagnostics: [] };
  } catch (error) {
    return {
      ...failure("build-failed", "", error.message),
      svg: null,
      sidecar: null,
    };
  }
}
