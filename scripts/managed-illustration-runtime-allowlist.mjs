/** Exact src tree check shared by the image smoke and filesystem-only tests.
 * Self-contained so the smoke can serialize it into the unprivileged container.
 * expectedFiles comes from the repository's reviewed native import closure.
 */
export function assertIllustrationRuntimeTree(fs, assert, root, expectedFiles) {
  assert.ok(Array.isArray(expectedFiles) && expectedFiles.length > 0);
  assert.equal(new Set(expectedFiles).size, expectedFiles.length);
  for (const file of expectedFiles)
    assert.match(
      file,
      /^src\/illustration\/(?:authoring|kit)\/[a-z0-9-]+\.mjs$/,
    );
  assert.ok(expectedFiles.includes("src/illustration/authoring/index.mjs"));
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
