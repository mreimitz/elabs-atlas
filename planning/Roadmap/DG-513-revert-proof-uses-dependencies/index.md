# Revert proof uses dependencies that match the tree under test

## Concepts

* [Revert proof uses dependencies that match the tree under test](item.md) - The next-wp revert proof (.claude/skills/next-wp/scripts/revert-proof.mjs) runs a branch's tests in a throwaway tree whose installed packages match that branch's lockfile, so a branch that adds a dependency is proven or refuted instead of reported fails-at-head.
