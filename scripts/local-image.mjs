// `pnpm image:managed | image:ops | image:render | image:convert`: builds a test image under the
// tag the active pack's local settings name (`<imagePrefix>-internal-v1-test`, `-ops-test`,
// `-render-test`, `-convert-test`;
// server/local-settings.mjs). The smoke scripts read the same tags.
// The web, ops and render builds also pass the contract A4 label values as build arguments.
// ATLAS_PACK is the host-resolved pack id: it labels the image and, in the web build stage, also
// selects the bundled pack, so label and bundle agree by construction.
import { spawnSync } from "node:child_process";
import { testImageTags } from "../server/local-settings.mjs";
import { labelBuildArgs, localBuildLabels } from "./image-labels.mjs";

/**
 * The `docker build` arguments of each test image. With `labels` (`{facts, created, pack}`
 * from localBuildLabels), the web, ops and render images also get the contract A4 label
 * build arguments (scripts/image-labels.mjs); the convert image carries none.
 */
export function imageBuildArgs(kind, tags = testImageTags(), labels = null) {
  const args = plainBuildArgs(kind, tags);
  if (!args || !labels || kind === "convert") return args;
  return [...args.slice(0, -1), ...labelBuildArgs(labels.facts, labels), "."];
}

function plainBuildArgs(kind, tags) {
  switch (kind) {
    case "managed":
      return ["build", "--tag", tags.managed, "."];
    case "ops":
      return ["build", "--target", "ops", "--tag", tags.ops, "."];
    case "render":
      return [
        "build",
        "--file",
        "render-service/Dockerfile",
        "--tag",
        tags.render,
        ".",
      ];
    case "convert":
      return [
        "build",
        "--file",
        "convert-service/Dockerfile",
        "--tag",
        tags.convert,
        ".",
      ];
    default:
      return null;
  }
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  const kind = process.argv[2];
  const args = imageBuildArgs(
    kind,
    testImageTags(),
    ["managed", "ops", "render"].includes(kind) ? localBuildLabels() : null,
  );
  if (!args) {
    console.error(
      "Usage: node scripts/local-image.mjs managed|ops|render|convert",
    );
    process.exitCode = 2;
  } else {
    const result = spawnSync("docker", args, { stdio: "inherit" });
    process.exitCode = result.status ?? 1;
  }
}
