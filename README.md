# CASCADE — Break it here. Before it breaks out there.

CASCADE is a deterministic checkout incident lab. Run the same workload against four constrained repair policies, test survivors on generated cases, and export replayable evidence and regression tests. All payments are simulated.

## Run Phase 2 locally

Use Node 22+. No dependencies, network calls, credentials, or API keys are needed.

```text
node --test
node lab/demo.mjs
node lab/demo.mjs --scenario last-ticket
node lab/demo.mjs --scenario flash-sale --seed 42
node lab/demo.mjs --compare
node lab/replay.mjs out/last-ticket-42.json
```

To see why a fix that wins on one incident can fail elsewhere:

```text
node lab/demo.mjs --scenario last-ticket --holdout-seed 73 --regression
node lab/replay.mjs out/last-ticket-42-holdout-73.json
node --test out/last-ticket-42-holdout-73.regression.mjs
```

Artifacts go in ignored `out/`. Keep the generated regression module there, or adjust its relative imports. In the seed-73 example, Extended Timeout wins the primary incident but fails four of eight holdouts. Stable Idempotency and Reconciliation both pass eight of eight; Reconciliation ranks first on the combined workload. The seed is a public reproducibility example, not a secret benchmark.

## Original browser demo

Run `python3 -m http.server 8080 --bind 127.0.0.1` (or `python -m http.server 8080 --bind 127.0.0.1` on Windows), then open `http://127.0.0.1:8080/`. Buyer 042 requests seat B12. Change the first acknowledgment from 1,000 to 1,001 ms and watch an extra charge appear. Select a ledger row to rewind. The UI intentionally still uses the baseline engine and v1 export; replay its file with `node replay.mjs /path/to/cascade.json`. Phase 2 evidence uses the separate `lab/replay.mjs` command.

See [Architecture](docs/ARCHITECTURE.md), [Simulation](docs/SIMULATION.md), [Verification](docs/VERIFICATION.md), and the [build log](docs/NEXUS-BUILD-LOG.md). The four policies are hand-defined references, not live AI repairs. Development used ChatGPT Codex assistance; Nexus routing was not verified in this session. See [AGENTS.md](AGENTS.md) for the competition checklist.
