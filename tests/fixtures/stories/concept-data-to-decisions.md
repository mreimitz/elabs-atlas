---
kind: customer-pitch
template: corporate
title: "From data to decisions"
customer: "Northwind Trading"
story:
  scenes:
    - id: s-open
      type: slide
      explanation: "Why data should reach decisions faster."
    - id: s-overview
      type: slide
      explanation: "The platform in one picture: sources, engine, apps."
    - id: s-value
      type: slide
      explanation: "What the platform changes for the business."
    - id: s-demo
      type: slide
      explanation: "A live app built on the platform."
    - id: s-evidence
      type: slide
      explanation: "Customers who made the same move."
    - id: s-next
      type: slide
      explanation: "The steps from here to a pilot."
    - id: s-arch
      type: slide
      explanation: "How the parts connect."
    - id: s-engine
      type: slide
      explanation: "What the engine does with a question."
    - id: s-security
      type: slide
      explanation: "How access and data stay governed."
    - id: s-query
      type: slide
      explanation: "One query from question to answer."
  connections:
    - id: cn-arch
      from: s-overview
      to: s-arch
      meaning: explore
      label: "Explore the architecture"
    - id: cn-engine
      from: s-overview
      to: s-engine
      meaning: explore
      label: "How the engine works"
    - id: cn-security
      from: s-arch
      to: s-security
      meaning: explore
      label: "Security detail"
    - id: cn-see-demo
      from: s-arch
      to: s-demo
      meaning: explore
      label: "See the demo"
    - id: cn-query
      from: s-engine
      to: s-query
      meaning: explore
      label: "How a query runs"
  routes:
    - title: Executive walkthrough
      id: rt-exec
      default: true
      stops: [s-open, s-overview, s-value, s-demo, s-evidence, s-next]
---

--- {#s-open}
# Opening

Decisions wait for answers. Answers wait for data.

::notes
Open with the customer's question.
::

--- {#s-overview}
# Platform overview

Sources feed one engine; the engine serves every app.

::notes
Offer the two detours.
::

--- {#s-value}
# Business value

Fewer reports to build, more questions answered the same day.

::notes
Name their numbers.
::

--- {#s-demo}
# Demo

A live app, built on the customer's own kind of data.

::notes
Keep it to two minutes.
::

--- {#s-evidence}
# Evidence

Three customers, the same move, measured results.

::notes
Pick the closest reference.
::

--- {#s-next}
# Next steps

Agree the scope, connect one source, start the pilot.

::notes
Ask for the pilot date.
::

--- {#s-arch}
# Architecture

Connectors, the engine and the apps, and what runs where.

::notes
Only if they ask about the stack.
::

--- {#s-engine}
# Engine illustration

The engine keeps every value associated, so any question can start anywhere.

::notes
Use the query example.
::

--- {#s-security}
# Security detail

Access follows the person, and every read is recorded.

::notes
Mention the audit trail.
::

--- {#s-query}
# How a query runs

From a question to the answer, step by step.

::notes
Show the timing.
::
