# DB suites run in the full run's order when selected

## Concepts

* [DB suites run in the full run's order when selected](item.md) - A --suite selection of the DB integration suites (as the gate passes for the suites a change reaches) runs in the full run's order, whatever order the names come in, so a suite that checks the database before a migration never runs after one that migrated it.
