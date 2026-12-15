# Simulation contract

Scenario v1 specifies `timeUnit: "ms"`, an unsigned 32-bit seed, seat inventory, one order per buyer, a sorted arrival schedule, provider delays and capabilities, client timeout/retry defaults, requirements, injected faults, and execution bounds. Each order requests a specific seat and has an integer minor-unit amount. Inputs are validated and copied before execution. Runs are bounded by virtual duration and both scheduled actions and recorded events; the closing marker can use one additional record to report a stop.

The heap orders actions by virtual milliseconds, priority, then insertion. Priority order is arrival, restart, provider processing, response delivery, timer. An acknowledgment at a timeout boundary wins. The first acknowledgment delay in a scenario is measured from provider processing; the flagship fixture converts the browser's requested absolute first acknowledgment to this offset. At 1,001 ms the retry is already dispatched, so the acknowledgment cannot stop its commit at 1,100 ms. At the default 1,500 ms the retry's reply can arrive first (1,200 ms).

| Fixture | Condition |
|---|---|
| `last-ticket` | Late acknowledgment after first charge |
| `healthy` | Normal checkout |
| `delayed`, `lost`, `duplicate` | Extra delay, dropped delivery, additional delivery |
| `unavailable` | Temporary payment-processing outage |
| `restart` | Worker restarts after commit |
| `decline` | Permanent payment decline |
| `contention` | Two buyers compete for one seat |
| `flash-sale` | Seeded 1,000 buyers, 100 seats |

Environmental randomness is materialized before any proposal runs. Request counts cannot change the seed stream or unrelated order arrivals. Per-order/attempt faults apply if that attempt occurs. Outages are half-open windows evaluated at payment processing. Permanent declines take precedence. Lookup, when supported, is an instantaneous durable read, not a separate simulated network path.

A restart is scoped to one order. Durable order identity, reservation, total request attempts, terminal state and provider ledger survive. In-flight checkout listeners and timers belong to an old worker epoch; outstanding provider operations still execute, but old responses are marked lost. A new timeout is armed at restart. A permanent decline releases the seat; unresolved orders retain their reservations. Committed keys are checked atomically when enabled, and there is no refund, cancellation, distributed consensus, money movement, seat reassignment, service contention, provider capacity model, or realistic lookup latency. The flash sale measures logical behavior, not production throughput.
