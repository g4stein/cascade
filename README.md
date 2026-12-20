# CASCADE — Break it here. Before it breaks out there.

CASCADE is an interactive incident laboratory for checkout developers. It runs a deterministic simulated payment failure, exposes the causal trace, compares four fixed repair policies, challenges the winner with generated cases, and exports reproducible evidence. The browser never makes real payments or model calls.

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

## Four grouped workspaces

1. **Simulate** — run real scenarios, change confirmation/timeout/lookup latency, trigger lost acknowledgments and worker restarts, inspect receipts and causal event chains, rewind and step through virtual time.
2. **Repair** — synchronized policy futures, challenge tournaments, and an interactive AI Repair exhibit with a recorded before/after experiment and independent local replay.
3. **Compare** — evaluate all twelve bounded policy behaviors against identical primary and challenge workloads, inspect the discrete Pareto frontier, switch among operational, customer-experience and latency-budget objectives, and compare 0 ms, 700 ms or custom lookup environments.
4. **Report** — inspect scenario contracts, policy configurations, experiment fingerprints, trace and scheduler-evidence digests, invariant failures, counterexamples and measured virtual metrics. Export full evidence, comparison JSON and regression tests; import supported evidence for verified replay.

The interface never substitutes hardcoded results. Scene state, receipts, policy metrics, findings and rankings come from recorded events and the independent verifier.

The interface supports light and dark themes with a persistent local preference. The Theater/Laboratory controls preserve scenario, selected candidate, results and virtual time.

- **Theater** — compact scene-first incident experience with immediate action and playback.
- **Laboratory** — full controls, causal inspector, advanced fault settings and technical comparison.

Switching modes preserves the selected scenario, candidate, results and virtual time.

The Theater stage lazily loads a procedural Three.js miniature for supported single-seat Last Ticket traces. It swaps from the accessible SVG only after a valid render, keeps one mounted canvas, supports a forced 2D mode, constrained rotation and reset, and falls back on unsupported scenarios, render/import failure or WebGL context loss. Payment receipt buttons follow the desktop counter area and move below the stage on phones. Each button represents an actual ledger commit, not a reused payment. Event steps, receipts and the causal inspector share the same trace cursor, so stepping to one event cannot reveal another at the same timestamp. Full-run findings remain separately labeled. Three.js 0.180.0 is bundled under the MIT license; its notice is in `public/THREE-LICENSE.txt`.

## Tests and browser validation

For checkout developers, the **[Developer Checkout Harness](docs/DEVELOPER-CHECKOUT.md)** runs your own trusted local JavaScript checkout against a simulated provider, finds timing regressions, and exports executable Node tests. It is independent of the browser and the built-in policy comparisons.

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

Browser review screenshots are written to ignored `test-results/`. Set `CASCADE_BROWSER_ARTIFACT_DIR` to use a separate run directory.

## Exact evidence reproduction

Download the experiment from the Evidence view, place the generated JSON file in the repository directory or provide its quoted path, then run the exact command displayed by the application:

```powershell
node lab/replay.mjs "./cascade-evidence-last-ticket-42-1234567890ab.json"
```

Replay reconstructs the scenario, policies, challenge inputs, events, scheduler task evidence, verdicts, rankings and digests. It rejects any mismatch. Filenames contain a 12-character prefix of a SHA-256 experiment fingerprint derived from evidence schema, engine version, behavioral scenario, policies, challenge seed and materialized challenges. Browsers may rename duplicate downloads; pass the actual path. Paths containing spaces are supported by the quoted command.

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

## Validated repair proposals

Phase 4A adds a CLI-only, data-only boundary for repair proposals. It exports a compact failed-run diagnostic, validates proposals bound to that diagnostic, and evaluates unique behaviors with the existing simulator, verifier and ranking rules. The samples are local manual fixtures, not live model responses. See [AI Repair](docs/AI-REPAIR.md) for commands, schema and replay.

Phase 4B adds a server-side Fireworks inference adapter, disabled by default. Run `node server/repair/cli.mjs dry-run` to inspect the request plan without a key or network access. No browser credentials or inference endpoint were added.

Phase 4B.2 adds an offline evaluator for previously recorded repairs. It compares the frozen proposal with all 12 legal behaviors on historical regressions, 100 fresh sampled challenges and targeted timing cases. The recorded repair passed the primary incident but did not qualify on the fresh or targeted suite. See [AI Repair](docs/AI-REPAIR.md#phase-4b2-offline-challenge-evaluation) for measured results and replay commands.

Phase 4C adds a CLI-only revision of that recorded repair from its verified `targeted/5` deadline failure. The original and revised behaviors share the same cases and ranking rules as the four references and the complete 12-behavior baseline. The evaluator keeps previously exposed cases separate from 100 cases sampled after the revision is frozen. See [Phase 4C](docs/AI-REPAIR.md#phase-4c-counterexample-guided-revision) for the offline demo, replay, and optional one-request live workflow. No live revision was run during development.

Phase 4D opens the recorded experiment in **Repair → AI Repair**, also linked from the completed Fresh Key Last Ticket failure. Step the two recoveries on one clock, inspect the unseen case matrix, and choose **Verify experiment** to rerun the saved workloads in a browser worker. No private files, credentials, or model calls are needed. The exhibit export can be checked with `node lab/replay-repair-demo.mjs "./cascade-repair-demo.json"`. See [public evidence provenance and reproduction](docs/AI-REPAIR.md#phase-4d-interactive-ai-repair).

The Frontier workspace uses the same worker benchmark infrastructure. It does not reimplement the engine in the visual layer.

Phase 3A uses scenario schema 2, evidence schema 4 and engine `2.1.0`. Scenario-v1 inputs are upgraded with explicit `lookupMs: 0`; evidence schema 2 is rejected, and schema 3 has explicit legacy replay handling.

The original Phase 1 SVG prototype remains available in Git history and its legacy files (`engine.mjs`, `ui.mjs`, `replay.mjs`, `test.mjs`) remain in the repository for compatibility and baseline tests.

## Provenance and limits

All payments and workloads are simulated. Virtual milliseconds are simulated time, not wall-clock performance. Provider calls are operation counts, not monetary estimates. The twelve bounded configurations are reference behaviors, not live AI-generated repairs. Finite scenario testing cannot prove production reliability. The Phase 3B procedural theater adapts the supplied ChatGPT Codex Three.js concept study; generated concept references are visual guides, not runtime assets. Development used ChatGPT Codex assistance with unverified Nexus routing. No Nexus-generated code, account statistics, savings or model attribution are claimed, and the entry remains in the mixed open + closed model category. See [AGENTS.md](AGENTS.md), [Architecture](docs/ARCHITECTURE.md), [Simulation](docs/SIMULATION.md), [Verification](docs/VERIFICATION.md), [Decision Frontier](docs/DECISION.md), [Reproduction](docs/REPRODUCTION.md), and the [build log](docs/NEXUS-BUILD-LOG.md).
