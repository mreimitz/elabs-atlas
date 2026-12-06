# Document reader

The Web reader centres every block on one text track within the available document canvas. The
workspace explorer and an open document inspector take space outside that canvas.

The text track is at most 632 CSS pixels, with at least 20 pixels of equal gutters (DG-568). Every
block of a document's Web view stands on it, aligned with the paragraph edges: tables, data
tables, diagram embeds, images, charts, grids, feature and step rows, metrics, directories and
routes. A table wider than the track scrolls sideways inside it; a wider diagram scales down to fit
and still opens large in the lightbox; a chart, image or grid scales or reflows inside it. A
full-track fill (a band, a dark quote, a cover or split main hero) keeps its edge-to-edge ground, with its content on
the text track. No block takes a wider track. Notes and tall figures stay in the reading flow. No empty note lane or left
outline column is reserved. The frame follows the preview's container, including beside an
editor, without an alignment breakpoint.

Web and Pages use the same right-side Contents/Comments inspector and remembered open/closed
choice. Where the available workspace is narrower than 1040 pixels, or on a phone, the inspector
opens over the document and closes after a navigation pick. Web retains its numbered outline,
reading progress, changed-section marks, figure navigation, section-edit menus and keyboard
navigation. Pages retains its canonical heading index and page-aware navigation at the selected
zoom. A document without entries adds no Contents panel.

The panel uses one compact header containing the Contents and Comments tabs and its close
control. A quiet neutral surface separates it from the reading canvas. The current section has
a soft selection wash; the outline reserves no continuous vertical rail. Comment conversations
retain their search, filters, avatars, state, reply and moderation controls in a flat reading
treatment. Other inspectors and comment surfaces keep their existing presentation.

A shared footer stays at the bottom of the panel in either tab and either reading layout. Its
two-pixel progress track doubles as the separator above the percentage and remaining-time labels;
it never fills the footer background. Progress follows the reading canvas's actual scrollable
range. Reading time includes the document's counted includes. Closing the panel hides the footer;
reopening measures the latest reading position. Content and conversations scroll independently
above it. The panel and footer are reading controls and are absent from page/PDF output.

Web body text is 15/24 pixels, on desktop, in a narrow preview and in reference documents alike
(DG-568). The title is 30/36 (26/32 narrow), the dek 18/27 (17/26 narrow) and the lead 17/26
(16/24 narrow); chapter, section and subsection headings are 24/30, 19/26 and 16/24 (22/28 and
18/24 narrow). Tables and dense blocks are 14/22, captions 13/18 and a pulled quote 22/30 (19/26
narrow). These presentation rules do not change page/PDF typography or the active brand's fonts
and colours.

A column section (`:::columns`) stands on the text track with its outer edges on the paragraph
edges. Its columns stand side by side while every column keeps a readable width of 192 pixels,
judged per column from the grid's own width and ratio; below that they stack. Headings and
paragraphs in a column keep the reader's sizes outside it (a `###` stays a `###`), and an aside
in a column keeps its sidebar text.

A diagram embed without its own `frame` draws no card, padding box or light ground panel in the
Web view: the diagram stands on the page. A dark canvas keeps its ground. A written `frame`, or a
design's `figures.diagram-frame`, is drawn as written. The Pages view and the PDF keep their own
diagram treatment.

An explicit front-matter title takes precedence. Otherwise a lone opening Markdown title is
drawn once as the masthead title, preserving its heading anchor even when the workspace gives the
document a shorter name. Other authored headings and administrative content remain intact.

The owner accepted the centred frame and reading scale on 4 December 2026, and chose Contents on
the right in both modes. This supersedes the earlier in-reader left rail and reserved note lane.
The implementation is shared presentation only; it changes no stored text, API or MCP contract.
