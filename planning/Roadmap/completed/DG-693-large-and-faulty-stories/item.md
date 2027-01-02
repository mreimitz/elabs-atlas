---
type: "Roadmap Item"
title: "Large and faulty stories save quickly"
description: "Saving a story takes time in proportion to its length, also when its text is faulty, and a very deep or very faulty story gives findings instead of holding or stopping the server."
tags: ["roadmap", "DG-693"]
timestamp: "2027-01-02T11:07:03Z"
status: "done"
mcp: "in-item"
---

# Large and faulty stories save quickly

## Goal

Saving a story takes time in proportion to its length, also when its text is faulty, and a very deep or very faulty story gives findings instead of holding or stopping the server.

## Why it matters

The server compiles a story on every save. A contrived or damaged story could keep it busy for up to a minute, or stop the compile, while everybody else waited.

## Milestones

- [x] Line numbers of findings, unclosed backticks and tags that never close no longer make a compile grow with the square of the text; the output is unchanged (slow-compile tests, landed 2027-01-02).
- [x] Containers nest at most 64 deep and a deeper story gives a finding with its line; a slide of very many paragraphs compiles (limits test).
- [x] At most 1,000 findings are listed in text order, the last one says how many more there are, and what refuses a save or an approval is unchanged.
- [x] Slides that embed each other in a circle are found in one reading of the story.

## Linked research

No linked research yet.
