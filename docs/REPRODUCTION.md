# Evidence reproduction

## Exact replay

The Evidence view’s **Download Evidence** and **Copy Reproduction** actions use the same controlled filename. Names include a 12-character prefix from a SHA-256 experiment fingerprint derived from engine version, behavioral scenario configuration, policies, challenge seed and materialized challenges. The exact method is:

```powershell
node lab/replay.mjs "./cascade-evidence-<scenario>-<seed>-<fingerprint-prefix>.json"
```

Current filenames use `cascade-evidence-<scenario>-<seed>-<fingerprint-prefix>.json`.

Place the file in the repository directory or pass a quoted path containing spaces. The browser and CLI call the same `lab/replay-core.mjs` implementation.

Browsers may rename a second download of the same experiment. Use the actual downloaded path in the quoted replay command; the displayed command corresponds to the first generated filename.

Replay validates the evidence envelope, reruns the primary and all materialized challenge scenarios, recomputes candidate executions, verifier verdicts, counterexamples and ranking, then compares canonical evidence after normalization. Matching winners alone do not pass.

## Schema boundary

- **Evidence schema 4** contains complete execution inputs plus scheduler task evidence and per-candidate scheduler-evidence digests.
- **Evidence schema 3** remains explicitly readable in legacy mode. It is recomputed without task-ledger output or scheduler-ledger validation.
- **Evidence schema 2 and older** are rejected with a clear version error.

New browser experiments use schema 4. The application labels imported evidence with the schema it actually contains.

## Digests

Each candidate has:

- A **trace digest** over engine version, canonical scenario, policy and normalized event trace.
- A **scheduler-evidence digest** over the processed-task ledger in schema 4.

A digest establishes deterministic content identity. It does not authenticate the author, the machine, the Nexus route, or the truth of the modeled environment.

## Preset commands

Commands such as `node lab/demo.mjs --scenario last-ticket --seed 42 --holdout-seed 73` create a new preset experiment. They do not accept every custom control and are not exact reproduction for custom confirmation delay, timeout, lookup latency, restart, lost acknowledgment, or challenge count. The UI labels them **RUN A NEW PRESET — NOT EXACT**.

## Benchmark

```powershell
node lab/benchmark.mjs
```

The benchmark writes `out/policy-benchmark.json`. It derives the 12 legal bounded-policy behaviors from schema rules, deduplicates by behavior rather than identifier, batches workloads within the existing aggregate event budget, and applies the same completion, call, virtual-p95 and complexity ranking order used by comparisons.

Finite challenge sets are evidence of behavior under those inputs, not proof of universal correctness.
