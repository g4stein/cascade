# Phase 4A: Trustworthy repair proposals

Phase 4A accepts a bounded JSON proposal and measures the submitted policy. It makes no model calls, changes no simulator or verifier semantics, and has no UI. The four checked-in examples are manual fixtures (not live AI outputs). Development used ChatGPT Codex with unverified Nexus routing.

## Diagnostic packet (schema 1)

The application chooses a **primary** scenario and source policy and runs them through `runCandidate`, including the independent verifier. Only complete runs with a failed verdict can produce a packet; passing and incomplete runs are rejected. The CLI uses Last Ticket, seed 42, acknowledgment at 1,001 virtual ms, and Fresh Key.

The packet contains the scenario ID and schema, provider timing/capabilities, client timeout and retry budget, deadlines and acknowledgment requirements, execution limits, workload counts and selected injected faults. It also contains the source policy, failure categories, violated invariants, selected event citations, measured counts and latency, supported repair fields and the source trace SHA-256. `causalEvents` are in trace order and carry event, order, attempt, charge and parent IDs, event type, and virtual time. The packet omits raw payloads, seed, buyer IDs, descriptions, full workload, task ledger and run ID. It never takes holdouts, their seeds or results, benchmark winners, credentials or environment variables as input. Only send diagnostics derived from approved public or synthetic scenarios; identifiers in a caller-supplied primary scenario are not automatically anonymized.

The compact UTF-8 packet is capped at 16,384 bytes. It keeps the first eight verifier findings, takes the first cited event per retained finding, then remaining citations, ancestors, run boundaries and events on the affected orders until it has 32 events. Up to eight global or affected-order faults are retained in input order. All distinct violated invariant names are retained. `omitted` gives counts of all unexported events/findings/faults; a retained finding's `citedEvents` is its original citation count. Parent links can point outside the slice. Only IDs actually present in `causalEvents` may be cited by a proposal. An over-budget projection fails closed.

## Proposal schema (version 1)

| Field | Contract |
| --- | --- |
| `schemaVersion` | Exactly `1` |
| `diagnosticFingerprint` | Lowercase SHA-256 of the canonical diagnostic packet, printed by `diagnose` |
| `diagnosis` | Nonblank text, max 400 UTF-16 code units |
| `supportingEventIds` | 1–12 distinct IDs visible in the bound diagnostic |
| `policy` | Exactly `keyMode` (`attempt` or `order`), `timeoutMultiplier` (integer 1–4), `recovery` (`retry` or `lookup`); lookup requires order keys |
| `explanation`, `expectedBehavior` | Nonblank text, max 600 UTF-16 code units each |
| `assumptions`, `tradeoffs` | Each 1–4 nonblank text items, max 200 UTF-16 code units per item |
| `modelClaim` | Optional and imported-only: exactly `provider` and `model`, nonblank text, max 100 UTF-16 code units each |

The boundary accepts UTF-8 JSON, not code or Markdown fences: max 8,192 bytes and 32 nested containers. It rejects duplicate members, unknown or missing fields, bad types, forbidden control characters in text, invalid citations, stale diagnostics and unsupported policy combinations. Errors have `code`, `path` and `message`. Validation is fail-fast. Application code assigns the policy ID and policy schema version before calling `validatePolicy`. There is no caller-supplied candidate ID, verdict, score, challenge setup or simulator hook. Descriptive text is inert, not trusted as fact, never executed and not passed to the simulator. If shown in a future UI it must be rendered as text.

The Phase 4A CLI defaults to `imported`; `--manual-fixture` declares an operator-provided manual fixture. An imported `modelClaim` is just a claim. Provenance is separate from the envelope, and neither labels nor hashes prove authorship, provider, or routing. Provider origin cannot be asserted through the Phase 4A import path. Keep credentials, account evidence and private information out of inputs intended for export or Git.

## Evaluation and replay

Validation trims surrounding prose whitespace, sorts citations by trace sequence, preserves the order of assumptions/tradeoffs and canonicalizes and deep-freezes the normalized snapshot. SHA-256 identifies the three executable fields, the full normalized proposal (including diagnostic binding), and the bound diagnostic separately. The diagnostic also identifies the full source execution. The CLI reconstructs the incident before accepting a diagnostic or a bound proposal.

`evaluateRepairs` runs the four references plus each distinct, non-reference proposal behavior using `compare`. Descriptions with the same behavior share one execution/ranking slot; a reference-equivalent proposal has its own trusted proposal ID but points to the reference's existing result. It cannot enter again under a second ID. Qualification is earned only by passing the independent verifier on the primary and all supplied holdouts. The existing completion, calls per completion, pooled virtual p95 and complexity priorities are unchanged; ties are shared, and failed runs never rank. The CLI uses **only the primary**, while the evaluation API accepts up to 32 evaluator-supplied holdouts (not proposer-supplied). `qualifiesOnEvaluation` is scoped to those inputs, not a production approval.

The export separates predictions in `accepted[].proposal` from measured primary counts and latency, findings, and counterexamples in `results` and full schema-4 comparison evidence in `comparison`. Deltas are **candidate minus failed source**; negative duplicate counts or latency mean reductions, positive completion counts mean increases, and unsampled latency deltas are `null`. Read deltas alongside the full verdict: a fast failure is not an improvement. No model assertion influences a verdict or rank. Repair replay accepts at most 12,000,000 UTF-8 bytes, reruns the failed source and the comparison, revalidates proposals and checks the full canonical artifact. The embedded `comparison` also works with native comparison evidence replay when extracted as its own JSON file. Replay detects mismatches, not deliberate replacement with a different fully recomputed experiment; neither evidence format is signed. The full repair export is for the evaluator, **not** the proposer: it includes primary inputs, complete traces and any supplied holdouts.

### Reproduce the CLI demonstration (PowerShell)

```powershell
node lab/repair.mjs diagnose
$d = 'out/last-ticket-diagnostic.json'
$f = 'lab/fixtures/repair'
node lab/repair.mjs validate $d "$f/manual-stable.json" --manual-fixture
$result = node lab/repair.mjs evaluate $d "$f/manual-stable.json" --manual-fixture | ConvertFrom-Json
node lab/repair.mjs replay $result.path
node lab/repair.mjs evaluate $d "$f/manual-order-retry-2.json" --manual-fixture
node lab/repair.mjs evaluate $d "$f/manual-ineffective.json" --manual-fixture
node lab/repair.mjs validate $d "$f/manual-malformed.json" --manual-fixture
```

Expect the stable repair to pass with one charge, two calls and one ticket at 1,001 virtual ms. The non-reference order-key ×2 retry passes with one call. The ineffective Fresh Key equivalent retains a duplicate charge and fails. The malformed fixture tries to set `policy.id`; validation rejects it with a nonzero exit code. Results are written to ignored `out/`.

## Exhaustive baseline and limits

The bounded space contains **12 legal behaviors**: four attempt/retry, four order/retry and four order/lookup configurations. No AI is required to exhaustively search it; `npm.cmd run benchmark` already enumerates the entire space with the conventional verifier and decision rules.

Future experiments should freeze comparable public incidents and hidden holdouts and compare proposal selection against exhaustive best qualifying behavior on the **same** workloads and objectives. Measure diagnosis against the violated invariants and cited causal evidence; measure first-proposal validity, verifier pass rate, rank or tie, and performance gaps using measured metrics. For counterexample-driven revisions, give each proposer the same bounded feedback and revision budget, record which finding the revision fixes and any new regressions, and use a separate unseen set for final evaluation. Count distinct behaviors tried, not prose variants. Report ties, failures and environment-dependent changes instead of claiming novelty when a proposal matches the bounded baseline.

The Phase 4A CLI does not accept custom source scenarios or run hidden challenges. The policy language cannot express behaviors beyond the current schema. Finite runs and synthetic virtual latency do not establish real-world reliability or performance.

## Phase 4B: Bounded server-side generation

The Node-only adapter uses native `fetch` to POST to `https://api.fireworks.ai/inference/v1/chat/completions`. The endpoint is fixed, redirects are refused, and the API key comes only from the server's `FIREWORKS_API_KEY` environment variable. Never set a `VITE_` credential or copy Nexus Desktop authentication. No server or browser inference endpoint is exposed. This checkpoint did not call the live API: `auto` is the requested default, not a verified entitlement, routed model, or guarantee that a particular model will accept JSON mode. Use `--model ID` to select a supported ID when authorized.

The reliability, performance and efficiency perspectives independently receive the same frozen packet and policy contract. The coordinator sends no benchmark answers, other proposals or holdout inputs. Completion text must meet the same Phase 4A schema and cite existing events; generation additionally disallows `modelClaim`. Citation validation checks existence, not whether an explanation follows from the citations. Predictions stay in the proposal; only the simulator and verifier produce measured results. Agreement gets one execution and ranking slot per behavior, including when a reference already occupies it.

### Offline workflow (PowerShell)

```powershell
node server/repair/cli.mjs config
node server/repair/cli.mjs dry-run --all
node server/repair/cli.mjs generate          # disabled; zero requests
$demo = node server/repair/cli.mjs demo-offline | ConvertFrom-Json
node server/repair/cli.mjs evaluate $demo.path
node server/repair/cli.mjs replay $demo.evaluatedPath
```

`config` shows the model, timeout, token limit and whether a key is configured. It does not authenticate. `dry-run` shows the planned request count and perspectives, model, compact diagnostic size in UTF-8 bytes and per-request output token ceiling. The offline demo uses three explicitly labeled scripted transport responses, not three model calls. `evaluate` revalidates the saved proposals and runs only the preset primary; `replay` recomputes an evaluated artifact and checks equality without inference. The original Phase 4A `lab/repair.mjs` commands still handle manual and imported proposals. All new artifacts go to ignored `out/`; review them before sharing.

### Future live test (not run in this checkpoint)

Only after checking model access, applicable pricing and authorization to spend, use an existing inference key. The prompt below avoids putting the key in a command or the shell's history. The first `generate` command is a **single potentially billable request**; use the second form instead only if intentionally authorizing up to three.

```powershell
$env:FIREWORKS_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'Fireworks API key' -AsSecureString)).Password
try {
    node server/repair/cli.mjs config
    node server/repair/cli.mjs dry-run --perspective reliability
    $run = node server/repair/cli.mjs generate --live --perspective reliability | ConvertFrom-Json
    if ($LASTEXITCODE -eq 0) {
        $evaluation = node server/repair/cli.mjs evaluate $run.path | ConvertFrom-Json
        node server/repair/cli.mjs replay $evaluation.path
    } else { $run }
} finally {
    Remove-Item Env:FIREWORKS_API_KEY
}
```

For the three-perspective form, with the key set as above: `node server/repair/cli.mjs generate --live --all`. To adjust limits use `--timeout-ms N` (1–120,000; default 30,000) and `--max-output-tokens N` (1–4,096; default 1,024). There are at most two in-flight requests, one attempt per perspective and at most three attempts per invocation. Request bodies are capped at 24 KiB, provider bodies at 64 KiB (streamed and counted), and proposals at 8 KiB. Output limits and client cancellation do not establish a monetary cap; a timed-out or cancelled request may already have been processed by the provider. No cost or savings estimates are reported.

### Failure handling and provenance

Missing key or invalid settings fail before transmission. HTTP 400, 401, 403, 413, 429 and 5xx are classified separately from transport, timeout, cancellation, malformed or oversized responses, and proposal validation errors. The CLI handles Ctrl+C; queued work is skipped, and in-flight work is aborted. No response body, transport exception text, authorization header or prompt is logged. No failure triggers a retry or fixture substitution. Reports keep successful proposals and failed attempts together; a generation with no accepted proposals exits nonzero. A failed attempt without transmission has no request timestamp or duration.

The generation ledger records the requested model, perspective, diagnostic hash, local request-start UTC time and elapsed wall-clock milliseconds through response handling or abort. Provider-reported model and prompt/completion/total token counts are retained only when supplied in usable form; unknown fields are absent or `null`, not guessed. Accepted proposals have proposal and behavior hashes and a reference-equivalence marker. Evaluation records actual execution separately in Phase 4A evidence, linked by accepted-attempt order. Live-provider and offline-test-double are distinct runtime labels; evaluating or replaying a saved live report displays `previously-recorded-response`, with its origin explicitly unauthenticated. The inner Phase 4A evidence still treats proposal inputs as imports with no verified model identity. Three perspectives are not three verified models.

CASCADE runtime inference uses the Fireworks API; it is not evidence that Codex development traffic went through Nexus Desktop, that `auto` resolved to any particular underlying model, or that any buildathon account received usage credit. ChatGPT Codex assisted development with unverified Nexus routing. Phase 4B does not add policy fields, live validation, revision loops, or a browser feature.

## Phase 4B.2: Offline challenge evaluation

`challenge.mjs` requires the saved generation report **and** its saved primary-only evaluation. It reconstructs the preset failed incident and uses the existing generation/evaluation replay to check diagnostic binding, policy contract, proposal and behavior fingerprints, source execution, and recorded primary results. It requires the reports to agree. The output binds to the SHA-256 digests of both input files, not absolute file paths. The originals are read-only inputs. A provider-reported model is recorded metadata, not authenticated model identity, provider origin or Nexus routing. No credential or inference transport is used in this workflow.

### Run, replay, inspect and export

```powershell
$g = 'out/<original-generation>.json'
$o = 'out/<original-primary-evaluation>.json'
$r = node server/repair/challenge.mjs challenge $g $o | ConvertFrom-Json
node server/repair/challenge.mjs replay $g $o $r.path
node server/repair/challenge.mjs inspect $g $o $r.path targeted/5 order/lookup/2
$test = node server/repair/challenge.mjs regression $g $o $r.path order/lookup/2 | ConvertFrom-Json
node --test $test.path
node server/repair/challenge.mjs feedback $g $o $r.path order/lookup/2
```

The CLI draws one Node-crypto seed only after the validated proposal set is frozen and fingerprinted. It saves and prints the plan path before executing challenges. If interrupted, use `node server/repair/challenge.mjs resume $g $o <saved-plan.json>` to finish the **same** experiment; do not draw again. Case IDs and behavior keys are listed in the saved evidence. `inspect` writes the full single-case execution, verifier output and reduced trace (if failed). `regression` reproduces the selected exact finding; a passing regression means the failure was reproduced, not fixed. `feedback` exports only that reduced case's bounded diagnostic and the selected failure with visible citations. It omits the fresh seed, other workloads, rankings, model prose and raw provider metadata. No revision is requested. Keep the originals, full plan, results, and exports under ignored `out/`; review even the feedback projection before sharing.

### Workloads, metrics and ranking

- **A — historical:** all eight seed-73 challenges, plus the existing 40-case benchmark at each of 0 and 700 ms lookup latency. These are known regressions, not unseen samples. The eight-case suite overlaps the 0 ms benchmark and is not counted as independent evidence.
- **B — fresh sampled:** 100 materialized cases from the post-freeze seed. Fault groups are stratified, while arrival, processing, acknowledgment, restart and lookup times vary deterministically within the sample. Cases include late, delayed, dropped, duplicate and combined restart/response faults. They were fresh for this frozen proposal, not secret after export or suitable as unseen tests of a future revision.
- **C — targeted:** deliberate lost-acknowledgment deadline boundaries, reply/timeout/lookup ties, late duplicates, restart during lookup, unsupported lookup, a provider outage and loss of both acknowledgments. These probe assumptions, not their frequency.

All 12 legal behaviors, including the four named references and any equivalent proposal, run once per identical case. Cases are evaluated even for candidates that failed the primary so their faults remain visible. The existing objective scores the suite's primary plus challenges by completion, operations per completion, pooled virtual p95, and policy complexity. Qualification still requires a passing primary and every challenge to pass; ties share rank. The historical benchmark uses its own matching primary for each lookup setting. The table and `metrics` in the JSON count **challenge cases only**; `primary` is separate. An incomplete execution is attempted but marked skipped, with its budget-stop reason, and is excluded from aggregate metric samples. Missing receipts count charged orders with no `TicketIssued`; deadline failures count verifier `Deadline` findings. A late ticket still counts as completion, not as a pass. Provider operations count payment requests and lookup requests. Latency percentiles are pooled virtual ticket latency, not wall time. Deltas are candidate minus each qualifying exhaustive leader; no gap or rank is assigned where no behavior qualifies.

The JSON includes all 12 metric rows per suite, exact results and findings per case, shared rankings, reduced counterexamples, and canonical proposal/workload/results fingerprints. Replay regenerates the materialized cases from the saved seed and suite definitions, reruns all candidates and reduction, and compares the full canonical artifact. Changed scenarios, counts, rankings, source inputs or fingerprints are rejected. This does not authenticate the provider response or prove when a seed was sampled; a different fully recomputed experiment is not distinguishable from a genuine one without an independently retained fingerprint.

### Measurements from the first recorded repair

The local artifact reports `glm-5p3` and proposes order-scoped keys, lookup recovery and a 2× timeout. The replayed primary passed with one charge, one provider operation and one ticket at 1,001 virtual ms. That did not establish challenge qualification. The recorded repair's challenge-only metrics were:

| Suite | Attempted | Passed / failed / skipped | Duplicates / missing receipts / deadlines | Completion | Ops/completed | Virtual p50 / p95 / p99 / worst (ms) | Rank and exhaustive leader |
| --- | ---: | --- | --- | ---: | ---: | --- | --- |
| A: seed 73 | 8 | 8 / 0 / 0 | 0 / 0 / 0 | 100% | 1.50 | 1807 / 2000 / 2000 / 2000 | 1, order/lookup/2 |
| A: benchmark, 0 ms | 40 | 40 / 0 / 0 | 0 / 0 / 0 | 100% | 1.55 | 2000 / 2341 / 2446 / 2446 | 1, order/lookup/2 |
| A: benchmark, 700 ms | 40 | 19 / 21 / 0 | 0 / 0 / 21 | 100% | 1.55 | 2700 / 3041 / 3146 / 3146 | Unranked; order/retry/1 won |
| B: fresh | 100 | 51 / 49 / 0 | 0 / 0 / 49 | 100% | 1.73 | 2432 / 4392 / 4573 / 4598 | No qualifier |
| C: targeted | 15 | 10 / 5 / 0 | 0 / 0 / 3 | 100% | 2.07 | 2200 / 4900 / 4900 / 4900 | No qualifier |

At 700 ms, the AI behavior used 0.20 fewer operations per completion than Stable Idempotency (`order/retry/1`), but passed 21 fewer cases with p95 1,500 ms higher. Stable Idempotency passed the most cases in both fresh (93/100) and targeted (14/15) suites, but neither it nor any other behavior qualified there. It left seven fresh and one targeted charged orders without a receipt. The two targeted AI failures not counted as deadlines were verifier ordering, causality and protocol findings on the unsupported-lookup and first-outage fallback paths. These are measured simulator/verifier findings, not evidence of production defects.

The repair's 2,000 ms timeout leaves only 500 ms for lookup when the acknowledgment is lost. With lookup durations of 0, 100, 499, 500, 501 and 700 ms, the ticket arrived at 2,000, 2,100, 2,499, 2,500, 2,501 and 2,700 ms respectively. The first four passed; the last two violated `Deadline`. A reply exactly at 2,000 ms precedes timeout; a reply at the 2,500 ms lookup timestamp precedes lookup. A restart during the longer lookup moved receipt issuance to 4,900 ms. The minimized counterexample was already one order: in `targeted/5`, the provider commits and loses the first acknowledgment, `E7` times out at 2,000 ms, `E8` requests lookup, `E9` finds the charge at 2,501 ms, and `E10` issues the late ticket cited by `Deadline`.

Fresh seed: `1464122924`. Fresh workload SHA-256: `538991c8856b77f1f38bc8e757452c4c8e50e713973b95b4af1cf63342c641dc`. This was a single finite synthetic sample, not a reliability estimate or proof. A future revision would need separate unseen workloads and the same evaluation rules.

## Phase 4C: Counterexample-guided revision

The CLI replays the recorded generation, its primary evaluation and the challenge evaluation before preparing a revision. It selects `order/lookup/2` and its `targeted/5` `Deadline` failure. The request packet (16,384 UTF-8 bytes max) includes the original diagnostic, accepted policy, and existing bounded projection of the reduced case with the verifier finding and visible timed citations. It omits other candidates, ranks, exposed or unseen workload plans and seeds, raw imported prose and provider metadata. Review the packet before authorizing any request. The system message treats it only as data and offers no repair recommendation.

The response must be a single JSON object with exactly `revisionInputFingerprint` (copied from the packet) and `proposal` (the Phase 4A proposal object, without `modelClaim`). The proposal's `diagnosticFingerprint` and citations must refer to the **counterexample** diagnostic. The bounds, legal policy grammar and rejection rules still apply. An unchanged policy is allowed. The `import` command validates a raw envelope from disk and labels it unauthenticated; it cannot establish provider provenance. A provider attempt records the reported model, usage and known timing headers if available, separately from local wall-clock duration. None authenticates identity. Rejections preserve structured codes, not raw provider response text. A rejected or failed attempt can be packaged and replayed as a no-evaluation outcome; it does not draw a seed.

### Offline demonstration (PowerShell)

Enter paths to the three existing local parent artifacts when prompted. Keep the packet, reports, plans and evaluation under ignored `out/`.

```powershell
$cli = 'server/repair/revision-cli.mjs'
$parents = @(
    (Read-Host 'Recorded generation JSON path')
    (Read-Host 'Recorded primary evaluation JSON path')
    (Read-Host 'Recorded challenge evaluation JSON path')
)
$inputPacket = node $cli prepare @parents | ConvertFrom-Json
node $cli validate @parents $inputPacket.path
node $cli dry-run @parents $inputPacket.path
$demo = node $cli demo-offline @parents $inputPacket.path | ConvertFrom-Json
$result = node $cli evaluate @parents $demo.path | ConvertFrom-Json
node $cli replay @parents $result.path
```

The scripted control keeps the original policy: zero fixed or newly broken cases in every paired comparison, and the selected deadline remains violated (ticket at 2,501 virtual ms against a 2,500 ms deadline). On the recorded local demo, both slots passed 51/100 exposed sampled cases and 52/100 newly sampled cases; they did not qualify on either suite. One of the newly sampled cases failed under every behavior. The different pass counts are across different cases, not an improvement. Inspect `paired` and `selectedCounterexample` in the evaluation for the full breakdown. The demo is not an AI revision.

To validate and evaluate an already recorded raw response envelope, use:

```powershell
$responsePath = Read-Host 'Recorded revision response JSON path'
$importedRevision = node $cli import @parents $inputPacket.path $responsePath | ConvertFrom-Json
$result = node $cli evaluate @parents $importedRevision.path | ConvertFrom-Json
node $cli replay @parents $result.path
```

### One future authorized live revision (not run)

Use the prepared `$parents` and `$inputPacket`, and confirm model access, pricing, packet contents and authorization first. The `revise --live` line makes at most **one potentially billable request**. Without `--live`, it makes none. There are no automatic retries or fixtures on this path.

```powershell
$model = Read-Host 'Authorized Fireworks model ID'
node $cli dry-run @parents $inputPacket.path --model $model
$env:FIREWORKS_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'Fireworks API key' -AsSecureString)).Password
try {
    $revision = node $cli revise @parents $inputPacket.path --live --model $model | ConvertFrom-Json
} finally {
    Remove-Item Env:FIREWORKS_API_KEY
}
if ($revision.path) {
    $result = node $cli evaluate @parents $revision.path | ConvertFrom-Json
    node $cli replay @parents $result.path
}
```

### Evaluation and replay contract

- The original primary, exact selected case, historical/targeted suites and old 100-case suite (seed `1464122924`) are all **exposed** for this revision. `targeted/5` is both a standalone comparison and part of the targeted suite; do not double-count it. The seed-73 suite still overlaps the historical benchmark.
- The distinct **unseen** 100-case suite uses a cryptographically random seed drawn after the validated revision is frozen and fingerprinted. It is a sample from the same generator, not a new workload distribution. The seed and cases stay offline. The primary used as the ranking gate for that suite is still exposed.
- `evaluate` saves the plan before running the paired evaluation. Calling it again with the same report reuses that plan. To continue from a saved plan, use `node $cli resume @parents $revision.path $savedPlanPath` (or use `$demo.path` for the scripted control). If interrupted while writing the plan itself, a partial file fails closed rather than drawing another seed.
- Each suite evaluates every legal behavior once per case. Original, revision and reference names share a behavior's execution and rank. Qualification still requires a passing primary and every case passing; ranking uses the existing scoring and tie rules. There is no combined rank across suites. `paired` records the four pass/fail transitions separately from transitions involving skips, and lists cases where all 12 behaviors failed. Metrics separate correctness (duplicate charges, missing receipts and deadlines), completion, provider operations per completion, and pooled virtual p50/p95/p99/worst latency. Except in the standalone primary comparison, paired counts are challenge-only.
- Revision evidence schema 1 embeds the report and plan and binds the proposal, feedback, parent file bytes, workloads and results. Replay needs the same three original parent files, not credentials or inference. It independently recomputes the simulations and comparisons. Hashes detect inconsistencies, not authenticity or the actual time of sampling. Retain the original report and plan if the sampling history matters. Do not treat the sample as unseen again after inspecting it.

## Phase 4D: Interactive AI Repair

Open **Repair → AI Repair**, or follow the link after the Fresh Key Last Ticket run finishes. Read it in order or jump to any chapter. The two counterexample lanes use one virtual clock and expose exact event IDs; the boundary annotation compares the actual ticket event with the deadline. The 10 × 10 matrix is the materialized unseen trial, not a generated visualization. Filter it, then select a case to replay its two policies and check the causal events against the paired suite rows. The exhaustive comparison includes all 12 deduplicated legal behaviors and each workload separately. The Reconciliation reference and the revision occupy one behavior slot.

### What the public exhibit establishes

- **Recorded inference:** the first proposal and subsequent revision are from two previously recorded provider responses, not the scripted Phase 4C control. Only reviewed diagnosis and assumption excerpts, event citations, behavior keys, and provider-reported labels are carried forward. No identity, routing, or sampling date is authenticated by the export or replay.
- **Simulated execution:** the recorded source incident and selected counterexample were replayed before publication. On the unseen trial the first repair passed 56/100 cases and the revision passed 92/100. It fixed 36 and newly broke none, but eight deadline failures remained. Provider operations rose from 170 to 190 while virtual p95 dropped from 4,000 to 2,820 ms. Neither strictly qualified. Three cases failed under every legal behavior. These are finite synthetic results, not predictions of production reliability, wall-clock measurements, monetary costs, or evidence of a novel algorithm.
- **Independent replay:** the trial recomputes its suite before rendering the matrix. **Verify experiment** checks the package and opening traces, then reruns all eight suites and checks each canonical suite-result hash. Result hashes cover per-case outcomes, trace and scheduler digests, findings, metrics, qualification, and ranks. The historical regressions, exposed workloads, and post-freeze unseen workloads are distinct; the selected counterexample also appears in the targeted suite and is not additional independent evidence. The unseen suite still has an exposed primary gate.

### From a clean clone or an evidence download

```powershell
node lab/replay-repair-demo.mjs                           # uses the checked-in public package
node lab/replay-repair-demo.mjs './cascade-repair-demo.json' # uses a browser export
```

No dependencies, credentials, network calls, or private evidence are needed for the Node replay. Serve the built browser app locally for offline interaction. Replay uses saved scenarios with their exact timing, faults and limits; it never draws a replacement workload. The package SHA-256 covers all public fields except itself. Evidence is not signed: internal consistency is not authenticity, and an entirely replaced, consistently recomputed package needs a separately retained fingerprint for detection.

### Maintainer export from the reviewed private chain

Run the following only where the five original ignored artifacts are available, in this order. Use a new output filename so the reviewed package and the originals cannot be overwritten. Do not copy the inputs to a public directory.

```powershell
node server/export/repair-demo.mjs $generation $primaryEvaluation $challengeEvaluation $revisionReport $revisionEvaluation './out/repair-demo-review.json'
```

The exporter pins the reviewed input bytes, replays the parent chain, revalidates the separate revision report against the nested report, checks the expected private revision results fingerprint, and replays the public projection before writing canonical JSON. Repeat export and compare bytes to `src/data/repair-demo.json`. The scenario field allowlist includes only synthetic simulation inputs; the exporter does not forward provider payloads, headers, account or billing data, private paths, proposal envelopes or private reports. Review any new source files and any change to the reviewed content pins before publishing. This phase made no live inference requests or paid operations.
