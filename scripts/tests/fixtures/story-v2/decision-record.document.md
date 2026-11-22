# Decision record 014: delivery guarantees {#decision-014}

Order events are delivered at least once. Consumers must treat every event as repeatable and use the order id as the key.

Decided: no exactly-once processing across services. It costs more than the duplicates it prevents.

Each consumer documents how it handles a repeated event before it goes live.
