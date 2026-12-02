# Read-models DB suite: XID bump too small when it runs alone or first Update Log

## 2026-12-02

* **Initialization**: Created roadmap item [item.md](item.md).
* **Reproduced and fixed (test only).** Alone on 531a5d42, subtest 21 failed: the fresh server stood at 1727 after the restore, past the proposal's creation xid 1682. The subtest now measures a full restore's cost on the fresh server with a probe restore and allocates source IDs past its current ID plus twice that cost plus 500. Alone after the fix: 22 of 22 pass. Whole-run proof left to the test supervisor.
