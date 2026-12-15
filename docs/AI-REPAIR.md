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

The CLI does not accept custom source scenarios or run hidden challenges. The policy language cannot express behaviors beyond the current schema. Finite runs and synthetic virtual latency do not establish real-world reliability or performance.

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
