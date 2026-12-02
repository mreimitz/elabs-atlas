# Read-models DB suite: XID bump too small when it runs alone or first

## Concepts

* [Read-models DB suite: XID bump too small when it runs alone or first](item.md) - Subtest 21 of scripts/integration/managed-workflow-read-models.test.mjs (the full logical restore that preserves metadata and proposal seals through a naturally allocated historical XID collision) passes whatever order the DB suites run in, including when the suite runs alone or first.
