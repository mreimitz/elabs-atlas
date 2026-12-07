# Hosted reads decide access once per request and read in sets

## Concepts

* [Hosted reads decide access once per request and read in sets](item.md) - A hosted read loads the actor's effective folder roles once per request from a tree cached per policy epoch, evaluates the unchanged policy in memory for every item, reads candidate rows in sets with readability pushed into the candidate query, memoizes repository reads in every transaction kind, and replaces per-row size statements with count caps for fixed-shape rows; every measured route meets its RS-28 target budget and a differential test proves the new path answers exactly like the per-item path.
