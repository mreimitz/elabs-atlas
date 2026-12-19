# Table edits at 1,000 a second

## Concepts

* [Table edits at 1,000 a second](item.md) - A table keeps 1,000 single-cell edits a second on the reference machine (16 browser sessions, database limited to 2 CPUs), with no edit answered 503 at first try, by halving the database CPU each edit spends (about 4 ms measured, 2 ms needed).
