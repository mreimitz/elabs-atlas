---
kind: customer-pitch
template: corporate
title: "{{title}}"
customer: "{{customer}}"
story:
  routes:
    - id: rt-main
      title: Main
      audience: "{{audience}}"
      default: true
      stops: [s-cover, s-agenda, s-why, s-how, s-value, s-end]
---

--- {#s-cover layout=cover}
# {{title}}
## {{promise}}
::slot{name=date}
{{date}}

--- {#s-agenda layout=agenda}
- {{topic-1}}
- {{topic-2}}
- {{topic-3}}

--- {#s-why layout=title-content}
# Why ==now==
{{challenge}}
:::guidance
The customer's situation in their own words. Mark one key phrase of the title with `==…==`.

A linear deck: one route, slide after slide, the outline of a customer pitch. Replace every
name in double braces; each one is listed as information until it is filled. The subtitle holds
the promise: one sentence on what the audience will take away. Plan about 20 minutes and
say so on the cover or in the notes; a story records no running time of its own yet.
:::

--- {#s-how layout=title-content}
# How it ==works==
{{approach}}
:::guidance
One message per slide: the approach in three to five bullets, or one primitive such as a step
list.
:::

--- {#s-value layout=title-content}
# The ==value==
{{outcome}}
:::guidance
One measured result, with its source in the slide's footnote.
:::

--- {#s-end layout=end}
::slot{name=cta}
{{next-step}}
::slot{name=contact}
{{contact}}
