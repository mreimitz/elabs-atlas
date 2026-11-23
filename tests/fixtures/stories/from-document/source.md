---
design: whitepaper
title: "Order platform: from batch to events"
subtitle: How the order platform moves to event streams in three steps
author: Platform team
---

:::lead
This lead is the document's own and stays out of the slides.
:::

An introduction before the first heading is not a slide.

# Why we change

Nightly batches leave the shops a day behind. Every hour of delay costs orders.

:::guidance
Authoring guidance never reaches a slide.
:::

# Where we go

The target is one event stream per business fact. It keeps every consumer current.

::diagram{ref=ws/4f1c2a3b-5d6e-4f70-8a9b-0c1d2e3f4a5b lens=visual mode=stepping caption="Target state"}

## The event backbone

Orders, payments and shipments publish their facts to one backbone.[^1]

- Orders publish **order-placed**
- Payments publish payment-settled
- Shipments publish shipment-sent

::diagram{ref=ws/4f1c2a3b-5d6e-4f70-8a9b-0c1d2e3f4a5b view=backbone}

```yaml
not: a slide
```

| Fact | Owner |
| --- | --- |
| order | shop |

## Consumers read the stream

Reporting, search and the warehouse read the stream instead of the nightly export.

::image{ref=ws/9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d alt="The consumers"}

# How we get there

## Step one: mirror the batch

1. Publish every batch row as an event
2. Compare the two for a month

## Step two: switch the readers

A reader switches when its numbers match for two weeks running, with no exception and no manual correction anywhere in the chain, which is the bar the owners agreed on in the spring review of the platform.

[^1]: The backbone is the managed event service.
