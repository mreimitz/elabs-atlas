---
type: "Research Note"
title: "Owner review of 2026-11-30: Home"
description: "What the owner said about the hosted Home across four rounds on 2026-11-30: the verdict on the current page, the rulings on the hairline design elements and on the join between hero and content, the approval of the concept, and the rule that the mock-up's colours are an example and the page must follow the theme."
tags: ["research", "note", "RS-39", "decision"]
timestamp: "2026-11-30T18:45:00Z"
status: "draft"
---

# Owner review of 2026-11-30: Home

The owner reviewed Home on the production deployment (the same build as this repository) and then a design canvas with the new concept, in four rounds on the same day.

## What the owner said

1. **The current page.** Home is "a wild combination" of the person's recent assets and suggestions that do not look good; it is not enterprise-ready and not well thought through. The hero is liked and stays. The owner asked for a much better concept, looked at as a new user and as an existing user.
2. **First version of the concept.** "I like that concept much better." Two rulings:
   - The little design elements of today's Home must stay: the tick ruler along the hero's top, the dashed rails down the edges of the content column, the registration crosses where a rail meets a seam with the seam fading away from them, the drafting arc and dotted lines growing out of the hero's corner, and the corner crop marks on tiles. The owner sent three screenshots of today's page marking them.
   - There must be no hard line between the hero and the content that follows. Work with colours or with the hairline elements, never with a straight line.
3. **Second version** (the elements added, the line removed): "much better". The owner asked what else should be done or added, then asked for the first version to be enhanced on the basis of that answer.
4. **Third version** (pins, featured, announcement, published work, the reader, the narrow window, the slot states): "looks good". The owner asked for the roadmap items, with one rule: it must be clear that the colours in the mock-ups come from an example, and colours and everything CSS-relevant must comply with the theme.

## What follows from it

- The hero stays; everything below it is replaced.
- The hairline elements are part of the design and are drawn by the existing utilities and components, not redrawn.
- No border, rule or filled bar separates the hero from the first band.
- No value is copied from the prototype into the application. Every colour, type size, radius, shadow and line measure comes from a theme token or an existing utility, and the page has to hold in every shipped theme, light and dark.

## Shown in the approved version, not ruled on separately

The owner approved the canvas as a whole. These points were visible in it and named in the conversation, and were not objected to; the items treat them as the default and the concept lists them as open points:

- The Library band (nine links) and the Folders band are gone from Home.
- The hero carries a search field; the description line is gone.
- The numbered eyebrows stay on the hero only.
- On the returning author's page "Start something" was replaced by the Pinned row.
- In a narrow window "Needs you" comes before "Continue".
- The dark theme was not reviewed by the owner; the prototype's dark set is an approximation.

# Citations

- Conversation with the owner, 2026-11-30 (four rounds; the three marked screenshots of today's Home).
- Hosted deployment, Home, as read on 2026-11-30: `src/managed/managed-home.tsx`, `src/home/landing-parts.tsx`.
- [Concept](../outputs/2026-11-30-home-concept.md); [prototype](../outputs/home-prototype.md).
