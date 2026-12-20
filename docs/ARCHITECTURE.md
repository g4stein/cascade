# Architecture

## Simulation and evidence core

| Module | Responsibility |
|---|---|
| `simulation/scheduler.mjs`, `kernel.mjs` | Binary-heap virtual scheduler, checkout state machine and scheduled lookup operations |
| `simulation/trace.mjs` | Immutable event records, scheduler-task evidence, canonical JSON and SHA-256 |
| `scenarios/` | Strict schema v2, Phase 2 v1 migration, fixtures and seeded workload generation |
| `providers/` | Independent inventory ownership and append-only payment ledger |
| `policies/schema.mjs` | Validated data-only policy language and four reference candidates |
| `verifier/` | Independent schema, causal, invariant, completion and latency checks |
| `lab/` | Tournament, bounded policy-space benchmark, decision profiles, Pareto classification, replay, experiment fingerprints, counterexample reduction, regression generation and playback reducer |

`simulate(scenario, policy)` and `verify(scenario, execution)` remain portable ES modules. The verifier imports no simulator or policy implementation. Scenario v1 inputs are normalized to schema 2 with `provider.lookupMs = 0`; evidence schema 4 is current, while schema 3 has an explicit legacy replay path. Older evidence is rejected explicitly.

## Browser integration

| Layer | Module |
|---|---|
| Worker protocol | `src/lab/lab-worker.mjs`, `src/lab/operations.mjs` |
| Cancellation and stale-run protection | `src/lab/worker-client.mjs` |
| Application state and controls | `src/app.mjs` |
| Scenario controls | `src/lab/scenario-builder.mjs` |
| Replaceable architectural renderer | `src/ui/stage.mjs`, `src/ui/scene.mjs`, `src/ui/orpheum3d.mjs` |
| Timeline, inspector and settings | `src/ui/timeline.mjs`, `src/ui/inspector.mjs`, `src/views/settings-drawer.mjs` |
| Product views | `src/views/incident.mjs`, `futures.mjs`, `challenges.mjs`, `evidence.mjs` |
| Decision frontier | `src/views/frontier.mjs`, `lab/decision.mjs` |

Every comparison runs in a module Web Worker. Starting a new run terminates the previous worker, so stale results cannot overwrite newer state. Simulation and comparison never execute on the UI thread. Application state, playback state and visual representation are separate; playback animation advances only the virtual clock, and the renderer reconstructs state from visible trace records.

The Phase 2 playback reducer is the sole timeline authority. It supports play/pause, exact event stepping, seeking, policy selection, order selection and inspection. `src/ui/stage.mjs` owns mount, update, resize and dispose around a stable `data-stage-root` insertion point; it does not replace the stage on every application render. The scene consumes visible events, charge and ticket projections, and selected identifiers. It has no timer, payment or verifier logic.

Phase 3B adds a lazy Three.js stage for supported single-seat Last Ticket traces. The SVG remains mounted as the accessible fallback until the first valid WebGL render; unsupported scenarios, forced 2D, import/render failure and context loss stay on SVG. The stage controller guards late imports with a mount token, keeps one canvas, caps pixel ratio, batches static geometry, renders on state change and disposes geometry, textures, materials, shadow resources and the WebGL context. The renderer reads only the ordered visible event prefix and virtual clock supplied by the playback layer. Receipts and guided key moments are HTML controls backed by real event IDs, not canvas hit targets.

Routes map Simulate, Repair, Compare and Report to incident, repair/futures, repair/challenges, repair/ai, frontier and evidence views. Light is the default theme and the choice persists in `localStorage`. The accessible settings drawer owns Escape, focus restoration, focus containment and Apply-and-run.

## Evidence boundary

Exports contain schema version, engine version, frozen scenario, policy configurations, challenge inputs, complete executions, independent verdicts, trace digests, scheduler-evidence digests and counterexamples. Imports are limited to 12 MB in the browser, parsed as JSON, validated by `lab/replay-core.mjs`, recomputed in the worker and compared canonically. Imported verdicts are never trusted directly. CLI replay uses the same core.

`lab/evidence-file.mjs` generates controlled filenames and quoted replay commands. The UI downloads that exact filename and presents `node lab/replay.mjs "./<filename>"` as the primary reproduction method. Scenario/seed demo commands are labeled preset-only because they do not expose every custom control.

The Incident workspace has Theater and Laboratory presentation modes over the same application and playback state. Theater prioritizes the scene, primary action and playback. Laboratory exposes advanced controls and the causal inspector. Switching modes does not rerun simulation or reset selection.

Frontier consumes `lab/benchmark-core.mjs` output through the worker. `lab/decision.mjs` performs mandatory eligibility filtering, discrete Pareto classification, objective ranking and factual comparison text. The SVG chart is a replaceable representation; it receives measured points only and does not simulate or interpolate executable policies.

Phase 4A adds a CLI-only repair boundary: `lab/repair-diagnostic.mjs` projects a verified failed primary run, `lab/repair-proposal.mjs` validates and fingerprints JSON-only proposals, and `lab/repair-evaluation.mjs` uses the existing comparison runner and trace/verdict evidence for evaluation and replay. Descriptive fields never reach the simulator.

Phase 4B adds a Node-only path: `server/repair/cli.mjs` → `generation.mjs` → `fireworks.mjs`. The coordinator sends only the bounded diagnostic and proposal instructions. It routes returned text through Phase 4A validation, then an offline evaluation can reuse the existing evaluator. A separate ledger preserves perspective, response metadata, validation outcome and behavioral agreement without changing Phase 4A evidence or model-claim rules. The full evaluation (including any holdouts) never goes back to the provider. Vite disables custom environment exposure and checks both browser and worker graphs and emitted bundles for server modules and credential/provider markers. There is no public inference endpoint or browser integration. See [AI Repair](AI-REPAIR.md).

Phase 4C uses `server/repair/revision-cli.mjs` and `revision.mjs` to replay the three parent artifacts before preparing the bounded request. The transport receives only the original diagnostic, accepted policy and one verified reduction via the existing feedback projector, plus the opaque input binding. The revision record freezes the validated proposal (or records a rejection) and binds it to the parent hashes, selected counterexample and diagnostic. The provider adapter is opt-in for a single request; the evaluator never calls it.

`lab/repair-revision-evaluation.mjs` materializes a post-freeze unseen sample and evaluates the deduplicated policy space using the existing Phase 4B.2 suite runner. The CLI creates the plan exclusively by revision fingerprint and saves it before execution. Replay regenerates and checks that plan from the saved seed, then recomputes the independent verdicts, paired results and rankings. This adds a separate versioned evidence format without changing prior formats, the simulator, verifier, browser graph or ranking.

Phase 4D adds a separate public evidence schema. The Node-only exporter replays the five pinned, reviewed private files before projecting synthetic scenarios, legal policies, two reviewed diagnosis/assumption excerpts and opening trace events. It verifies that the projection reproduces the native per-suite hashes before creating a new file, without importing the private reports into the browser. The shared portable `lab/repair-suite.mjs` contains the existing evaluator and pairing code; `lab/repair-public.mjs` checks and replays the public package directly from materialized cases, not generators. The lazy exhibit uses its own module worker, so case inspection and full verification run independently of the Incident worker. Presentation advances or steps only through recorded event prefixes; selected case traces must reproduce the rows from the verified suite before appearing. Private evidence remains a separate offline chain.

Phase 5B adds a separate [Node-only developer harness](DEVELOPER-CHECKOUT.md) under `server/checkout/`. It runs trusted application callbacks against the existing scheduler, provider ledger and event recorder, not the bounded policy registry. Its independent verifier checks the single-order adapter trace without fabricating policy-specific evidence. The CLI can freeze one-order inputs and export a correctness test that reruns the selected checkout module. This code is outside the browser graph.
