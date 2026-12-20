# Developer Checkout Harness

Run your checkout logic against a simulated, atomic-idempotency payment provider. CASCADE controls virtual timing, commitment, acknowledgments and lookup; **your module decides** when to pay, retry, look up and issue a receipt. Node 22+, no dependencies or credentials required for the harness.

## Reproduce in PowerShell

Run from the repository root. Use a new output directory each time; the CLI does not overwrite files.

```powershell
$cli = 'server/checkout/cli.mjs'
$bad = 'examples/ticket-checkout/defective.mjs'
$fixed = 'examples/ticket-checkout/corrected.mjs'
$run = "out/checkout-$([guid]::NewGuid().ToString('N'))"
$case = "$run/boundary.json"
$reg = "$run/checkout.regression.mjs"

node --test examples/ticket-checkout/conventional.test.mjs
node $cli check $bad                                 # 1: business failures
node $cli sweep $bad --timeout 1000 --from 995 --to 1005 --step 1 --save $case
node $cli replay $bad $case                           # 1: causal trace and ledger
node $cli export $case $bad --out $reg                # 0: writes a runnable test
node --test $reg                                      # 1: demands correct behavior
$env:CASCADE_CHECKOUT_MODULE = $fixed
try { node --test $reg } finally { Remove-Item Env:CASCADE_CHECKOUT_MODULE }
node $cli check $fixed                                # 0: all seven cases pass
node $cli sweep $fixed --timeout 1000 --from 995 --to 1005 --step 1
```

CLI exit codes: **0** success, **1** at least one completed business invariant failure, **2** invalid input, module or execution (takes precedence over 1). Invalid reasons distinguish incompatible/load errors, adapter exceptions, unsupported operations, trace integrity and resource exhaustion. A worker crash or hang is invalid, not a business pass. `--json` returns one versioned JSON object; check its `status`, execution counts, findings and optional `error`. Times named `elapsedMs` are measured wall-clock durations (command batch includes worker start/stop; individual runs include simulation and verification), not simulated latency. `receiptMs` and trace timestamps are virtual.

The sweep checks each sampled integer latency from `--from` to `--to` at `--step` (up to 201 executions; defaults to a window around `--timeout`, normally 995–1005 ms at step 1). First acknowledgment latency is measured from the first request and must be at least processing time. Intervals group adjacent **sampled** executions by status and finding types; the tool scans the entire range without assuming monotonicity or interpolating between samples. `--save` freezes the first completed business failure only; for these fixtures the reduced reproducer is already one order at one measured latency, with no other orders or additional faults to remove. It is not a proof of a global minimum. `replay` runs that input again with the specified adapter and returns its **current** verdict, showing full trace and ledger; it does not trust the stored findings. `export` references the named module and embeds the scenario in a regression requiring a fresh passing verdict, not matching a historical digest or expecting failure. Its default path is `out/checkout.regression.mjs`. Keep or update the generated runner/module relative paths if you move the test; set `CASCADE_CHECKOUT_MODULE` to override the checkout module path relative to the current directory (or use an absolute path).

The conventional tests use a fake gateway whose callbacks represent outcomes; the successful retry test does not model a **committed** first attempt with an acknowledgment still in flight. At 1,001 ms the example can issue a legitimate receipt for the first charge, then incur a second charge when the in-flight retry commits. A single successful response and one receipt are not sufficient to detect that defect. The corrected implementation changes only the idempotency key scope. Neither implementation imports CASCADE policies, verifier logic, or fixtures.

## Use in your CI

1. Keep a reviewed version of CASCADE alongside your checkout code (for example, check out the two repositories at pinned revisions). Implement a trusted local adapter around the logic you want to test and keep ordinary unit tests too.
2. From the CASCADE directory, add `node server/checkout/cli.mjs check ../your-app/checkout-adapter.mjs` as a blocking CI step. Adjust the path for your layout. The harness itself needs only Node. Require exit `0` for a production-candidate adapter; `1` is a business violation and `2` is invalid execution. If you also keep a negative control, require exit `1` **and** check the `--json` report for completion, exact cases and expected findings. Do not treat all nonzero exits as expected.
3. Use `sweep --save` and `export` as shown above to freeze new failures. Check in reviewed regression tests with their runner/module paths intact (or regenerate them using the same frozen input). Run a generated file explicitly with `node --test path/to/checkout.regression.mjs`. To check a different adapter with the identical regression, set `CASCADE_CHECKOUT_MODULE` for that invocation. If you retain a defective control, verify the test assertion itself, not just its nonzero exit.

CASCADE's [GitHub Actions workflow](../.github/workflows/ci.yml) calls `node scripts/check-checkout-ci.mjs` from the repository root. This dependency-free reference check requires all seven corrected cases to pass, checks the defective case IDs and findings, verifies both timing sweeps, replays the first failing sample, and checks the exported test's structured failure and pass results. It writes fresh files under ignored `out/checkout-ci-*`, never overwrites a frozen case, and needs no credentials.

## Adapter v1

Give `check`, `sweep` or `replay` the path to your own ESM file. Wrap your existing business logic around the following dependency interface; do not import CASCADE internals into that module. The same contract is used by the example:

```js
// my-checkout.mjs — minimal example (no recovery if its acknowledgment is lost)
export const adapterVersion = 1
export function startCheckout(order, checkout) {
  checkout.pay(`checkout/${order.id}`, ({outcome, chargeId}) => {
    if (chargeId) checkout.issueReceipt(chargeId)
    else if (outcome === 'declined') checkout.fail('declined')
  })
}
```

Save the snippet as `out/my-checkout.mjs` (or use a local path outside the repository) and run `node server/checkout/cli.mjs check out/my-checkout.mjs --json`. Expect a lost-acknowledgment failure with this minimal module; add recovery based on the dependencies below.

- `order` is immutable `{id, buyerId, seatId, amountMinor}` for one already reserved order, arriving at virtual time zero. Keep app state in local closure(s) created by `startCheckout`, not in mutable module globals. The module is imported once per CLI batch.
- `checkout.timeoutMs` is the public app timeout setting; the harness does not start retries itself. `checkout.now()` returns current virtual milliseconds. `after(ms, callback)` accepts integer delays 1–50,000 ms, returning an opaque handle. `cancel(handle)` is safe on known canceled/fired handles; unknown handles are invalid.
- `checkout.pay(key, onAcknowledgment)` sends the order amount; it returns nothing. Keys use ASCII letters/digits and `._:/-`, start alphanumeric, and contain at most 96 characters. An acknowledgment contains only `{outcome, chargeId}`; outcome is `committed`, `reused`, or `declined` and `chargeId` is null on decline. A missing acknowledgment does **not** call the function or imply a decline.
- `checkout.supportsLookup` signals capability. `checkout.lookup(callback)` reads the first committed charge for the order **at lookup completion** and returns nothing synchronously. Its eventual callback receives `{outcome: 'found'|'not-found', chargeId}`. Calling it when unavailable is invalid.
- `checkout.issueReceipt(chargeId)` records a receipt attempt. Supply a charge ID previously seen on an acknowledgment or supported lookup. It does not end the simulator or cancel payment operations. `checkout.fail('declined'|'payment-unconfirmed')` records an app terminal failure; only a confirmed decline with no charge is a successful decline case.
- Entry point and callbacks must return `undefined` synchronously. Call dependencies only from these invocations. Use harness scheduling rather than promises, real timers, network I/O, wall clocks, randomness or global state. Unsupported API use fails closed, even if the adapter catches the immediate error. Adapt service boundaries via injected callbacks; this is not a wrapper for an arbitrary HTTP service.

## Faults, ordering and guarantees

The preset suite tests normal acknowledgment, one millisecond before/at/after timeout, longer delay, first acknowledgment dropped after commitment, and permanent decline. The independently scheduled provider commits before it can deliver its response; it retains the charge after a drop. Subsequent requests with the same key reuse the committed charge. First-response timing is relative to the first request; retry acknowledgment timing is relative to each retry. The priority order at equal virtual time is arrival, provider processing, delivery, timer, then lookup; ties within a priority run in insertion order. Consequently a delivered acknowledgment can cancel a tied timeout. Non-canceled work drains even after a receipt.

The callback trace is not a policy execution. The policy verifier requires policy-specific key, retry, reservation, and task semantics that do not apply here. The separate verifier reconstructs charges from ordered events and checks provider results, timings, causality, request/disposition relationships and terminal evidence without importing checkout logic. It rejects duplicate commitments, a missing matching receipt **per charge**, multiple receipts, receipts without observed confirmation, unjustified declines, unresolved/conflicting outcomes, and outcomes after the inclusive deadline. Findings on an incomplete run are provisional; an incomplete run never passes. There is no claim about global inventory, concurrent orders or the original policy verifier's full invariant set.

Only a single already-reserved order, fixed amount, atomic keys, deterministic first-response delay/drop, permanent decline and optional order lookup are modeled. No concurrency across orders, restarts, partial payments, real persistence or processor-specific behavior. Scheduled tasks (including cancellations), emitted trace events and virtual duration are capped; the CLI also has a 10-second worker batch watchdog. This watchdog bounds ordinary blocking mistakes; it is not a security or resource-isolation guarantee.

**Trusted local code only.** Imported modules and dependencies execute with the user's local authority, including import-time code. The worker starts without inherited environment variables but is **not a secure sandbox**; local code can still access files, processes and the network. Review modules before running them; never supply production credentials, real payment clients, untrusted uploads, or customer data. The harness never calls a real provider or model and has no public execution endpoint. Passing these cases does not establish production reliability.
