---
kind: customer-pitch
template: corporate
title: "Data platform pitch"
customer: ""
story:
  scenes:
    - type: diagram
      id: sc-arch
      title: "Architecture"
      ref: ws/fixture-til-layers
      lens: technical
      explanation: "How the parts of the platform connect."
      fallback: "The architecture diagram as a picture"
      beats:
        - id: bt-src
          label: Sources
          focus: [src-1, src-2]
        - id: bt-eng
          label: Engine
          focus: [engine]
    - type: image
      id: sc-query
      title: "How a query runs"
      ref: ws/fixture-lineage-image
      alt: "A query from the app to the engine and back"
  connections:
    - id: cn-query
      from: sc-arch
      to: sc-query
      meaning: explore
      label: "How a query runs"
  routes:
    - id: rt-exec
      title: Executive walkthrough
      audience: Executives
      default: true
      stops: [s-open, s-overview, s-overview-2, s-value, s-next]
    - id: rt-tech
      title: Technical tour
      audience: Architects
      stops: [s-open, s-overview, s-overview-2, sc-arch, s-security, s-next]
      optional: [s-security]
---

--- {#s-open layout=cover}
# Data platform pitch
## Decisions wait for answers. Answers wait for data.

--- {#s-overview layout=title-content}
# One platform, from source to ==answer==

:::box{#b-sources x=4 y=10 w=28 h=40}
:::card{title="Sources" tone=neutral}
Every system of record, loaded once
:::
:::

:::box{#b-engine x=36 y=10 w=28 h=40}
:::card{title="Engine" tone=neutral}
One model that every app reads
:::
:::

::notes
Name the three parts before the detail.
::

--- {#s-overview-2 layout=title-content auto-animate=true}
# One platform, from source to ==answer==

:::box{#b-sources x=4 y=10 w=28 h=40}
:::card{title="Sources" tone=neutral}
Every system of record, loaded once
:::
:::

:::box{#b-engine x=36 y=10 w=28 h=40}
:::card{title="Engine" tone=neutral}
One model that every app reads
:::
:::

::notes
Name the three parts before the detail.
::

--- {#s-value layout=title-content}
# Business value

:::card-row
:::card{title="Fewer reports" tone=neutral}
One governed model replaces copies
:::
:::card{title="Faster answers" tone=neutral}
Questions answered the same day
:::
:::

--- {#s-security layout=title-content}
# Security detail

Access follows the person, and every read is recorded.

--- {#s-next layout=end}
::slot{name=cta}
A two-week pilot on your own data
