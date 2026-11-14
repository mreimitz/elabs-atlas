import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  differences,
  treeDigest,
} from "../check-managed-image-reproducible.mjs";

async function tree(t, files) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-repro-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

test("equal trees digest equally, whatever the modification times", async (t) => {
  const files = { "a.txt": "one", "dir/b.txt": "two" };
  const first = await tree(t, files);
  const second = await tree(t, files);
  await utimes(join(second, "a.txt"), new Date(0), new Date(0));
  const a = await treeDigest(first);
  const b = await treeDigest(second);
  assert.equal(a.digest, b.digest);
  assert.deepEqual(differences(a, b), []);
});

test("content, name, executable bit, extra file and link target all change the digest", async (t) => {
  const base = await tree(t, { "a.txt": "one", "dir/b.txt": "two" });
  const reference = (await treeDigest(base)).digest;
  const variants = {
    content: async (dir) => writeFile(join(dir, "a.txt"), "ONE"),
    extra: async (dir) => writeFile(join(dir, "dir/c.txt"), ""),
    executable: async (dir) => chmod(join(dir, "a.txt"), 0o755),
    link: async (dir) => symlink("a.txt", join(dir, "l")),
  };
  for (const [name, change] of Object.entries(variants)) {
    const dir = await tree(t, { "a.txt": "one", "dir/b.txt": "two" });
    await change(dir);
    const changed = await treeDigest(dir);
    assert.notEqual(changed.digest, reference, name);
    assert.ok(differences(await treeDigest(base), changed).length > 0, name);
  }
  const renamed = await tree(t, { "a.txt": "one", "dir/c.txt": "two" });
  assert.notEqual((await treeDigest(renamed)).digest, reference);
});
