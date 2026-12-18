// `pnpm image:managed | image:ops | image:render | image:convert | image:builder | image:local`:
// builds a test image under the tag the active pack's local settings name
// (`<imagePrefix>-internal-v1-test`, `-ops-test`, `-render-test`, `-convert-test`,
// `-builder-test`, `-local-test`; server/local-settings.mjs and localImageTags in
// scripts/image-labels.mjs). The smoke scripts read the same tags.
// `local` (atlas-local, DG-528) is infra/local/Dockerfile on top of the web image tagged
// `tags.managed` (build it first with `pnpm image:managed`): the web image is passed in as the
// `runtime` build context, so the local image inherits its labels and baked release name and
// takes no label arguments of its own.
// The web, ops, render, convert and builder builds also pass the contract A4 label values as
// build arguments. ATLAS_PACK is the host-resolved pack id: it labels the image and, in the web build
// stage, also selects the bundled pack, so label and bundle agree by construction. The builder
// carries only the neutral pack and is labelled so (BUILDER_PACK).
import { spawnSync } from "node:child_process";
import {
  BUILDER_PACK,
  labelBuildArgs,
  localBuildLabels,
  localImageTags,
} from "./image-labels.mjs";

/**
 * The `docker build` arguments of each test image. With `labels` (`{facts, created, pack}`
 * from localBuildLabels), the web, ops, render, convert and builder images also get the
 * contract A4 label build arguments (scripts/image-labels.mjs), the convert image since it is
 * published with every release (DG-578); the local image inherits the web image's (it is
 * built on `tags.managed`). The
 * builder is always labelled with BUILDER_PACK, whatever pack the host resolved: it carries
 * only the neutral pack.
 */
export function imageBuildArgs(kind, tags = localImageTags(), labels = null) {
  const args = plainBuildArgs(kind, tags);
  if (!args || !labels || kind === "local") return args;
  const values =
    kind === "builder" ? { ...labels, pack: BUILDER_PACK } : labels;
  return [...args.slice(0, -1), ...labelBuildArgs(values.facts, values), "."];
}

function plainBuildArgs(kind, tags) {
  switch (kind) {
    case "managed":
      return ["build", "--tag", tags.managed, "."];
    case "ops":
      return ["build", "--target", "ops", "--tag", tags.ops, "."];
    case "builder":
      return ["build", "--target", "builder", "--tag", tags.builder, "."];
    case "render":
      return [
        "build",
        "--file",
        "services/render/Dockerfile",
        "--tag",
        tags.render,
        ".",
      ];
    case "convert":
      return [
        "build",
        "--file",
        "services/convert/Dockerfile",
        "--tag",
        tags.convert,
        ".",
      ];
    case "local":
      return [
        "build",
        "--file",
        "infra/local/Dockerfile",
        "--build-context",
        `runtime=docker-image://${tags.managed}`,
        "--tag",
        tags.local,
        ".",
      ];
    default:
      return null;
  }
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  const kind = process.argv[2];
  const labels = ["managed", "ops", "render", "convert", "builder"].includes(
    kind,
  )
    ? localBuildLabels()
    : null;
  const args = imageBuildArgs(kind, localImageTags(), labels);
  if (!args) {
    console.error(
      "Usage: node scripts/local-image.mjs managed|ops|render|convert|builder|local",
    );
    process.exitCode = 2;
  } else {
    const result = spawnSync("docker", args, { stdio: "inherit" });
    process.exitCode = result.status ?? 1;
  }
}
