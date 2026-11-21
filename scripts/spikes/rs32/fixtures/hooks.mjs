import { existsSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
export async function resolve(specifier, context, next) {
  if (
    (specifier.startsWith(".") || specifier.startsWith("/")) &&
    context.parentURL
  ) {
    const base = path.resolve(
      path.dirname(fileURLToPath(context.parentURL)),
      specifier,
    );
    const tries = [
      base,
      base + ".ts",
      base + ".tsx",
      base + ".mjs",
      base + ".js",
      path.join(base, "index.ts"),
    ];
    for (const t of tries)
      if (existsSync(t) && statSync(t).isFile())
        return next(pathToFileURL(t).href, context);
  }
  return next(specifier, context);
}
