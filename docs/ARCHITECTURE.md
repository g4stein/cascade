# Architecture

| Module | Responsibility |
|---|---|
| `simulation/scheduler.mjs`, `kernel.mjs` | Binary-heap scheduler and checkout state machine |
| `simulation/trace.mjs` | Immutable event records, canonical JSON and Web Crypto SHA-256 |
| `scenarios/` | Strict data schema, fixture construction and seeded workload materialization |
| `providers/` | Separate inventory ownership and append-only payment ledger |
| `policies/schema.mjs` | Validated policy language and four reference candidates |
| `verifier/` | Independent schema, causal and invariant checks over scenario and evidence |
| `lab/` | Tournament, evidence replay, counterexample reduction, regression export and playback |

`simulate(scenario, policy)` is synchronous and browser/Node portable. `verify(scenario, execution)` imports no simulator or policy implementation. The scenario is the contract; a candidate cannot change it. The Node CLI is only a host for file I/O and measuring real computation time.

The next AI integration should accept only the object validated by `validatePolicy`: a version and ID, `keyMode` (`attempt` or `order`), integer `timeoutMultiplier` (1–4), and `recovery` (`retry` or `lookup`, the latter requires order keys). No executing model-generated source, tools, ledger mutation or verifier changes. Give agents a training scenario and counterexample, freeze proposals, then evaluate with a separately held seed or fixture set. Integrate through an explicitly verified Nexus connection and log provenance separately from public evidence.

`lab/playback.mjs` exposes `playback(executions)` → `{initial, reduce, view}`. Actions are `play`, `pause`, `advance {ms}`, `step {direction}`, `seek {ms}`, `inspect {eventId}`, and `select {policyId?, orderId?, buyerId?}`. Every policy shares a virtual clock; exact event stepping clips only the focused timeline when several events share a timestamp. The renderer supplies elapsed virtual time. Seat owners, charges, tickets and selected history are derived from the trace. Phase 2 has no 3D rendering or browser UI migration.
