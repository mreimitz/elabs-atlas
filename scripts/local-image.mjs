// `pnpm image:managed | image:ops | image:render | image:convert`: builds a test image under the
// tag the active pack's local settings name (`<imagePrefix>-internal-v1-test`, `-ops-test`,
// `-render-test`, `-convert-test`;
// server/local-settings.mjs). The smoke scripts read the same tags.
import { spawnSync } from "node:child_process";
import { testImageTags } from "../server/local-settings.mjs";

/** The `docker build` arguments of each test image. */
export function imageBuildArgs(kind, tags = testImageTags()) {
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
  const args = imageBuildArgs(process.argv[2]);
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
