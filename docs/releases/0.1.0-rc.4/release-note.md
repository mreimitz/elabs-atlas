# Atlas 0.1.0-rc.4

## Version and build

- Version: 0.1.0-rc.4 (rc)
- Build: 1.261206.75929
- Commit: 2c50ae7d9214114e74d2dcdc9e3d609093ae511c

## Migration

None.

## Contract changes

- Pack contract: added: pack test kit 1.1.0 adds capability modules (core, server, render, fixtures, build results, validation, harness, node and Vite surfaces) and a bounded atlas pack check; 1.0 names unchanged (contract 2 accepted).
- Hosted API: added: 1.67.0 adds optional Basic print metrics, aside light/dark tones and a native contents block to document designs; existing requests stay compatible.
- MCP contract: added: 4.34.0 accepts the same Basic print fields; no new tool or default.
- Environment keys: none.

## Changes

# A calmer document reader and finer print control

- The Web view of a document centres its text at a comfortable reading width, while wide figures and tables still use the extra room.
- Contents and Comments share one panel on the right in the Web view and in Pages. In a narrow window the panel opens over the document instead of squeezing the text.
- A footer under the document shows how far through it you have read.
- Basic document designs can set the size and spacing of lists, headings, leads, sidebars and the table of contents in print, and choose list marker shapes and colours.
- Place a table of contents anywhere in a document. Pages and PDF fill in its entries and page numbers.
- Library folders open faster in large libraries.

## Verification limitations

This release candidate is commit 2c50ae7d9214114e74d2dcdc9e3d609093ae511c. The exact-tree full gate passed with no failures and stamped this tree. All five images were built for `linux/amd64` and `linux/arm64`; the five native image smokes passed, and the upgrade check from 0.1.0-rc.3 passed, including that release's own migrate and grants jobs on the migrated database. No migration was added.

The complete database verification last ran on d8150e617: it failed only on a Docker restart timing subtest, and the managed store suite passed on its rerun. The complete hosted browser walk is assembled from runs on d8150e617 and 05ef7e1c3 rather than one uninterrupted run. Since 05ef7e1c3 only planning records, release-note text and a unit-test fixture changed, with no server or database change. This candidate does not establish complete production readiness. The consuming edition must run its own compatibility and export checks.

## Image digests

- atlas: sha256:e3c6aabe71ab8175f364fbb1f5358bacf9200a1fa028d244d23e116a2b99edde
- atlas-ops: sha256:c2cef0c8d77483cc48dfd8e425453c08463145a648ecad3900d4efad1105a611
- atlas-render: sha256:4fc014bc8489566282d26ad177773d406a15a31322ed1a9ac26a5258977031d9
- atlas-builder: sha256:30bd2852863e6581d04d4d83f31dc9b376e944688b07029af256985b39f2c306
- atlas-local: sha256:9742074cbb1c100b4d45ec23b5d5c09857d758874afb0d5ac087b7d5038457cb
