# Walk test font

`walk-face.woff2` is a test fixture, not a product font. It is the repository's Inter 3.19 roman
(`src/fonts/inter-3.19/Inter-roman.var.woff2`), fixed at weight 400, cut to Basic Latin and
renamed `Atlas Walk Face` (PostScript name `AtlasWalkFace-Regular`), under the SIL Open Font
License in `OFL.txt`.

The rename lets a check tell this file apart from the application's own Inter: the browser walk
(`themedDiagramWalk`, DG-549) looks for `AtlasWalkFace` among the fonts a server story PDF embeds.

Made with fontTools 4.60: `varLib.instancer` at `wght=400`, `subset` to U+0020–U+007E with every
name kept, then name IDs 1, 3, 4 and 6 rewritten.
