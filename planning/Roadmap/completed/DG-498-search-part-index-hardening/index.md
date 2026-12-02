# Search: write-path hardening of the part index

## Concepts

* [Search: write-path hardening of the part index](item.md) - The part-index writer from DG-479 checks staged rows in a dry run, refuses or resets a stage after its flush, flushes the backfill in size-bounded chunks, and calls the write guard directly from beforeCommit; a test covers a last write with no index.
