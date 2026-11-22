---
kind: customer-pitch
template: corporate
title: "From nightly batch to streaming"
customer: ""
description: "How the order pipeline moves from a nightly load to one event backbone, what changes for each team, and what it costs."
story:
  scenes:
    - type: slide
      id: s-s1
    - type: slide
      id: s-s2
    - type: diagram
      id: s-s3
      title: "Today: the batch pipeline"
      ref: "{{ref:today}}"
      lens: technical
    - type: diagram
      id: s-s4
      title: "Target: one event backbone"
      ref: "{{ref:target}}"
      lens: technical
      explanation: "This is the one picture to remember: every team reads the same events."
      beats:
        - { id: bt-producers, label: "Producers", focus: [shop, order-service] }
        - { id: bt-backbone, label: "The backbone", focus: [backbone] }
        - {
            id: bt-consumers,
            label: "Consumers",
            focus: [warehouse, fulfilment, alerts],
          }
        - {
            id: bt-all,
            label: "One set of events",
            focus:
              [shop, order-service, backbone, warehouse, fulfilment, alerts],
          }
    - type: slide
      id: s-s5
    - type: demo
      id: s-s6
      title: "Replay one order end to end"
      ref: "https://orders.example/replay/48213"
      fallback: "Order 48213 replayed: placed in shop, event published, warehouse updated, fulfilment notified."
    - type: document-excerpt
      id: s-s7
      title: "Decision record: delivery guarantees"
      ref: "{{ref:decision}}#section:decision-014"
    - type: slide
      id: s-s8
    - type: slide
      id: s-s9
    - type: diagram
      id: s-d1
      title: "Schema registry in detail"
      ref: "{{ref:registry}}"
      lens: technical
    - type: slide
      id: s-d2
    - type: document-excerpt
      id: s-d3
      title: "Sizing assumptions"
      ref: "{{ref:sizing}}#section:sizing-b"
    - type: slide
      id: s-b1
  sections:
    - { id: se-problem, title: "The problem", scenes: [s-s1, s-s2, s-s3] }
    - {
        id: se-target,
        title: "The target",
        scenes: [s-s4, s-s5, s-s6],
        details: [s-d1, s-d2],
      }
    - {
        id: se-decision,
        title: "The decision",
        scenes: [s-s7, s-s8, s-s9],
        details: [s-d3],
      }
  connections:
    - {
        id: cn-d1,
        from: s-s4,
        to: s-d1,
        meaning: explore,
        label: "Schema registry in detail",
      }
    - {
        id: cn-d2,
        from: s-s4,
        to: s-d2,
        meaning: explore,
        label: "Why not change data capture everywhere",
      }
    - {
        id: cn-d3,
        from: s-s8,
        to: s-d3,
        meaning: explore,
        label: "Sizing assumptions",
      }
  routes:
    - id: full
      title: "Full walkthrough"
      audience: "Architecture review board"
      default: true
      stops: [s-s1, s-s2, s-s3, s-s4, s-s5, s-s6, s-s7, s-s8, s-s9]
      optional: [s-s7]
    - id: exec
      title: "Executive brief"
      audience: "Steering committee"
      stops: [s-s1, s-s2, s-s4, s-s8, s-s9]
    - id: eng
      title: "Engineering deep dive"
      audience: "Platform and data engineers"
      stops: [s-s1, s-s3, s-s4, s-s5, s-s6, s-s7, s-s9]
    - id: ops
      title: "Operations handover"
      audience: "Run and support teams"
      stops: [s-s1, s-s4, s-s6, s-s9]
    - id: fin
      title: "Finance review"
      audience: "Finance business partners"
      stops: [s-s1, s-s8, s-s9]
    - id: w1
      title: "Workshop, day 1"
      audience: "Order and stock teams"
      stops: [s-s1, s-s2, s-s3, s-s4]
    - id: w2
      title: "Workshop, day 2"
      audience: "Order and stock teams"
      stops: [s-s4, s-s5, s-s6, s-s7, s-s9]
    - id: new
      title: "Onboarding for new joiners"
      audience: "New engineers"
      stops: [s-s1, s-s3, s-s4, s-s9]
---

--- {#s-s1 layout=cover}

# From nightly batch to streaming

## Order pipeline · architecture review

--- {#s-s2 layout=title-content}

# Where the nightly load hurts

:::card-row{#p-hurt}
:::card{#p-hurt-1 title="Orders reach reporting up to a day late" tone=neutral reveal=1-}
Reports show yesterday's orders.
:::
:::card{#p-hurt-2 title="One failed job blocks every team downstream" tone=neutral reveal=2-}
Every consumer waits for the same nightly run.
:::
:::card{#p-hurt-3 title="Peak-season reloads take the warehouse offline" tone=neutral reveal=3-}
The reload competes with daytime work.
:::
:::

--- {#s-s5 layout=title-content}

# What moves first

:::card-row{#p-phases}
:::card{#p-ph-1 title="1. Orders" tone=neutral}
Placed, paid, cancelled
:::
:::card{#p-ph-2 title="2. Stock levels" tone=neutral}
Reserved, picked, restocked
:::
:::card{#p-ph-3 title="3. Returns" tone=neutral}
Requested, received, refunded
:::
:::

--- {#s-s8 layout=title-content}

# Cost and capacity

:::card-row{#p-cost}
:::card{#p-cost-1 title="Nightly batch" tone=neutral reveal=1-}
Peak cluster, six hours a night
:::
:::card{#p-cost-2 title="Streaming" tone=neutral reveal=2-}
Steady load, all day
:::
:::

--- {#s-s9 layout=title-content}

# Decisions we need today

1. Approve the event backbone as the standard
2. Fund phase 1 for orders
3. Name an owner for the schema registry

--- {#s-d2 layout=title-content}

# Why not change data capture everywhere

- It copies tables, not business events
- Every consumer re-learns the source schema

--- {#s-b1 layout=title-content}

# Glossary of event terms

- Event: something that happened, with a time
- Topic: a named stream of events
- Consumer: a service that reads a topic
