---
type: "Source Reference"
title: "What Claude, ChatGPT and Gemini document about their artifacts, December 2026"
description: "Paraphrased vendor facts behind the RS-44 coverage matrix, with the address, the kind of evidence and what each page leaves open."
tags: ["research", "source", "RS-44"]
timestamp: "2026-12-17T14:30:00Z"
status: "captured"
---

# What Claude, ChatGPT and Gemini document about their artifacts

Read on 2026-12-17, some pages as stored copies from the weeks before. Evidence grades: **A** the vendor's own page or a live answer of its own service, read directly; **B** the vendor's own page, read only as a search extract; **C** a third party reporting it.

## Claude (Anthropic)

| Fact | Grade | Source |
| --- | --- | --- |
| Templates are Docs, Slides, Design, Data, Sheets (beta), Whiteboards (beta) and Motion (beta, Team and Enterprise). Anything else is a hand-built page: code snippets, single-page websites, images, diagrams, small interactive tools. | A | S1 |
| Exports: Docs to Word, PDF, Markdown, HTML, text and Google Docs; Slides to PowerPoint, PDF and Google Slides; Design to zip, PDF, PowerPoint and standalone HTML; Motion to MP4. No export is named for Data, Sheets and Whiteboards on that page. | A | S1 |
| The live type list of one account also names Design System, Science file and phone widgets (iPhone, Android), says a sheet downloads as `.xlsx`, and does not list Motion. | A | S3 |
| Where content lives: Design and Slides in files (`.dc.html` artboards; one HTML section per slide with a shared stylesheet); Data and Whiteboard as records in the artifact's own database; Docs and Sheets in a separate document service. | A | S3 |
| A page may declare capabilities: a shared database, uploads, calls to the viewer's connected apps, calls to the model, live presence, comments, speech. Those calls exist only on the vendor's host. | A | S3 |
| A hand-built page holds up to 16 MiB of HTML; an artifact's uploads are limited to 20 MB a file, 5,000 files and 1 GB; its database by default to 100 MB or 25,000 records. | A | S1, S3 |
| Artifacts start private. Sharing is by named person, organization or link; connected apps run with the viewer's own access. Chat artifacts made before 2026-09-16 are "legacy". | A | S1, S2 |
| A connected session can list artifacts and read the files of hand-built and file-based ones; a page that keeps its content in the document service is not served that way. | A | S3 |

## ChatGPT (OpenAI)

| Fact | Grade | Source |
| --- | --- | --- |
| Canvas left the default models on 2026-05-28. Text now sits in writing blocks and code in code blocks. | C | S6 |
| A code block previews HTML pages, React components, SVG, Mermaid, Vega and Vega-Lite; Python can run. | B | S4 |
| Space replaced Library (Plus from 2026-11-20) and holds pages, slides, images and uploaded files. Pages and slides can update themselves from connected apps. | B | S5 |
| Slides hold text, images, shapes, tables and charts and export to PowerPoint, PDF and Google Slides on the web. The getting-started page names no export for pages. | A | S7 |
| Spreadsheets in Space: reports conflict. One says coming soon, another lists them as present. Treated as not confirmed. | C | S8, S9 |
| Sites hosts websites, web apps and games with a 10 GB relational database and object storage per site, sign-in and versions. | A | S10 |
| A site is a hosted application, not a file; there is no documented API, command line or MCP path to publish one from outside. Export is not described. | C | S11 |

## Gemini and Gemini Notebook (Google)

| Fact | Grade | Source |
| --- | --- | --- |
| Canvas makes docs, apps, slides and code; a Canvas doc can become a web page, infographic, quiz, custom visual or Audio Overview. | A | S12 |
| Canvas exports text to Google Docs, slides to Google Slides or PDF, and Python to Colab. Apps can save data across sessions, share it between users and call the model. | A | S12 |
| The app generates Docs, Sheets, Slides, PDF, `.docx`, `.xlsx`, CSV, LaTeX, text, RTF and Markdown files (2026-04-29) and previews and edits files in chat (2026-10-29). | B, C | S13, S14 |
| The app answers with interactive simulations and 3D models (2026-04-09). | B | S15 |
| Gemini Notebook, formerly NotebookLM, makes Audio and Video Overviews, mind maps, reports, flashcards, quizzes, slide decks, infographics and data tables. | C | S16 |
| Its infographics download as PNG, slide decks as PDF, mind maps as a file; reports can be interactive, with other outputs inside. | B | S17, S18, S19, S20 |

## Common ground

MCP Apps is the official extension of the Model Context Protocol that lets a tool return an HTML interface, which the client draws in a sandboxed frame; Claude and Microsoft 365 Copilot are on its own support list, ChatGPT is named by third parties (S21, grade B; S22, grade C). No source found names Gemini as a supporting client.

# Citations

- S1: https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them
- S2: https://support.claude.com/en/articles/9547008
- S3: live answers of Claude's artifact service on 2026-12-17: its type list, the instructions of the Design, Data, Slides and Whiteboard types, its capability list (runtime contract 0.2.110) and its tool descriptions. No public address.
- S4: https://help.openai.com/en/articles/20001246-working-with-writing-blocks-and-code-blocks-in-chatgpt
- S5: https://help.openai.com/en/articles/6825453-chatgpt-release-notes (the page itself refused the read; extract only)
- S6: https://favtray.com/blog/claude-artifacts-vs-chatgpt-canvas
- S7: https://learn.chatgpt.com/docs/space/getting-started
- S8: https://tbreak.com/chatgpt-space-plus-self-updating-docs/
- S9: https://bravos-ai.com/en/blog/chatgpt-space
- S10: https://learn.chatgpt.com/docs/sites
- S11: https://display.dev/blog/what-is-chatgpt-sites
- S12: https://support.google.com/gemini/answer/16047321?hl=en&co=GENIE.Platform%3DDesktop
- S13: https://blog.google/innovation-and-ai/products/gemini-app/generate-files-in-gemini/
- S14: https://powerdrill.ai/blog/edit-files-in-gemini
- S15: https://blog.google/innovation-and-ai/products/gemini-app/3d-models-charts/
- S16: https://www.kortex-notebooklm.com/blog/how-to-use-gemini-notebook
- S17: https://support.google.com/gemininotebook/answer/16296687?hl=en
- S18: https://support.google.com/gemininotebook/answer/16757456?hl=en
- S19: https://support.google.com/gemininotebook/answer/16212283?hl=en
- S20: https://support.google.com/gemininotebook/answer/18323649?hl=en
- S21: https://modelcontextprotocol.io/extensions/apps/overview
- S22: https://futureagi.com/blog/mcp-apps/
