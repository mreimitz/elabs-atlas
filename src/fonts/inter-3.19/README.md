# Inter v3 compatibility face

The `Inter v3` CSS family aliases unmodified Inter 3.19 files. It is opt-in for templates whose
reference artwork was authored with that release. Existing `Inter` and the app's
default fonts are unchanged. Both upright and italic cover weights 100–900 and
2,505 Unicode mappings.

Source: https://github.com/rsms/inter/releases/tag/v3.19
Archive: https://github.com/rsms/inter/releases/download/v3.19/Inter-3.19.zip
Font version: `Version 3.019;git-0a5106e0b`.

Files are copied byte for byte from `Inter Web/` in that archive. `OFL.txt` is its
unmodified `LICENSE.txt`; the same notice is retained in the CSS so self-contained
viewer exports carry it with the embedded font files.
The build's font-notice plugin restores the full notice after Tailwind processing, before
minification and asset hashing. Hosted assets and offline viewer templates keep the license.

SHA-256:

- `Inter-roman.var.woff2`: `17fe38ab302c7e5dbfb5c3d87801092d79be958500db6412ed3bc0f126bd53d3`
- `Inter-italic.var.woff2`: `d1401419dc30587008d4d7fe1230ca068442635ef9b46538e515725d68e0791a`
