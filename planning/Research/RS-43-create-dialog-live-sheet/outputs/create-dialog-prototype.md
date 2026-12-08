---
type: "Source Reference"
title: "Interactive Create dialog prototype"
description: "Self-contained HTML of the live sheet: all five types, search, menus with live preview, the required name, phone layout, light and dark. The pictures are sketches and nothing is created."
resource: "./create-dialog-prototype.html"
tags: ["research", "source", "RS-43"]
timestamp: "2026-12-07T23:30:00Z"
status: "captured"
---

# Interactive Create dialog prototype

## Provenance

Written for RS-43 on 2026-12-07 and 2026-12-08, after the owner chose the live sheet. One file, no build step. It connects to nothing and saves nothing. The diagram illustrations and the list of chart forms were taken from the repository at `6eb0f4ca8e`; everything else was drawn for the prototype. The "Mock" switch at the lower left is not part of the design.

## The colours are an example

Light and dark values are declared once at the top of the file so that it opens without the application. The application takes every colour, size, radius and line from the active theme.

## Local artifact

Open [the interactive HTML](./create-dialog-prototype.html). Narrow the window to 860 px or less for the phone layout.

## What is sample data

Folders, designs, slide kinds, templates, chart numbers and file names. The preview drawings are sketches of the starts, not renderings of them.

## What the prototype only pretends

Create closes the window and says what would open. Choosing a file reads only its name. Pasted rows are not read: the same five forms always "fit". "A file" under a chart's Data does nothing. It shows no loading, failure, unavailable starter, catalog link or component title, no house templates for charts and whiteboards, and it offers Data and Arrangement for card forms too; the [concept](./2026-12-08-create-dialog-concept.md) describes these.
