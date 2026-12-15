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

## Four views

1. **Incident** — run real scenarios, change confirmation/timeout/lookup latency, trigger lost acknowledgments and worker restarts, inspect receipts and causal event chains, rewind and step through virtual time.
2. **Futures** — synchronized playback of Fresh Key, Extended Timeout, Stable Idempotency and Reconciliation with actual verifier findings, metrics, ranking and elimination reasons.
3. **Challenges** — freeze the four policy configurations, generate independent cases with seed 73 or a new/custom seed, execute all candidates, and show the primary-to-combined winner transition.
4. **Evidence** — inspect scenario contracts, policy configurations, canonical trace digests, invariant failures, counterexamples and measured virtual metrics. Export full evidence, comparison JSON and regression tests; import supported evidence for verified replay.

The interface never substitutes hardcoded results. Scene state, receipts, policy metrics, findings and rankings come from recorded events and the independent verifier.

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

## Phase 2 CLI

The deterministic engine remains usable without the browser:

```powershell
node lab/demo.mjs
node lab/demo.mjs --scenario last-ticket
node lab/demo.mjs --scenario flash-sale --seed 42
node lab/demo.mjs --compare
node lab/demo.mjs --scenario last-ticket --holdout-seed 73 --regression
node lab/replay.mjs out/last-ticket-42-holdout-73.json
```

Phase 2.5 uses scenario schema 2, evidence schema 3 and engine `2.1.0`. Phase 2 scenario-v1 inputs are upgraded with explicit `lookupMs: 0`; old evidence schema 2 is rejected rather than silently reinterpreted. Lookup now traverses the deterministic scheduler at a validated provider latency.

The original Phase 1 SVG prototype remains available in Git history and its legacy files (`engine.mjs`, `ui.mjs`, `replay.mjs`, `test.mjs`) remain in the repository for compatibility and baseline tests.

## Provenance and limits

All payments and workloads are simulated. The four repair policies are fixed declarative references, not live AI-generated repairs. Development used ChatGPT Codex assistance; Nexus routing and account usage were not verified in this session. No Nexus statistics, savings or model attribution are claimed. See [AGENTS.md](AGENTS.md), [Architecture](docs/ARCHITECTURE.md), [Simulation](docs/SIMULATION.md), [Verification](docs/VERIFICATION.md), and the [build log](docs/NEXUS-BUILD-LOG.md).
