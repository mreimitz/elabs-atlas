---
kind: from-document
template: corporate
title: "Order platform: from batch to events"
source: ws/11111111-2222-4333-8444-555555555555
story:
  routes:
    - id: rt-main
      title: Main
      default: true
      stops:
        - s-cover
        - s-why-we-change
        - s-where-we-go
        - s-where-we-go-2
        - s-the-event-backbone
        - s-consumers-read-the-stream
        - s-how-we-get-there
        - s-step-one-mirror-the-batch
        - s-step-two-switch-the-readers
        - s-end
---

--- {#s-cover layout=cover}
# Order platform: from batch to events
## How the order platform moves to event streams in three steps

--- {#s-why-we-change layout=title-content}
# Why we change
Nightly batches leave the shops a day behind. Every hour of delay costs orders.

--- {#s-where-we-go layout=section}
# Where we go
The target is one event stream per business fact.

--- {#s-where-we-go-2 layout=title-content}
# Where we go
::diagram{ref=ws/4f1c2a3b-5d6e-4f70-8a9b-0c1d2e3f4a5b lens=visual caption="Target state"}

--- {#s-the-event-backbone layout=title-content}
# The event backbone
Orders, payments and shipments publish their facts to one backbone.

- Orders publish **order-placed**
- Payments publish payment-settled
- Shipments publish shipment-sent

::diagram{ref=ws/4f1c2a3b-5d6e-4f70-8a9b-0c1d2e3f4a5b}

--- {#s-consumers-read-the-stream layout=title-content}
# Consumers read the stream
Reporting, search and the warehouse read the stream instead of the nightly export.

::image{ref=ws/9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d alt="The consumers"}

--- {#s-how-we-get-there layout=section}
# How we get there

--- {#s-step-one-mirror-the-batch layout=title-content}
# Step one: mirror the batch
- Publish every batch row as an event
- Compare the two for a month

--- {#s-step-two-switch-the-readers layout=title-content}
# Step two: switch the readers
A reader switches when its numbers match for two weeks running, with no exception and no manual correction anywhere in the chain, which is the bar the owners agreed on in the spring review of the platform.

--- {#s-end layout=end}
::slot{name=cta}
{{next-step}}
