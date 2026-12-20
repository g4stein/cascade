# Judge walkthrough

CASCADE helps checkout developers reproduce a late payment acknowledgment, see the extra charge their conventional tests missed, and turn the failure into a regression that their CI can rerun.

## 60 seconds in the browser

Start from the repository root. Setup is outside the walkthrough time:

| Windows PowerShell | POSIX shell |
| --- | --- |
| `npm.cmd ci` then `npm.cmd run dev` | `npm ci` then `npm run dev` |

1. Open `http://127.0.0.1:4173/`. On **Simulate → The Last Ticket**, click **Play incident**. The first acknowledgment arrives at 1,001 virtual ms, just after the 1,000 ms timeout. The checkout retries with a fresh key and the ledger records two charges. Click a receipt or **See why** to inspect the events.
2. Choose **Compare Stable Idempotency** and replay or scrub to the end. The retry reuses the original charge. This is a browser policy demonstration, not execution of the developer adapter.
3. Open **Repair → AI Repair**. In **The deadline test**, step both policies, or click **Show result**: the receipt moves from 2,501 to 1,501 virtual ms against a 2,500 ms deadline. Open **The unseen trial**, select a case in the matrix, and use **Verify experiment** for a fresh replay in the browser worker.

## Two minutes in the terminal: developer checkout

No install or credentials needed. Start with `node scripts/check-checkout-ci.mjs` for the one-command comparison, or run the commands below to show exactly how a failing case becomes a test. The conventional suite is green **4/4 for each**: its fake gateway does not model an already-committed charge whose acknowledgment is still in flight. The controlled suite is **4/7 vs. 7/7**; the timing sweep is **6/11 vs. 11/11**. At a 1,000 ms timeout, **999 and 1,000 ms pass** (delivery wins the tie), and **1,001 ms is the first defective failure**. Replay shows the receipt at 1,001 ms and a second charge at 1,100 ms. The expected bad runs below exit `1` with `DuplicateCharges` and `MissingReceipt`; an invalid run or another reason is not a successful demonstration.

**Windows PowerShell**

```powershell
$PSNativeCommandUseErrorActionPreference = $false
$cli = 'server/checkout/cli.mjs'
$bad = 'examples/ticket-checkout/defective.mjs'
$fixed = 'examples/ticket-checkout/corrected.mjs'
$run = "out/judge-$([guid]::NewGuid().ToString('N'))"
$case = "$run/boundary.json"
$reg = "$run/checkout.regression.mjs"

node --test examples/ticket-checkout/conventional.test.mjs
if ($LASTEXITCODE -ne 0) { throw 'Conventional tests failed' }
node $cli sweep $bad --timeout 1000 --from 995 --to 1005 --step 1 --save $case
if ($LASTEXITCODE -ne 1) { throw 'Expected a business failure from sweep' }
node $cli replay $bad $case
if ($LASTEXITCODE -ne 1) { throw 'Expected a business failure from replay' }
node $cli export $case $bad --out $reg
if ($LASTEXITCODE -ne 0) { throw 'Export failed' }
$env:CASCADE_CHECKOUT_MODULE = ''
try {
    node --test $reg
    if ($LASTEXITCODE -ne 1) { throw 'Expected the defective regression to fail' }
    $env:CASCADE_CHECKOUT_MODULE = $fixed
    node --test $reg
    if ($LASTEXITCODE -ne 0) { throw 'Corrected regression failed' }
} finally {
    if (Test-Path Env:CASCADE_CHECKOUT_MODULE) { Remove-Item Env:CASCADE_CHECKOUT_MODULE }
}
```

**POSIX shell** (run as a block)

```sh
(
  set -eu
  cli=server/checkout/cli.mjs
  bad=examples/ticket-checkout/defective.mjs
  fixed=examples/ticket-checkout/corrected.mjs
  mkdir -p out
  run=$(mktemp -d out/judge-XXXXXX)
  case_file="$run/boundary.json"
  reg="$run/checkout.regression.mjs"
  expect1() { rc=0; "$@" || rc=$?; [ "$rc" -eq 1 ]; }

  node --test examples/ticket-checkout/conventional.test.mjs
  expect1 node "$cli" sweep "$bad" --timeout 1000 --from 995 --to 1005 --step 1 --save "$case_file"
  expect1 node "$cli" replay "$bad" "$case_file"
  node "$cli" export "$case_file" "$bad" --out "$reg"
  unset CASCADE_CHECKOUT_MODULE
  expect1 node --test "$reg"
  CASCADE_CHECKOUT_MODULE="$fixed" node --test "$reg"
)
```

The same `$reg` is used twice; the final invocation overrides only the adapter. Read the failing assertion: `DuplicateCharges` and `MissingReceipt`, not a load error. For automated checks of the exact reasons and both controlled suites, use the [CI verifier](scripts/check-checkout-ci.mjs).

## Recorded AI repair: verify it offline

The browser exhibit shows two **previously recorded provider responses** (proposal and revision), not the scripted control or the developer checkout fix. In the unseen matrix: **56/100 → 92/100**, 36 fixed, zero newly broken, eight remaining deadline failures, and **170 → 190 provider operations**. The revision matches the existing Reconciliation behavior; the exhaustive baseline evaluates all 12 legal bounded behaviors on identical inputs. Neither recorded policy qualified on the unseen suite.

Run from a clean checkout in either shell; no install, network, model call or private inputs:

```sh
node lab/replay-repair-demo.mjs
```

Expect `verified: true`, eight replayed suites and public fingerprint `c01456e3bd83980ad6d62fd3e911b782aed6fd61821582fdf0b48c42f8ab6ef0`. To check an exhibit download, run `node lab/replay-repair-demo.mjs "./cascade-repair-demo.json"` using its actual filename. Inspect the [public package](src/data/repair-demo.json), [replay implementation](lab/repair-public.mjs), [developer examples](examples/ticket-checkout/), [checkout verifier](server/checkout/verify.mjs), and [provenance notes](docs/NEXUS-BUILD-LOG.md).

**Trust assumptions:** The checkout result assumes one reserved order, a simulated provider with atomic keys, and the specified virtual event ordering. Run only trusted local adapters; the worker is not a sandbox. Replay verifies saved computations, not provider identity, Nexus routing or when a seed was sampled. The package is unsigned; retain the expected fingerprint independently to detect a consistent replacement. These are finite synthetic cases, not payment guarantees or latency benchmarks.
