/**
 * The edition image (contracts C3 and C6, DG-393): the build arguments the template Dockerfile
 * (`edition-template/Dockerfile`) takes, the labels they set, the check its build stage runs
 * on them, and the image tag. Every value comes from `atlas.edition.json`, the pack's
 * `pack.json` and the builder's own release facts (`atlas version`); nothing is typed by hand.
 * Reads no network.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { EDITION_FILE } from "./edition-check.mjs";

/**
 * The labels of the edition image with the build argument that carries each: the eight of
 * contract A4 (the Atlas release the builder is), then the three of contract C3. The argument
 * names differ from the builder's baked ATLAS_* environment, which would shadow a build
 * argument of the same name inside the build stage.
 */
export const EDITION_LABELS = Object.freeze([
  { label: "org.opencontainers.image.version", arg: "LABEL_VERSION" },
  { label: "org.opencontainers.image.revision", arg: "LABEL_REVISION" },
  { label: "org.opencontainers.image.created", arg: "LABEL_CREATED" },
  { label: "org.opencontainers.image.source", arg: "LABEL_SOURCE" },
  { label: "org.atlas.build", arg: "LABEL_BUILD" },
  { label: "org.atlas.pack-contract", arg: "LABEL_PACK_CONTRACT" },
  { label: "org.atlas.schema", arg: "LABEL_SCHEMA" },
  { label: "org.atlas.pack", arg: "LABEL_PACK" },
  { label: "org.atlas.edition", arg: "LABEL_EDITION" },
  { label: "org.atlas.edition.version", arg: "LABEL_EDITION_VERSION" },
  { label: "org.atlas.edition.atlas-range", arg: "LABEL_EDITION_ATLAS_RANGE" },
]);

/** The two base images the Dockerfile's FROM lines take, from `atlas.builder` and `atlas.runtime`. */
export const FROM_ARGS = Object.freeze(["ATLAS_BUILDER", "ATLAS_RUNTIME"]);

/** The one label whose value is the build moment; the check tests its shape only. */
const CREATED_ARG = "LABEL_CREATED";
const CREATED = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const EDGE = /^\d+\.\d+\.\d+-edge\./;

/**
 * Read the declaration at `path` (the edition folder or its `atlas.edition.json`) and the
 * `atlas` range of the pack it names. Run after `checkEdition` passed: a missing file throws.
 * @param {string} path
 * @returns {{declaration: object, range: string}}
 */
export function readEdition(path) {
  const given = resolve(path);
  const isFile = existsSync(given) && statSync(given).isFile();
  const dir = isFile ? resolve(given, "..") : given;
  const declaration = JSON.parse(
    readFileSync(isFile ? given : join(dir, EDITION_FILE), "utf8"),
  );
  const pack = JSON.parse(
    readFileSync(join(dir, declaration.pack, "pack.json"), "utf8"),
  );
  return { declaration, range: pack.atlas };
}

/** The release facts the labels need; a builder without one of them is no release builder. */
const FACT_KEYS = [
  "version",
  "commit",
  "build",
  "source",
  "packContract",
  "schema",
  "runtimeBase",
];

function missingFacts(facts) {
  return FACT_KEYS.filter(
    (key) => facts?.[key] === null || facts?.[key] === undefined,
  );
}

/**
 * The build arguments of one edition image, in order: `[name, value]` pairs, the FROM
 * arguments first. `facts` is `atlas version` of the builder, `created` the build time.
 */
export function editionBuildArgs({ declaration, range, facts, created }) {
  const values = {
    ATLAS_BUILDER: declaration.atlas.builder,
    ATLAS_RUNTIME: declaration.atlas.runtime,
    LABEL_VERSION: facts.version,
    LABEL_REVISION: facts.commit,
    LABEL_CREATED: created,
    LABEL_SOURCE: facts.source,
    LABEL_BUILD: facts.build,
    LABEL_PACK_CONTRACT: `${facts.packContract.oldest}-${facts.packContract.current}`,
    LABEL_SCHEMA: String(facts.schema),
    LABEL_PACK: declaration.edition,
    LABEL_EDITION: declaration.edition,
    LABEL_EDITION_VERSION: declaration.version,
    LABEL_EDITION_ATLAS_RANGE: range,
  };
  return [...FROM_ARGS, ...EDITION_LABELS.map(({ arg }) => arg)].map((name) => [
    name,
    values[name],
  ]);
}

/** The edition image tag of contract C6: `<image>:<edition version>-atlas<atlas version>`. */
export function editionTag(declaration) {
  return `${declaration.image}:${declaration.version}-atlas${declaration.atlas.version}`;
}

/**
 * Whether the builder these facts describe is the Atlas release the declaration names.
 * A release or release-candidate builder must carry exactly `atlas.version`. An edge builder
 * (`0.0.0-edge.<commit>`) names no release: it is accepted only for a local build, with
 * `localBuilder` (ATLAS_BUILDER_LOCAL, which build.sh passes into the builder and the build),
 * and then, like the pack loader (`runningAtlasVersion`), it stands for the package version it
 * was built from, `runningVersion`. Without it an edge builder never yields a release tag.
 * Returns problems.
 */
export function builderProblems({
  declaration,
  facts,
  runningVersion,
  localBuilder = "",
}) {
  const problems = [];
  const missing = missingFacts(facts);
  if (missing.length) {
    problems.push(
      `this builder has no ${missing.join(", ")} in its release facts (atlas version); build from a released atlas-builder`,
    );
    return problems;
  }
  const declared = declaration.atlas.version;
  const edge = EDGE.test(facts.version);
  const local = typeof localBuilder === "string" && localBuilder !== "";
  if (edge && !local)
    problems.push(
      `this builder is the edge build ${facts.version}, not an Atlas release; an edge builder builds only with ATLAS_BUILDER_LOCAL set (build.sh), and its image tag then names the package version it was built from`,
    );
  const matches =
    declared === facts.version ||
    (edge && local && declared === runningVersion);
  if (!matches && !(edge && !local))
    problems.push(
      `${EDITION_FILE}: atlas.version "${declared}" is not this builder's Atlas ${facts.version}${EDGE.test(facts.version) ? ` (an edge build of ${runningVersion})` : ""}; atlas.builder names another release`,
    );
  if (declaration.atlas.runtime !== facts.runtimeBase)
    problems.push(
      `${EDITION_FILE}: atlas.runtime "${declaration.atlas.runtime}" is not this builder's runtime base "${facts.runtimeBase}"`,
    );
  return problems;
}

/**
 * The check the template's build stage runs (`atlas pack check --edition <path> --in-build`):
 * the builder is the release the declaration names, and every build argument in `env` equals
 * the value `editionBuildArgs` gives (the build time: its shape only). An edge builder passes
 * only with the build argument ATLAS_BUILDER_LOCAL, which build.sh sets with its local builder.
 * Returns problems.
 */
export function inBuildProblems({
  declaration,
  range,
  facts,
  env,
  runningVersion,
}) {
  const problems = builderProblems({
    declaration,
    facts,
    runningVersion,
    localBuilder: env.ATLAS_BUILDER_LOCAL,
  });
  if (missingFacts(facts).length) return problems;
  const expected = editionBuildArgs({
    declaration,
    range,
    facts,
    created: env[CREATED_ARG],
  });
  for (const [name, want] of expected) {
    const given = env[name];
    if (given === undefined || given === "")
      problems.push(
        `build argument ${name} is missing; build with build.sh, which reads it from ${EDITION_FILE}, the pack and the builder`,
      );
    else if (name === CREATED_ARG) {
      if (!CREATED.test(given))
        problems.push(
          `build argument ${name} "${given}" is not a UTC time (YYYY-MM-DDThh:mm:ssZ)`,
        );
    } else if (given !== want)
      problems.push(
        `build argument ${name} "${given}" is not "${want}" (${EDITION_FILE}, the pack and the builder say so)`,
      );
  }
  return problems;
}
