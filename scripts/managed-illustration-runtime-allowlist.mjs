/** Exact src tree check shared by the image smoke and filesystem-only tests.
 * Self-contained so the smoke can serialize it into the unprivileged container.
 * illustrationFiles comes from the repository's reviewed native import closure;
 * sharedFiles (DG-447) is the shared spec set the build stages for the managed
 * server (sharedSpecRuntimeFiles): src/spec/ and src/themes/ modules, in folders
 * too, the toolkit's palette data, (DG-476) the figure display grammar and (DG-562) the chart
 * editor's pure edits in src/chart/, (DG-608) the theme editor's role edit and colour field in
 * src/design/ the hosted MCP design facade shares. The tree holds exactly their union: any other
 * file or directory under src/ is refused.
 */
export function assertIllustrationRuntimeTree(
  fs,
  assert,
  root,
  illustrationFiles,
  sharedFiles = [],
) {
  assert.ok(Array.isArray(illustrationFiles) && illustrationFiles.length > 0);
  assert.equal(new Set(illustrationFiles).size, illustrationFiles.length);
  for (const file of illustrationFiles)
    assert.match(
      file,
      /^src\/illustration\/(?:authoring|kit|figure)\/[a-z0-9-]+\.mjs$/,
    );
  assert.ok(illustrationFiles.includes("src/illustration/authoring/index.mjs"));
  assert.ok(Array.isArray(sharedFiles));
  assert.equal(new Set(sharedFiles).size, sharedFiles.length);
  for (const file of sharedFiles)
    assert.match(
      file,
      /^src\/(?:(?:spec|themes)(?:\/[a-z0-9-]+)*|chart|design|illustration\/(?:kit|figure))\/[a-z0-9-]+\.mjs$/,
    );
  const expectedFiles = [...new Set([...illustrationFiles, ...sharedFiles])];
  const expectedDirectories = new Set(["src"]);
  for (const file of expectedFiles) {
    const segments = file.split("/");
    for (let i = 1; i < segments.length; i++)
      expectedDirectories.add(segments.slice(0, i).join("/"));
  }
  const files = [],
    directories = [];
  const visit = (path) => {
    const stat = fs.lstatSync(`${root}/${path}`);
    assert.equal(
      stat.isSymbolicLink(),
      false,
      `${path}: symlinks must not ship`,
    );
    if (stat.isDirectory()) {
      assert.ok(
        expectedDirectories.has(path),
        `${path}: unexpected source directory`,
      );
      directories.push(path);
      for (const name of fs.readdirSync(`${root}/${path}`))
        visit(`${path}/${name}`);
    } else {
      assert.ok(stat.isFile(), `${path}: only regular source modules may ship`);
      assert.ok(
        expectedFiles.includes(path),
        `${path}: outside native runtime closure`,
      );
      files.push(path);
    }
  };
  visit("src");
  assert.deepEqual(files.sort(), [...expectedFiles].sort());
  assert.deepEqual(directories.sort(), [...expectedDirectories].sort());
}
