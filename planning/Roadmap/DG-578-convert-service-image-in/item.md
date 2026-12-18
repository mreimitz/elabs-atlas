---
type: "Roadmap Item"
title: "Convert service image in every release"
description: "Every release publishes the convert service image beside the other images and names its digest in the manifest, so an operator can keep PDF and Office import up to date without building anything."
tags: ["roadmap", "DG-578"]
timestamp: "2026-12-18T11:00:00Z"
status: "active"
mcp: "n/a: release packaging of an existing service, no hosted capability"
---

# Convert service image in every release

## Goal

Every release publishes the convert service image beside the other images and names its digest in the manifest, so an operator can keep PDF and Office import up to date without building anything.

## Why it matters

The deployment guide tells operators to move the convert service to the release's image, but no release publishes one. An installation that converts files keeps an image it built itself, without security updates. Requested by the first edition on 2026-12-07, before it hands operation to another team.

## Milestones

- [x] Licences of the engine, the models and the bundled packages are checked for redistribution in a public registry and recorded for the arm64 image (the amd64 wheels are read before the first release that publishes amd64: "Open checks"); the owner approves publishing the image
- [ ] The release builds the convert image from services/convert, runs its smoke test, pushes it and lists its digest in the manifest and image references; a release without it fails
- [ ] An edition release carries the convert image's digest through, and the deployment kit moves the convert service to it or leaves an installation without one alone
- [ ] The deployment guides describe the published image, and the image is rebuilt with each release so base image and package fixes reach operators

## Open checks

- The licence check read an arm64 build only ([findings](../../../docs/findings/2026-12-18-convert-image-licences.md)). An amd64 build installs different torch and OpenCV wheels; read their bundled libraries and notices before the first release that publishes an amd64 convert image (the owner's condition, 2026-12-18).
- The `.pth` copies of the OCR models are not in RapidOCR's model licence list; read their licence record before publishing.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
