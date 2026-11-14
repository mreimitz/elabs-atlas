---
kind: solution-walkthrough
template: corporate
title: "{{title}}"
customer: "{{customer}}"
story:
  scenes:
    - type: diagram
      id: sc-architecture
      title: "{{architecture-title}}"
      ref: ws/examples/lakehouse-aws
      lens: technical
      explanation: "{{architecture-explanation}}"
      fallback: "{{architecture-fallback}}"
  connections:
    - id: cn-detail
      from: sc-architecture
      to: s-detail
      meaning: explore
      label: "{{detour-label}}"
      estimate: 5
  routes:
    - id: rt-main
      title: Main
      audience: "{{audience}}"
      default: true
      stops: [s-cover, s-agenda, s-section, sc-architecture, s-how, s-end]
    - id: rt-deep-dive
      title: Deep dive
      audience: "{{detour-audience}}"
      stops: [s-cover, s-agenda, s-section, sc-architecture, s-detail, s-how, s-end]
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

--- {#s-section layout=section}
# {{section-title}}
{{section-kicker}}

--- {#s-how layout=title-content}
# How it ==runs==
{{operation}}
:::guidance
The diagram scene before this slide shows one of the Public examples. Point its `ref` at your
own diagram and give the scene beats for the parts you talk about.

A walkthrough with one detour. The main route goes from the architecture diagram straight to how
it runs; the Deep dive route, and the Explore link on the diagram scene, take the detail slide on
the way. The subtitle holds the promise. Plan about 30 minutes on the main route; the detour adds
the minutes its connection estimates.
:::

--- {#s-detail layout=title-2-content}
# {{detail-title}}
::slot{name=left}
{{detail-left}}
::slot{name=right}
{{detail-right}}
:::guidance
The detour: reached from the diagram scene by Explore, and a stop of the Deep dive route only.
:::

--- {#s-end layout=end}
::slot{name=cta}
{{next-step}}
::slot{name=contact}
{{contact}}
