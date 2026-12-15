# CASCADE — Break it here. Before it breaks out there.

CASCADE is an interactive incident laboratory for checkout developers. It runs a deterministic simulated payment failure, exposes the causal trace, compares four fixed repair policies, challenges the winner with generated cases, and exports reproducible evidence. No real payment or external model call is made.

## Start on Windows

Use Node 22+ and PowerShell:

```powershell
npm install
npm run dev
```

Open `http://127.0.0.1:4173/`. The application starts with the Last Ticket at a 1,001 ms acknowledgment and plays the actual Phase 2 execution.

Production build and local preview:

```powershell
npm run build
npm run preview -- --port 4174
```

The static output is `dist/`. No API keys, account login or Nexus authentication files are used.

## Five workspaces

1. **Incident** — run real scenarios, change confirmation/timeout/lookup latency, trigger lost acknowledgments and worker restarts, inspect receipts and causal event chains, rewind and step through virtual time.
2. **Futures** — synchronized playback of Fresh Key, Extended Timeout, Stable Idempotency and Reconciliation with actual verifier findings, metrics, ranking and elimination reasons.
3. **Challenges** — freeze the four policy configurations, generate independent cases with seed 73 or a new/custom seed, execute all candidates, and show the primary-to-combined winner transition.
4. **Frontier** — evaluate all twelve bounded policy behaviors against identical primary and challenge workloads, inspect the discrete Pareto frontier, switch among operational, customer-experience and latency-budget objectives, and compare 0 ms, 700 ms or custom lookup environments.
5. **Evidence** — inspect scenario contracts, policy configurations, experiment fingerprints, trace and scheduler-evidence digests, invariant failures, counterexamples and measured virtual metrics. Export full evidence, comparison JSON and regression tests; import supported evidence for verified replay.

The interface never substitutes hardcoded results. Scene state, receipts, policy metrics, findings and rankings come from recorded events and the independent verifier.

Incident supports two shared-state presentation modes:

- **Theater** — compact scene-first incident experience with immediate action and playback.
- **Laboratory** — full controls, causal inspector, advanced fault settings and technical comparison.

Switching modes preserves the selected scenario, candidate, results and virtual time.

## Tests and browser validation

```powershell
node --test
npx playwright install chromium
npm run dev -- --port 4173
npm run test:browser
```

To validate a production preview instead:

```powershell
$env:CASCADE_URL = 'http://127.0.0.1:4174/'
npm run test:browser
```

Browser review screenshots are written to ignored `test-results/`.

## Exact evidence reproduction

Download the experiment from the Evidence view, place the generated JSON file in the repository directory or provide its quoted path, then run the exact command displayed by the application:

```powershell
node lab/replay.mjs "./cascade-evidence-last-ticket-42-c73-8.json"
```

Replay reconstructs the scenario, policies, challenge inputs, events, scheduler task evidence, verdicts, rankings and digests. It rejects any mismatch. Filenames contain a 12-character prefix of a SHA-256 experiment fingerprint derived from engine version, behavioral scenario, policies and materialized challenges. Paths containing spaces are supported by the quoted command.

Evidence schema 4 includes independently verifiable scheduler task records. Schema 3 evidence remains explicitly replayable in legacy mode without scheduler-task validation. A digest establishes content identity; it does not establish source authenticity.

## Preset CLI examples

The following commands create **new preset experiments**. They are not exact-reproduction commands for custom browser settings:

The deterministic engine remains usable without the browser:

```powershell
node lab/demo.mjs
node lab/demo.mjs --scenario last-ticket
node lab/demo.mjs --scenario flash-sale --seed 42
node lab/demo.mjs --compare
node lab/demo.mjs --scenario last-ticket --holdout-seed 73 --regression
node lab/replay.mjs out/last-ticket-42-holdout-73.json
```

The preset command surface does not expose every custom control. Use exported evidence replay when exact equality matters.

## Exhaustive bounded-search benchmark

```powershell
node lab/benchmark.mjs
```

This derives all 12 legal behavioral configurations from the bounded policy schema, validates and deduplicates them by behavior, and evaluates them against identical primary and challenge workloads. It writes ignored `out/policy-benchmark.json`.

Documented settings:

- Primary seed 42, Last Ticket, confirmation 1,001 ms
- Challenge seeds 73, 9123, 555, 2026, 8888
- Eight challenges per seed
- Zero and 700 ms lookup latency

This is the conventional bounded-search baseline for future AI proposal comparisons.

The Frontier workspace uses the same worker benchmark infrastructure. It does not reimplement the engine in the visual layer.

Phase 2.6A uses scenario schema 2, evidence schema 4 and engine `2.1.0`. Scenario-v1 inputs are upgraded with explicit `lookupMs: 0`; evidence schema 2 is rejected, and schema 3 has explicit legacy replay handling.

The original Phase 1 SVG prototype remains available in Git history and its legacy files (`engine.mjs`, `ui.mjs`, `replay.mjs`, `test.mjs`) remain in the repository for compatibility and baseline tests.

## Provenance and limits

All payments and workloads are simulated. Virtual milliseconds are simulated time, not wall-clock performance. Provider calls are operation counts, not monetary estimates. The twelve bounded configurations are reference behaviors, not live AI-generated repairs. Finite scenario testing cannot prove production reliability. Development used ChatGPT Codex assistance; Nexus routing and account usage were not verified in this session. No Nexus statistics, savings or model attribution are claimed. See [AGENTS.md](AGENTS.md), [Architecture](docs/ARCHITECTURE.md), [Simulation](docs/SIMULATION.md), [Verification](docs/VERIFICATION.md), [Decision Frontier](docs/DECISION.md), [Reproduction](docs/REPRODUCTION.md), and the [build log](docs/NEXUS-BUILD-LOG.md).
