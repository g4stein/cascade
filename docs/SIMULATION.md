# Simulation contract

Scenario schema 2 specifies `timeUnit: "ms"`, an unsigned 32-bit seed, seat inventory, one order per buyer, a sorted arrival schedule, provider processing/acknowledgment/lookup delays and capabilities, client timeout/retry defaults, requirements, injected faults, and execution bounds. Each order requests a specific seat and has an integer minor-unit amount. Inputs are validated and copied before execution. Runs are bounded by virtual duration and both scheduled actions and recorded events; the closing marker can use one additional record to report a stop. Phase 2 scenario-v1 inputs are upgraded with an explicit zero lookup latency. Browser controls alter behavioral fields directly; they do not append control descriptions to the scenario.

The heap orders actions by virtual milliseconds, priority, then insertion. Priority order is arrival, restart, provider processing, response delivery, timer, lookup. An acknowledgment at a timeout boundary wins. The first acknowledgment delay in a scenario is measured from provider processing; the flagship fixture converts the browser's requested absolute first acknowledgment to this offset. At 1,001 ms the retry is already dispatched, so the acknowledgment cannot stop its commit at 1,100 ms. At the default 1,500 ms the retry's reply can arrive first (1,200 ms).

| Fixture | Condition |
|---|---|
| `last-ticket` | Late acknowledgment after first charge |
| `healthy` | Normal checkout |
| `delayed`, `lost`, `duplicate` | Extra delay, dropped delivery, additional delivery |
| `unavailable` | Temporary payment-processing outage |
| `restart` | Worker restarts after commit |
| `decline` | Permanent payment decline |
| `contention` | Two buyers compete for one seat |
| `slow-lookup` | Reconciliation waits 650 virtual ms for durable provider state |
| `flash-sale` | Seeded 1,000 buyers, 100 seats |

Environmental randomness is materialized before any proposal runs. Request counts cannot change the seed stream or unrelated order arrivals. Per-order/attempt faults apply if that attempt occurs. Outages are half-open windows evaluated at payment processing. Permanent declines take precedence. Lookup is a scheduled provider operation: its request is recorded at timeout, its result appears after the validated `provider.lookupMs`, and it observes durable ledger state at the actual lookup timestamp. A restart can invalidate an in-flight lookup; a lookup returning after a terminal order is recorded as discarded.

A restart is scoped to one order. Durable order identity, reservation, total request attempts, terminal state and provider ledger survive. In-flight checkout listeners and timers belong to an old worker epoch; outstanding provider operations still execute, but old responses are marked lost. A new timeout is armed at restart. A permanent decline releases the seat; unresolved orders retain their reservations. Committed keys are checked atomically when enabled, and there is no refund, cancellation, distributed consensus, money movement, seat reassignment, service contention or provider capacity model. Lookup latency is deterministic, not a measured network trace. The flash sale measures logical behavior, not production throughput.

Every processed scheduler action is also summarized in a task ledger containing its sequence, virtual time, priority, insertion order, action type and emitted event IDs. This ledger is execution evidence, not a success claim. It allows an independent verifier to distinguish processed tasks from emitted event count and to reject inconsistent `RunEnded.processed` metadata.
