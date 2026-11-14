# Sketches for choosing a diagram kind

Show only the kinds that fit the user's question. Adapt these small **illustrations** to the
same subject so the user compares perspectives, not unrelated examples. These are conversation
sketches, not exact Atlas previews. Do not save diagrams during selection. Plain text works in
every client; use Mermaid only when the conversation renders it.

## architecture

Best for systems, ownership boundaries and what flows between them.

```text
Customer                  Order platform
+------------+            +-------------------------+
| Web shop   |-- orders -->| Orders API --> Database |
+------------+            +-------------------------+
```

## sequence

Best for who calls whom and in what order. Time runs downward.

```text
Customer        Shop           Orders API
   |-- Submit -->|                 |
   |             |-- Create order->|
   |             |<-- Order ID ----|
   |<- Confirm --|                 |
```

## marketecture

Best for a slide showing capabilities and how they are grouped.

```text
+------------------------------------------------+
|                 Order experience               |
|  [Browse products] [Purchase] [Track delivery]  |
+------------------------------------------------+
|          Shared data and integration           |
+------------------------------------------------+
```

## process

Best for work steps, decisions and hand-offs.

```text
[Order received] --> <In stock?> -- Yes --> [Ship]
                          |
                          No
                          v
                     [Backorder]
```

## tree

Best for a hierarchy or breakdown.

```text
Order operations
|-- Sales
|   |-- Capture order
|   `-- Take payment
`-- Fulfilment
    |-- Pack
    `-- Ship
```

## erd

Best for tables, keys and data relationships.

```text
CUSTOMERS             ORDERS
+-------------+       +-----------------+
| id (PK)     | 1---* | id (PK)         |
| name        |       | customer_id (FK)|
+-------------+       +-----------------+
```

## illustration

Best for a whitepaper figure: a hub, a stack of layers or a ring, placed by hand.

```text
        [ Platform ]          <- the subject, accented
        /    |     \
   [Apps] [Data] [People]     (each placed with at: [x, y])
```

After showing the relevant sketches, recommend one with a reason, then ask a concrete narrowing
question such as: “Do you want to explain the order of calls, or the business decisions?” Wait
for the user's choice unless they have explicitly delegated it. If they already specified a
kind, do not make them choose again.
