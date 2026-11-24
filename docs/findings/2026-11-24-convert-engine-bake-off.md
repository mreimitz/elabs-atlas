# Convert engine bake-off: MarkItDown, OpenDataLoader and Docling over ten PDFs (2026-11-24)

**Verdict: Docling scores highest (50 of 60), OpenDataLoader second (42), MarkItDown last (17).**
Docling is the only engine with clean tables on every file, correct column order everywhere and
working OCR; it writes every heading at one level, needs about 1.7 GB of install and 1.2 to 6.6
GiB of memory per run, and is 10 to 35 times slower than OpenDataLoader. OpenDataLoader is small
and fast and keeps heading levels, but takes them from font size, so they are often wrong, and it
has no OCR without its hybrid mode. MarkItDown finds no heading in any PDF. This is the first
milestone of DG-388 (file import through a convert service); **the engine choice and D2 (keep the
uploaded source file or discard it) are the owner's and stay open.**

## How it was run

- **Engines**, each from its official PyPI package in its own throwaway virtual environment
  (Python 3.12, outside the repository), all with default settings:
  - MarkItDown 0.1.9 with its `[pdf]` extra (pdfminer.six and pdfplumber);
  - opendataloader-pdf 2.5.24 (a Python wrapper around a Java jar; Java 21 on this machine), local
    mode; its hybrid mode, which calls a Docling backend, was not tested;
  - docling 2.152.0 with its default PDF pipeline (layout model `docling-layout-heron`,
    TableFormer, RapidOCR), models fetched once on first run.
- **Inputs:** ten real PDFs supplied by the owner, named P1 to P10 here by kind; their text is not
  reproduced. Contents were treated as data only.

  | File | Kind                                  | Pages | Notes                                       |
  | ---- | ------------------------------------- | ----- | ------------------------------------------- |
  | P1   | analyst / vendor whitepaper (A4)      | 23    | 45 bookmarks, ranking table, running footer |
  | P2   | consulting brief                      | 8     | two columns, one chart                      |
  | P3   | analyst slide deck (16:9)             | 21    | one results table                           |
  | P4   | vendor slide deck                     | 51    | diagram-heavy                               |
  | P5   | creative brief (1920 × 1080)          | 60    | image-heavy                                 |
  | P6   | vendor slide deck                     | 21    | 25 bookmarks                                |
  | P7   | solution design / system requirements | 8     | tables, 16 bookmarks                        |
  | P8   | solution design                       | 10    | contents page, comparison table, numbered   |
  | P9   | brochure                              | 6     | lists                                       |
  | P10  | study report                          | 12    | three-column pages, charts, 6 bookmarks     |

- **No scanned page in the set.** Every page of all ten files has a text layer (short-text pages
  included). To test OCR, page 2 of P8 (its contents page) was rasterised at 150 dpi in grey,
  rotated 0.8°, slightly blurred and saved as a one-page PDF with no text layer; each engine
  converted that page and the result was compared word by word with P8's own text layer.
- **Measurement:** each file converted in a fresh process (`python -I`), under
  `/usr/bin/time -l` for peak resident memory (the Java child process included), with outbound
  network denied by `sandbox-exec` and `HF_HUB_OFFLINE=1`. Conversion time excludes the
  engine's start-up (MarkItDown about 0.2 to 0.5 s; Docling about 5 to 8 s of model loading per
  process). Machine: Apple M4 Max, 16 cores, 64 GB, macOS.
- **Scoring by hand, 0 to 2, one rater**, reading each Markdown output against the PDF:
  - **Headings:** 2 = the tree matches the source at the top two levels; 1 = headings mostly found
    but levels flat or wrong, or spurious headings; 0 = none or mostly wrong.
  - **Tables:** 2 = every real table clean and no fake tables (a file with no table scores 2 when
    no fake table is made); 1 = some tables broken or some fake tables; 0 = tables lost or
    unusable, or many fake tables.
  - **Reading order:** 2 = correct; 1 = blocks intact but out of order; 0 = lines interleaved or
    text glued together.

## Scores

| File       | MarkItDown (H / T / O) | OpenDataLoader (H / T / O) | Docling (H / T / O)   |
| ---------- | ---------------------- | -------------------------- | --------------------- |
| P1         | 0 / 0 / 2              | 1 / 1 / 2                  | 1 / 2 / 2             |
| P2         | 0 / 2 / 1              | 1 / 1 / 2                  | 1 / 2 / 2             |
| P3         | 0 / 1 / 2              | 1 / 0 / 2                  | 1 / 2 / 2             |
| P4         | 0 / 0 / 1              | 1 / 1 / 2                  | 1 / 2 / 2             |
| P5         | 0 / 0 / 1              | 0 / 2 / 2                  | 1 / 2 / 2             |
| P6         | 0 / 0 / 1              | 1 / 0 / 2                  | 1 / 2 / 2             |
| P7         | 0 / 1 / 2              | 2 / 2 / 2                  | 1 / 2 / 2             |
| P8         | 0 / 0 / 1              | 1 / 2 / 2                  | 1 / 2 / 2             |
| P9         | 0 / 2 / 0              | 1 / 2 / 2                  | 1 / 2 / 2             |
| P10        | 0 / 0 / 0              | 1 / 2 / 1                  | 1 / 2 / 2             |
| **Totals** | **0 / 6 / 11 = 17**    | **10 / 13 / 19 = 42**      | **10 / 20 / 20 = 50** |

H = heading tree, T = tables, O = reading order; maximum 60 per engine.

**OCR on the synthetic scanned page:**

| Engine         | Result                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| MarkItDown     | empty output                                                                                                                                   |
| OpenDataLoader | an image reference only, no text                                                                                                               |
| Docling        | 88 % of the page's words recovered, 97 % precision; contents rendered as a table, a few joined words, page numbers detached from their entries |

## Times, memory and output size

Conversion time in seconds per file (start-up excluded):

| Engine         | P1   | P2   | P3   | P4    | P5    | P6   | P7   | P8   | P9   | P10  | Total |
| -------------- | ---- | ---- | ---- | ----- | ----- | ---- | ---- | ---- | ---- | ---- | ----- |
| MarkItDown     | 1.58 | 0.55 | 0.28 | 0.68  | 8.14  | 0.59 | 0.30 | 0.44 | 0.49 | 0.56 | 13.6  |
| OpenDataLoader | 3.24 | 0.96 | 1.18 | 7.32  | 30.46 | 2.68 | 0.80 | 0.47 | 1.20 | 1.28 | 49.6  |
| Docling        | 67.7 | 8.3  | 15.7 | 112.5 | 173.2 | 48.2 | 6.5  | 2.7  | 12.2 | 17.0 | 464   |

Peak resident memory (MiB) and Markdown size (KiB), P1 to P10:

| Engine         | Peak memory (MiB)                                                   | Markdown (KiB)                                                     |
| -------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| MarkItDown     | 110 / 107 / 100 / 122 / 175 / 107 / 104 / 103 / 113 / 109           | 54.5 / 14.4 / 11.4 / 27.0 / 21.8 / 13.6 / 14.0 / 22.2 / 8.5 / 30.1 |
| OpenDataLoader | 697 / 239 / 314 / 1129 / 1680 / 940 / 222 / 135 / 198 / 270         | 52.8 / 14.7 / 11.6 / 42.1 / 23.0 / 15.1 / 9.7 / 21.0 / 7.9 / 29.1  |
| Docling        | 3571 / 4287 / 3831 / 2910 / 6605 / 4341 / 2844 / 1216 / 3074 / 3157 | 59.0 / 15.0 / 9.7 / 22.9 / 17.5 / 8.4 / 15.4 / 24.4 / 7.8 / 28.3   |

- **Docling without a GPU:** forced to CPU with 4 threads (`DOCLING_DEVICE=cpu`,
  `DOCLING_NUM_THREADS=4`), P1 took 54.5 s and P7 6.3 s, against 67.7 s and 6.5 s at the default
  setting; it needs no GPU. Its first run, which downloads the models, took 70 s.
- **Pictures:** OpenDataLoader writes every picture next to the Markdown by default: 326 MB over
  the ten files, 270 MB of PNGs for P5 alone (a 21 MB PDF), 311 pictures for P4. Docling, as
  run, writes an `<!-- image -->` placeholder per picture. MarkItDown writes no pictures. Picture
  quality was not compared.

## Install, licence and runtime needs

| Engine         | Install size                                                                                                            | Licence (from the licence files)                                                                                                                                                                                                   | Python                | GPU | Network at run time                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --- | ----------------------------------------------------------- |
| MarkItDown     | 160 MB of packages, no models                                                                                           | MIT (LICENSE at tag v0.1.9, "Copyright (c) Microsoft Corporation"; the wheel itself carries only the MIT licence expression); dependencies permissive                                                                              | >=3.10, <3.15         | no  | none                                                        |
| OpenDataLoader | 24 MB of packages, plus a Java 11+ runtime (this Mac's full JDK 21: 331 MB; a JRE-only image not measured)              | Apache-2.0 (LICENSE and NOTICE, "Copyright 2025-2026 Hancom, Inc.", in the package and at the tag); bundled veraPDF parts, Saxon and Rhino under MPL-2.0, jaxb-impl under EDL-1.0 (its `THIRD_PARTY_LICENSES.md`)                  | >=3.11, plus Java 11+ | no  | none                                                        |
| Docling        | 1.2 GB of packages (torch 594 MB, RapidOCR 63 MB with its OCR models, OpenCV 66 MB) plus 506 MB of models: about 1.7 GB | MIT (docling, docling-core, docling-ibm-models, docling-parse); layout model Apache-2.0; TableFormer models CDLA-Permissive-2.0 / Apache-2.0 (model card); RapidOCR Apache-2.0; torch BSD; no GPL dependency found in the metadata | >=3.10, <4.0          | no  | none once models are in the image; first run downloads them |

All three ran every scored conversion with outbound network denied.

## Per-file notes

Excerpts show markup shape only; the sources' text is not reproduced.

- **P1 (whitepaper, 23 pages).**
  - MarkItDown: no headings; all 22 running footers kept in the body; the ranking table flattened
    into lines.
  - OpenDataLoader: chapters at `###`, sections at `######` (levels from font size); contents
    entries and figure captions became headings; the ranking table is missing; callout boxes
    became one-cell tables. Footers removed.
  - Docling: every chapter and section found, all at `##`; the ranking table clean (an arrow
    glyph came out as the letter `K`); the contents page rendered as a table.
- **P2 (two-column brief).**
  - MarkItDown: paragraphs alternate between the two columns.
  - OpenDataLoader: columns in order; table cells carry `<br><br>`; a bullet split from its text.
  - Docling: columns in order, lists kept, headings flat at `##`.
- **P3 (analyst deck).**
  - MarkItDown: no headings; the results table partly right.
  - OpenDataLoader: a large slide number became `### 7`; the results table split mid-word
    (`| O | perating |`).
  - Docling: results table clean; slide titles at `##`.
- **P4 (vendor deck, 51 pages).**
  - MarkItDown: 46 fake tables built from diagrams.
  - OpenDataLoader: 311 pictures written; diagram labels kept as loose text.
  - Docling: diagram labels inside pictures dropped (`<!-- image -->`); a supplementary
    line-probe check found 59 % of the source's first lines per page, the rest mostly footers and
    diagram labels.
- **P5 (creative brief, 60 pages, image-heavy).**
  - MarkItDown: 20 fake tables built from layouts and charts.
  - OpenDataLoader: no usable heading; 270 MB of PNGs.
  - Docling: slowest file (173 s, 6.6 GiB peak); headings found, flat.
- **P6 (vendor deck).**
  - OpenDataLoader: letter-spaced titles garbled (`### TRUSTEDT T`); a layout grid read as a
    table.
  - Docling: a logo read as a heading (`## III llik…`); some words split (`Ambit ion`).
- **P7 (system requirements).**
  - MarkItDown: requirement tables split wherever a cell wraps.
  - OpenDataLoader: the best single result of the bake-off: `## 01 Overview` with `####`
    subsections matching the bookmarks, tables clean.
  - Docling: tables clean, headings flat.
- **P8 (solution design).**
  - MarkItDown: comparison table split at wrapped cells.
  - OpenDataLoader: numbered section `3.1 …` came out as a list item instead of a heading; text
    keeps `&amp;` and `&lt;` entities.
  - Docling: numbering kept in every heading text (`## 3.1 …`), so levels could be rebuilt from
    it; comparison table clean.
- **P9 (brochure).**
  - MarkItDown: the whole file is one line with words glued together.
  - OpenDataLoader and Docling: lists kept, order correct.
- **P10 (study report, three columns).**
  - MarkItDown: the three columns of page 6 interleaved line by line.
  - OpenDataLoader: a large figure became `# 20`; on page 6 the first column comes last.
  - Docling: columns in order, charts as placeholders.

## Recommendation (for the owner's decision)

**Docling as the default engine, on two conditions**; OpenDataLoader as the light alternative if
those conditions are too costly.

- **Why Docling:** highest score (50 of 60), the only engine with clean tables on every file and
  correct reading order everywhere, the only one with OCR (the item lists a scanned page among its
  inputs), permissive licences throughout, and no GPU or run-time network needed.
- **Condition 1, heading levels:** Docling writes every heading at `##`. DG-388's proof milestone
  asks for headings that match the source at the top two levels, so either Atlas's after-engine
  step rebuilds levels (from numbering such as `3.1`, from the PDF's bookmarks where present, or
  from font size) or Docling's own hierarchy post-processing is tested first. Neither was tried
  here.
- **Condition 2, cost:** a service that keeps the models loaded needs about 6 to 8 GiB of memory
  and an image of about 1.7 GB, and a 51-page deck took nearly two minutes on a fast laptop CPU.
  CPU time on the Azure size the service would run on must be measured before the deployment
  milestone sizes it.
- **OpenDataLoader** is 24 MB plus a Java runtime, 10 to 35 times faster and well under 2 GiB, and
  keeps real heading levels; on a clean solution design (P7) it was the best result. Against it:
  levels come from font size and are wrong on most files, tables break on decks, no OCR (its
  hybrid mode adds OCR by calling Docling, which brings Docling's cost back), and its default
  picture output is large. Its Apache-2.0 licence bundles MPL-2.0 and EDL-1.0 components that a
  licence review would read.
- **MarkItDown** is not suitable for PDF (no headings, broken order on multi-column pages). It
  stays useful for Word, PowerPoint and Excel files, which this bake-off did not test.

## Open decisions (owner)

1. **Default engine** for the convert service: Docling (with heading-level rebuilding and the
   memory above), OpenDataLoader (light, no OCR), or another.
2. **D2 of RS-34:** keep the uploaded source file alongside the draft, or discard it after
   conversion.

## Not verified

- OpenDataLoader's hybrid mode and Docling's hierarchy and picture-description options were not
  run.
- Timings are from one Apple M4 Max under macOS; no Linux container or Azure CPU timing.
- The size of a JRE-only Java runtime for OpenDataLoader was not measured.
- Picture output (OpenDataLoader's PNGs, Docling's picture export) was not compared.
- The set had no real scanned page; OCR was judged on one synthetic page made from P8.
- Word, PowerPoint and Excel inputs were not tested.
- Scores come from one rater.
