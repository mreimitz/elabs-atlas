# DB suites build the managed engine bundle when it is missing or stale

## Concepts

* [DB suites build the managed engine bundle when it is missing or stale](item.md) - Before any DB suite or unit-test run that loads the private content engine, the gate and the DB suite runner build the engine bundle when it is absent or no longer matches its sources, so a fresh worktree never fails tests for want of a build step.
