# History paging survives unrelated tenant changes

## Concepts

* [History paging survives unrelated tenant changes](item.md) - A document's History list keeps paging while other people create documents or sign in elsewhere in the tenant: an open history cursor is refused only by a change that can alter that document's history or who may read it, not by the tenant-wide policy epoch.
