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

The CLI defaults to `imported`; `--manual-fixture` declares an operator-provided manual fixture. An imported `modelClaim` is just a claim. Provenance is separate from the envelope, and neither labels nor hashes prove authorship, provider, or routing. Live responses will need a separate trusted integration and provenance path; they cannot be asserted in Phase 4A. Keep credentials, account evidence and private information out of inputs intended for export or Git.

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
