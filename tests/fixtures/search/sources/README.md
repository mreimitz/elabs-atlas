# Search part sources

Real sources for the documents of `../corpus.json` (DG-479, RS-38 contract 1, section 9): one
file per document and source, named `<document id>.<head|publication>.<md|yaml>`. The source's
kind is the corpus document's `kind`. `scripts/tests/search-parts.test.mjs` asserts that
`searchPartsOfText` (src/spec/search-parts.ts) yields from each file exactly the parts the corpus
lists for that document and source (type, id, label, identifiers and the folded words of the
body). These files are test data: edit one only together with the corpus entry it stands for.
