# Large and faulty stories save quickly Update Log

## 2027-01-02

* **Delivered**: line starts are computed once per text, and the cleaner records where the last backtick run of each length starts; tags, brackets, wrappers and blanks that never close are read once. Output is unchanged. Containers nest at most 64 deep (L-006, with its line). At most 1,000 findings are listed, in text order: 999 and one without a code that says how many more there are; what refuses a save or an approval is unchanged. Circular slide embeds are found in one reading, also for slides without an id. Built before this number existed; its four commits carry a placeholder in their titles.
* **Known limits**: a story nested 65 deep or more is refused at its next save. The error count counts listed findings only. The cleaner and the compiler read odd tags differently. L-311, L-313, L-315, L-316 and L-317 are missing from the list of finding codes. A stored story with circular embeds opens and can be published as it is; the circle must go before the next save, and the MCP check of a text does not report it.
* **Open, noted only**: three further patterns can still be slow on contrived text, in `server/managed/story-icons.mjs`, `src/document-export/figure-files.ts` and `src/spec/markdown-search-fields.ts`.
* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 moved or dropped step(s) ticked. (task board waived)
