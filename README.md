# CASCADE

**Catch the payment failure your tests missed.** CASCADE helps checkout developers reproduce failures that a response-only test double can miss: a payment commits, its acknowledgment is late or lost, and the checkout retries with a new key. Run your own checkout adapter against a deterministic simulated provider, inspect the ledger, and turn a failing timing case into an executable Node regression.

## Quick start

From the repository root, use Node 24 or 26 (the CI matrix). The checkout check and public AI evidence replay below use only Node built-ins; run them even before installing browser dependencies:

```sh
node scripts/check-checkout-ci.mjs
node lab/replay-repair-demo.mjs
```

For the browser demo, run the following and open `http://127.0.0.1:4173/`. In Windows PowerShell, use `npm.cmd` wherever a command says `npm`.

```sh
npm ci
npm run dev
```

Play **The Last Ticket** at the default 1,001 ms acknowledgment. Follow the timeout and retry to the two commits, then try **Stable Idempotency** and see the retry reuse the charge. Open **Repair → AI Repair** for the separate recorded policy experiment. [JUDGE.md](JUDGE.md) has the timed walkthroughs and exact commands for both shells.

## Measured results: two separate experiments

| Developer checkout: same cases, two JavaScript implementations | Defective (new key per attempt) | Corrected (stable key per order) |
| --- | ---: | ---: |
| Conventional tests with a fake gateway | 4/4 | 4/4 |
| Controlled faults with a virtual provider ledger | 4/7 | 7/7 |
| 995–1,005 ms acknowledgment sweep | 6/11 | 11/11 |

With a 1,000 ms timeout, 999 ms passes and an acknowledgment at exactly 1,000 ms wins the tie. At 1,001 ms the defective checkout starts a retry before confirmation, issues one receipt, then incurs a second charge. The generated regression fails on the defective module and passes with the corrected module; only the module changes.

**Recorded AI policy repair:** On the same 100-case workload sampled after the revision was frozen, the original recorded policy passed **56/100** and the revision passed **92/100**: 36 fixed, zero newly broken, eight remaining deadline failures. Simulated provider operations rose from 170 to 190 (**20 additional operations**). Neither policy qualified on that suite. The revision matched the existing **Reconciliation** behavior (`order/lookup/1`); it did not write the developer checkout correction or discover a new policy behavior.

The exhaustive baseline enumerates and deduplicates all **12 legal behaviors** in the bounded key-scope, recovery-mode and timeout grammar, including the named references. It evaluates them on identical workloads; a proposal matching a reference shares its execution and rank. `npm run benchmark` reruns the historical Last Ticket comparison (one primary plus 40 challenges per lookup environment, at 0 and 700 virtual ms). See [Decision Frontier](docs/DECISION.md) and [AI Repair](docs/AI-REPAIR.md#phase-4d-interactive-ai-repair).

## How it fits together

```mermaid
flowchart LR
  A[Trusted checkout adapter] --> B[Checkout harness and virtual provider]
  B --> C[Trace and ledger verifier]
  C --> D[Frozen case and executable regression]
  E[Browser scenarios and recorded policy evidence] --> F[Policy simulator and verifier]
  F --> G[Trace playback, comparisons and offline replay]
```

The checkout harness runs developer callbacks, not the browser's data-only policies. Both use deterministic virtual time; each verifies its own execution contract. The browser bundles a static app with local workers; it does not make real payments or model calls. See [Architecture](docs/ARCHITECTURE.md) and [Simulation](docs/SIMULATION.md).

## CI and your own checkout

[GitHub Actions](.github/workflows/ci.yml) runs `npm ci`, `node --test`, `npm run build` and the checkout check on pushes to `main` and PRs targeting `main`. The checkout check requires the corrected module to pass, checks the defective module's exact expected findings, and runs the same exported test against both. Worker crashes, invalid executions and unexpected test failures fail the job. No secrets or paid services are needed.

To integrate your own checkout, implement the [adapter contract](docs/DEVELOPER-CHECKOUT.md#adapter-v1) and add `node server/checkout/cli.mjs check ./path/to/adapter.mjs` to CI. Freeze important failures and keep the generated tests alongside your existing tests. The [CI integration guide](docs/DEVELOPER-CHECKOUT.md#use-in-your-ci) explains which exit codes to accept and how to manage generated paths.

## Reproduce and inspect

- **Build:** `npm run build` writes `dist/`; `npm run preview -- --port 4174` serves it locally. For Chromium automation, run `npx playwright install chromium`, then `npm run test:browser` with the dev server running on port 4173 (or set `CASCADE_URL` to the preview URL). Local artifacts go to ignored `test-results/`; checkout and benchmark artifacts go to ignored `out/`.
- **Developer checkout:** [example implementations](examples/ticket-checkout/), [harness and verifier](server/checkout/), and [manual replay commands](docs/DEVELOPER-CHECKOUT.md#reproduce-in-powershell).
- **Public AI experiment:** `node lab/replay-repair-demo.mjs` independently executes all eight saved suites using the [public package](src/data/repair-demo.json). No dependencies, credentials, network, or private files needed. The same command accepts a downloaded AI Repair report as a path argument.
- **Custom browser scenario:** from **Report**, download the experiment and run the displayed `node lab/replay.mjs` command with the actual filename. It replays the saved inputs and checks verdicts and digests; [Reproduction](docs/REPRODUCTION.md) covers the evidence format and preset CLI.

## Limits and provenance

The harness models a single already-reserved order and atomic provider keys; it does not cover concurrent orders, real processor behavior, or production persistence. Use trusted adapters only: the worker watchdog is not a sandbox. Finite synthetic workloads cannot prove reliability. Virtual milliseconds are not wall-clock measurements, and provider operations are not monetary costs. Public replay checks consistency, not provider identity, sampling date, or Nexus routing. The [build log](docs/NEXUS-BUILD-LOG.md) separates development assistance, recorded provider metadata and deterministic evaluation. Private account evidence is not part of this repository.
