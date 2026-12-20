# CASCADE Phase 2 build log

**Task:** Turn the SVG demo's checkout incident into a separate deterministic simulation and repair-evaluation lab for the Indie / Open + Closed entry. Preserve the existing browser demo and v1 replay.

**Implemented:** `simulation/`, `scenarios/`, `providers/`, `policies/`, `verifier/` and `lab/`; tests under `tests/`; README and engineering docs. The implementation uses a virtual heap scheduler, durable payment and reservation state, worker epochs, four data-only reference policies, explicit contract verification and canonical replay. Playback derives state from trace records. CLI artifacts under `out/` are ignored.

**Observed locally (Node v26.15.0):**

- The original baseline had 7 passing tests. The Phase 2 suite with the baseline had 33 passing tests, zero failures or skips. The suite sweeps 100–3,000 ms, checks the 1,000-buyer sale across multiple seeds and compares SHA-256 digests over ten repeated restart executions. Tampered evidence is rejected.
- `node lab/demo.mjs --compare` ran all nine fixtures. Flash sale seed 42 recorded 100 tickets, 100 charges and 900 reservation rejections per policy, with no duplicate charges.
- The primary Last Ticket run selected Extended Timeout. With eight seed-73 holdouts, it passed only four holdouts; Stable Idempotency and Reconciliation passed all eight. Reconciliation ranked first on that combined workload.
- `node lab/replay.mjs out/last-ticket-42-holdout-73.json` reproduced the comparison, all candidate digests and the outcome. The exported `node:test` module passed all 23 regression checks.

**Provenance and limits:** ChatGPT Codex assisted implementation and testing. Nexus routing, usage, model identities, credits, registration and savings were not verified in this session; no claims are made about them. No live model wrote repairs in the lab. Reference policies, public generated cases and simulated outcomes are not measurements of real payment systems. Account/dashboard proof remains private.

**Submission connection:** The reproducible demo is to trigger the duplicate charge, show the apparent timeout fix winning the first incident, then replay an independent challenge set that eliminates it. Next, verify Nexus-connected Codex separately and record a genuine constrained-policy contribution for the submission.

## Phase 2.5 — interactive laboratory

**Task:** Replace the Phase 1 interface with a premium browser laboratory backed by the Phase 2 engine, comparison, verifier and playback modules, while preserving the deterministic CLI and legacy files.

**Implemented:** Vite application and module worker boundary; incident, futures, challenges and evidence views; custom SVG theater; event-driven receipts and request tokens; synchronized timeline controls; causal inspector; scenario controls; fixed-policy comparison cards; seed-73 and generated challenges; evidence export/import with verified replay; regression export; responsive layouts and reduced-motion support.

**Engineering decisions:** Vite was adopted for development, worker bundling and static production output; React was not added. Each comparison terminates the previous worker before starting, preventing stale results. The browser imports the same runner, verifier, replay core and playback reducer used by Node. Scenario schema was advanced to 2, evidence schema to 3 and engine version to `2.1.0`. Provider lookup latency is now scheduled virtual work with explicit restart and terminal-state handling. Phase 2 scenario-v1 inputs migrate with zero lookup latency; older evidence is rejected.

**Tests performed:**

- `node --test`: 40 passed, 0 failed. Added lookup latency, restart-in-flight lookup, schema migration, ranking-change, seed-73 reversal, policy-switch synchronization and browser-safe evidence replay tests.
- `npm run build`: succeeded with Vite 7.3.8 and relative asset paths. Output: 0.67 kB HTML, 39.80 kB CSS (8.75 kB gzip), 73.96 kB main JS (22.41 kB gzip), 35.83 kB worker JS.
- `node tests/browser.mjs` against the production preview: passed incident playback, duplicate-charge receipts, stable-key behavior, restart/end reconstruction, 1,000/1,001 boundary controls, futures, challenge execution, evidence download/import validation, and all requested viewport overflow checks.
- Measured flash-sale comparison through worker completion to aggregate render: 769.2–832.9 ms wall-clock across the local production-preview audits. This is a local integration observation, not a benchmark or provider performance claim.

**Browser validation:** Chromium headless via Playwright. Representative screenshots were generated under ignored `test-results/`: `01-incident.png`, `02-duplicate-charge.png`, `03-futures.png`, `04-challenge.png`, `05-evidence.png`, `06-mobile.png`.

**Known limitations:** The scene is a lightweight SVG miniature, not the Phase 4 Three.js city. The four policies remain fixed references. Lookup latency is deterministic. Flash-sale visual aggregation is intentionally bounded to 100 seat cells plus selected transaction inspection. Imported evidence is limited to 12 MB and schema 3. No live AI proposal layer, authentication, real payments or production infrastructure exists.

**Remaining integration:** Connect a verified Nexus-routed proposal workflow that emits only validated policy data, then evaluate proposals through the existing freeze/worker/verifier boundary. Verify Nexus account activity separately before making any attribution or usage claim.

## Phase 2.6A — evidence integrity and reproducibility

**Task:** Correct the lossy reproduction command, make scheduler processing independently auditable, repair challenge-state wording and user metrics, and preserve the bounded policy-space benchmark.

**Implemented:** Exact filename-based replay is now the primary Evidence action. Download and Copy Reproduction share a controlled filename and quoted command. Custom scenario descriptions no longer include browser-control prose, so presentation controls do not alter execution identity. Evidence schema 4 adds a compact scheduler-task ledger and scheduler-evidence digests while schema 3 remains explicitly replayable in legacy mode.

The verifier now reconstructs task/event coverage independently. It verifies task order, task identity, emitted event membership, exact event coverage, resource limits, and equality with `RunEnded.processed`. It does not compare processed tasks to event count.

Challenge rows now distinguish primary failure, incomplete primary execution, challenges not requested, incomplete challenge evaluation, evaluated pass/fail and qualification. Negative sorting internals are formatted as positive completion percentages. Pluralization, unavailable values, calls-per-order precision and virtual-millisecond units use shared formatting utilities.

**Validation:**

- `node --test`: 50 passed, 0 failed.
- Ten-case browser-to-CLI reproduction: 10/10 exact canonical evidence matches through the generated filename and `lab/replay.mjs`.
- Negative replay tests rejected altered verdicts, incorrect processed counts, modified event timing, missing challenges, unsupported schemas, mismatched digests and invalid structures.
- `npm run build`: passed. Output: 0.67 kB HTML, 40.19 kB CSS (8.84 kB gzip), 76.79 kB main JS (23.42 kB gzip), 38.44 kB worker JS.
- Production browser automation passed with the exact replay command/download filename check, challenge-state assertions, negative-score removal and mobile overflow checks.
- Flash-sale comparison through aggregate render: 1,335.6 ms wall-clock in the final local production audit.

**Bounded benchmark:** `node lab/benchmark.mjs` evaluates all 12 legal behaviors against one primary plus 40 challenges per lookup environment. Zero-lookup leaders: `order/lookup/2` only. 700 ms lookup leader: `order/retry/1` only. The artifact is written to ignored `out/policy-benchmark.json`.

**Limits:** Finite challenge seeds are not proof of universal correctness. The benchmark covers the bounded schema, not arbitrary implementations. Digests establish content identity, not source authenticity. Virtual latency is simulated time.

## Phase 2.6B — decision frontier and experience architecture

**Task:** Add deterministic experiment fingerprints, a conventional-search decision frontier, transparent objective profiles, factual recommendations, Theater/Laboratory presentation modes, and corrected incident information hierarchy without changing safety rules or the default engine ranking.

**Implemented:** Evidence filenames now include a 12-character SHA-256 experiment fingerprint over evidence schema, engine version, behavioral scenario, policies, challenge seed and materialized challenges. The displayed replay command and downloaded filename use the same controlled identity. Pareto classification and operational, customer-experience and latency-budget objectives live in `lab/decision.mjs`; Frontier consumes worker benchmark results from `lab/benchmark-core.mjs`. The interactive SVG chart renders measured points only, groups equivalent coordinates and supplies an accessible candidate table. Lookup changes rerun the real benchmark with stale-result protection and retain a before/after comparison. Incident now has shared-state Theater and Laboratory modes, compact controls and a timeline visible near the initial viewport.

**Measured validation:**

- `node --test`: 58 passed, 0 failed.
- `npm run build`: passed. Output: 0.67 kB HTML, 53.66 kB CSS (11.14 kB gzip), 99.52 kB main JS (30.26 kB gzip), 42.48 kB worker JS.
- Production browser automation passed Theater, Laboratory, Frontier, objective switching, 0/700 ms lookup reruns, latency budget, two same-seed evidence downloads with distinct fingerprints, CLI replay of both, keyboard controls and all requested viewport overflow checks.
- Frontier zero-latency benchmark through chart render: 356.7–877.2 ms wall-clock across local production audits.
- `npm run benchmark`: 2,431.4 ms wall-clock including npm startup.

**Objective-specific winners:**

- Zero lookup, operational: `order/lookup/2`.
- Zero lookup, customer experience: `order/lookup/1`.
- Zero lookup, 1,600 ms budget: `order/lookup/1`.
- 700 ms lookup, operational/customer experience/1,600 ms budget: `order/retry/1`.

**Pareto-optimal measured configurations:**

- Zero lookup: `order/lookup/1`, `order/lookup/2`.
- 700 ms lookup: `order/retry/1`.

**Viewport correction (Theater, before → after scene top):** 1366×768 515 → 280 px; 1440×900 477 → 292 px; 1920×1080 479 → 291 px; 390×844 1,078 → 599 px. Timeline controls now begin within the initial desktop viewport at all tested sizes; mobile playback controls sit immediately after the scene.

**Screenshots:** ignored `test-results/01-theater-desktop.png` through `10-evidence-reproduction.png`, including full-page variants for major desktop and mobile views.

**Limits:** Finite benchmark seeds cannot establish universal correctness. Pareto optimality is relative to virtual p95 and provider calls under the materialized workload. Provider calls are not monetary savings. No live AI proposal layer or Three.js renderer was started.

## Phase 3A — scene-first redesign

**Task:** Rebuild the Incident shell around the approved porcelain Art-Deco composition while preserving all deterministic execution, verification, replay and benchmark behavior.

**Implemented:** Light/dark theme tokens with persistent local preference; slim grouped navigation for Simulate, Repair, Compare and Report; deep routes for repair futures/challenges; an original folded-ticket mark; an accessible settings drawer with Apply-and-run, Escape and focus restoration; a stable `data-stage-root` insertion point and SVG StageController mount/update/resize/dispose lifecycle; current-frame outcome text, simulated money, receipt counts and a separate full-run badge; See-why causal entry; warm light surfaces and charcoal theme support; compact mobile playback dock and 44px targets.

**Measured validation:**

- `node --test`: 59 passed, 0 failed.
- `npm run build`: passed. Output: 0.67 kB HTML, 65.20 kB CSS (13.35 kB gzip), 109.95 kB main JS (33.28 kB gzip), 42.48 kB worker JS.
- `npm run benchmark`: passed. Leaders: `order/lookup/2` at zero lookup, `order/retry/1` at 700 ms lookup.
- Production Chromium automation passed theme persistence, routes, drawer behavior, current-frame receipts, reverse playback, mode state, Frontier, report copy, CLI replay and responsive checks.
- Timeline controls at default zoom: 1280×720 timeline 631–717 px; 1366×768 timeline 679–765 px; both fully within viewport. Scene top was 77 px at 1366×768 and 240.9 px at 390×844.

**Screenshots:** ignored `test-results/` contains desktop light start/duplicate, desktop dark, inspector, comparison, report, mobile light/dark and full-page variants. All were inspected.

**Provenance:** ChatGPT Codex assistance was used. Nexus Auto is the configured mode, but no live model call, resolved model identity or usage evidence was generated in this phase. No account or private prompt material is recorded.

## Phase 3B — physical theater and millisecond inspection

**Task:** Resume the interrupted scene-first prototype, replace the primary stage with the supplied procedural Three.js theater study, keep the SVG accessible, and make the 1 ms timeout/retry difference inspectable without changing the simulator.

**Implemented:** Exact `three@0.180.0` runtime dependency and MIT notice; lazy `src/ui/orpheum3d.mjs` behind `StageController`; one mounted canvas with a mount token for stale imports; SVG until the first valid WebGL frame; forced 2D, context-loss and unsupported-scenario fallback; resize observer and capped pixel ratio; instanced static geometry; render-on-change; constrained drag plus reset/rotate controls; full resource disposal and forced context release. The stage consumes only the ordered visible event prefix and the existing playback clock.

The Incident scene now uses a full-bleed stage with the hero copy overlaid at upper left, matching the saved composition. Initial copy derives the configured timeout and avoids the “two charges” outcome spoiler. Frame-specific state distinguishes payment in flight, awaiting confirmation, timeout, ticket issuance, reuse and duplicate charge. HTML receipt buttons are built only from `PaymentCommitted` events and open the exact inspector event; reused charges add zero receipts. Guided key moments use real event IDs for timeout, retry, confirmation, second commit/reuse and ticket issuance, with direct Fresh Key / Stable Idempotency switching. Repair and Report now share the Simulate sans heading scale; light and dark inspector/code metadata received contrast fixes; mobile ordering places receipts below the stage and keeps the timeline on the first screen.

**Measured validation:**

- `node --test`: 60 passed, 0 failed. Added 999/1000/1001 ms Fresh Key and Stable Idempotency coverage, the 1000 ms tie, default 1001 ms event order, same-timestamp stepping and stable-key reuse without a second receipt.
- `npm run build`: passed. Output: 0.67 kB HTML, 71.86 kB CSS (14.55 kB gzip), 119.21 kB main JS (36.02 kB gzip), 42.48 kB worker JS, 537.48 kB lazy Three.js chunk (140.35 kB gzip).
- `npm run benchmark`: passed. Leaders: `order/lookup/2` at zero lookup; `order/retry/1` at 700 ms lookup.
- Production-preview Playwright automation passed light/dark themes, initial no-spoiler state, 3D geometry, forced 2D, WebGL context loss, delayed/stale dynamic imports, resize, keyboard transport, reduced motion, 200% equivalent zoom, 999/1000/1001 boundary controls, lost acknowledgment, restart, flash-sale fallback, receipt focus restoration, Inspector, Repair, Compare, Report and CLI replay.
- Viewport measurements: scene/timeline bottoms were 69/757 px at 1366×768, 69/709 px at 1280×720, 232.9/793 px at 390×844 and 232.9/793 px at 360×800. No tested viewport overflowed horizontally.

**Measured 3D observations:** Production Chromium 160.0.8195.19 on Windows headless used ANGLE over SwiftShader software rendering, not hardware GPU measurement. Time from navigation start to the first valid 3D frame was 4,487.9 ms including page load and the initial deterministic worker run. During playback, requestAnimationFrame timing was p50 16.70 ms and p95 16.70 ms. The first valid scene reported 77 draw calls, 291,282 rendered triangles and a 1.40 ms `renderer.render` call. These are local integration observations, not universal speed claims.

**Visual assessment:** Compared directly with `cascade-theater.png`, `CASCADE-Day.png`, `CASCADE-Night.png` and `CASCADE-Mobile.png`. The final stage preserves the warm continuous surface, large three-quarter silhouette, stepped marquee at front left, auditorium, bank at right, payment conduit, B12, teller/customer, physical receipts and restrained interface. Remaining deviations: the procedural model is still less ornate than the concept render in facade relief, stone joints, figures and grounding shadows; the forced SVG fallback is intentionally flatter; software rendering affects confidence in GPU performance; and some secondary metadata remains small despite improved contrast.

**Screenshots:** ignored `test-results/` contains `01-light-start.png`, `02-light-duplicate.png`, `03-desktop-dark.png`, `04-inspector.png`, `05-comparison.png`, `06-report.png`, `07-mobile-light.png`, `08-mobile-dark.png`, `09-3d-1672-start.png`, `10-3d-1672-duplicate.png`, `11-2d-fallback.png`, `12-context-loss.png` and full-page variants. Actual WebGL geometry was asserted through draw-call and triangle counts, not only the canvas element.

**Provenance and limits:** The procedural theater adapts the supplied ChatGPT Codex Three.js study and generated concept references. Three.js is MIT licensed; `public/THREE-LICENSE.txt` is included. ChatGPT Codex assisted this implementation and testing. Nexus routing and account usage remain unverified in this local session; no Nexus-generated code, model identity, savings or dashboard evidence is claimed. The entry remains in the mixed open + closed model category. Account proof stays private and outside Git.

## Phase 3C — theater refinement and exact event playback

Started from clean published checkpoint `87e305a`; no separate Phase 3C changes survived in the working tree. Receipts now use recorded commit amounts, distinguish additional commits for the same order, and follow the desktop stage composition while remaining ordinary HTML buttons. Playback, receipts and the inspector honor the exact event prefix, including when confirmation and ticket issuance share a timestamp. The inspector separates visible findings from full-run findings and restores focus when returning to the stage. Timeline controls, surviving receipt buttons and the stage canvas no longer remount during ordinary playback updates. Three.js camera fitting is cached; the stage uses a pixel budget and lighter geometry. SVG remains available for unsupported traces and WebGL failure. No simulator, scheduler, verifier or evidence format changed.

- **Validation:** 62 Node tests passed; production build passed; the exhaustive benchmark output was byte-for-byte identical to the Phase 3B artifact. The production-preview Chromium suite passed, including exact event stepping, receipt rewind and focus, renderer fallback, replay verification and seven viewport sizes without horizontal overflow.
- **Local measurements:** Chromium 160.0.8195.19 with ANGLE/SwiftShader reached its first valid 3D frame in 2,942.9 ms (previous recorded run: 4,487.9 ms); initial geometry was 72 draw calls and 35,558 triangles (previously 77 and 291,282). Playback frame intervals were 16.70 ms at both p50 and p95. These are software-rendered observations, not a hardware GPU benchmark. The cold render call includes first-frame WebGL setup and is not comparable to the previous warmed render sample. Vite still warns about the 538 kB lazy 3D chunk (141 kB gzip).
- **Limits and provenance:** The SVG remains intentionally flatter and fine stage labels remain small on phones. ChatGPT Codex assisted; Nexus routing is unverified, and no private account evidence is included.

## Phase 4B — bounded runtime inference adapter

Started at `dfdfa7e5aaec807c48b7ae8cf4cd65f6480a7205`. Added a disabled-by-default Node Fireworks transport and a coordinator for three independent repair perspectives. The proposal schema, simulation, verifier, behavior fingerprints, ranking and native Phase 4A replay are unchanged. The new saved generation ledger can be evaluated and replayed without calling the provider. The production build checks browser and worker bundles for server-only dependencies and credential material.

- **Offline demonstration:** Three scripted responses were accepted and passed the preset primary. Reliability and performance shared one order-key retry behavior (one simulated provider operation at 1,001 virtual ms); efficiency matched the existing `reconcile` reference (two operations at 1,000 virtual ms). `extended` remained first in that primary-only evaluation. These are simulated results, not measured runtime gains or model outputs.
- **Validation:** 99 Node tests passed (72 existing, 27 new). The production build passed with a fake credential canary in the build environment; the existing large 3D chunk warning remains. The deterministic benchmark artifact was byte-for-byte unchanged; leaders were `order-lookup-2` at 0 ms lookup and `order-retry-1` at 700 ms.
- **Provenance:** Zero live inference requests. ChatGPT Codex assisted development; Nexus routing, runtime model access, token spend and account usage are unverified. No private account evidence is included.

## Phase 4C — counterexample-guided revision

Started from published `0dd8a689c3513e33949dd93d443ff11bdd8345d0`. Replayed the three existing local artifacts and confirmed their SHA-256 file hashes were unchanged. Added a CLI-only one-request revision adapter and offline paired evaluation against the original primary incident, exact failure, exposed suites and a post-freeze unseen sample. There were no simulator, verifier, ranking or UI changes.

- **Offline demonstration:** A scripted control preserved `order/lookup/2` and reproduced the `targeted/5` Deadline finding at 2,501 virtual ms. It fixed and broke zero cases relative to the original. Both slots passed 51/100 cases in the exposed sample and 52/100 in the local unseen sample, with no qualifier in either suite. Resume and replay reproduced the saved result without redrawing the seed.
- **Validation:** 119 Node tests passed. The production build and credential-canary scan passed; the existing large 3D chunk warning remains. The benchmark JSON was byte-for-byte unchanged, led by `order/lookup/2` at 0 ms lookup and `order/retry/1` at 700 ms. `git diff --check` passed.
- **Provenance and limits:** ChatGPT Codex assisted with implementation and testing. Zero live inference requests or paid operations; the demo does not establish model improvement, Nexus routing or account usage. Private evidence remains under ignored `out/`.

## Phase 4D — interactive AI repair

Started from published `7aea7e57a06f79a51ae23606f1fdaa40e6ebf323`. Added the five-chapter AI Repair exhibit, synchronized deadline replay, keyboard/touch case matrix, and worker-based verification of the public evidence. Existing Incident rendering, policy comparisons and challenges remain separate. The exported projection uses the same suite evaluation and ranking code, now shared with offline/browser replay.

- **Evidence:** Replayed all five reviewed private inputs and matched the expected revision-results fingerprint. All five original byte hashes were unchanged. Two offline exports produced identical public bytes; the package SHA-256 is `c01456e3bd83980ad6d62fd3e911b782aed6fd61821582fdf0b48c42f8ab6ef0`. The public CLI also replayed all eight suites in a staged snapshot with no private artifacts or dependencies.
- **Results:** The recorded counterexample went from 2,501 to 1,501 virtual ms against a 2,500 ms deadline. The unseen trial went from 56/100 to 92/100, with 36 fixed, zero newly broken, eight remaining deadline failures, and 20 more provider operations. Neither AI behavior strictly qualified. The revision shares Reconciliation's behavior slot. The historical benchmark artifact remained byte-for-byte unchanged.
- **Review:** Inspected desktop light and dark, counterexample, matrix, selected failing case, and mobile screenshots under ignored `test-results/phase-4d/`. Moved the transport ahead of the lanes so it is visible earlier, tightened mobile controls, and kept time units together on narrow screens.
- **Validation:** 123 Node tests passed. The production build passed with a fake credential canary and the existing lazy Three.js chunk warning. Chromium passed the existing regression suite and the new exhibit checks at 1672×940, 1366×768, 1280×720, 390×844 and 360×800, with additional touch emulation.
- **Provenance:** ChatGPT Codex assisted with this phase; Nexus routing is unverified. The exhibit shows previously recorded provider-reported labels, not authenticated model identity. No live inference, paid operations, endpoint, deployment, or private account material was added.

## Phase 5B — developer checkout testing

Started from `8e9f2eb2ff5a81bae493bd07953a87f8ed43cec7`. The [developer harness](DEVELOPER-CHECKOUT.md) runs independent checkout callbacks against a simulated provider, discovers timing transitions, and exports a Node regression requiring correct results. No UI, historical experiment, or ranking changes.

- **Recorded demonstration:** All 8 conventional tests passed. The fresh-key example passed 4/7 controlled cases; late, delayed and lost acknowledgments exposed duplicate charges and missing receipts. At a 1,000 ms timeout, the 995–1,005 ms sweep (step 1, 11 executions) passed at 995–1,000 and failed at 1,001–1,005. At the first failure the ledger committed C1 at 100 ms, the retry began at 1,000 ms, the receipt for C1 arrived at 1,001 ms, and C2 committed at 1,100 ms. The same generated test failed against the original and passed with the stable key. The corrected module passed 7/7 controlled cases and 11/11 sweep samples. A standalone adapter using timed order lookup passed 7/7 without importing CASCADE internals.
- **Measured wall time, one local run:** Node's conventional suite reported 89.00 ms. Harness batches took 28.93 ms (original suite), 29.09 ms (original sweep), 27.03 ms (one replay), 28.07 ms (corrected suite) and 28.75 ms (corrected sweep), including worker startup/cleanup. The generated regression ran one execution per implementation (25.07 ms and 25.69 ms in the harness). These are local observations, not performance claims.
- **Provenance and limits:** ChatGPT Codex assisted with implementation and testing; Nexus routing is unverified. All payment activity was synthetic. No live inference, payments or deployment. Finite, single-order testing does not establish production reliability.

## Phase 5C — CI, onboarding and judge walkthrough

Preserved Phase 5B at `02eead63708e8e58996764c37bb8a5258e78d7c0`. Added read-only GitHub Actions checks on Node 24 and 26, a dependency-free checkout CI verifier, and [judge instructions](../JUDGE.md) in PowerShell and POSIX shell. No dependency, application, simulator, or evidence-format changes.

- **Checked behavior:** Both implementations passed 4/4 conventional tests. Controlled faults improved from 4/7 to 7/7 and the timing sweep from 6/11 to 11/11. CI accepts the defective control only for the expected completed cases and `DuplicateCharges` / `MissingReceipt` findings. It exports one frozen 1,001 ms regression, checks the defective assertion, and passes the unchanged test against the corrected adapter. A deliberate worker exit and a wrong generated assertion were both rejected in disposable snapshots.
- **Reproduction:** The documented shell demonstrations and all eight public AI replay suites ran from a source-only snapshot without dependencies or private files. The public AI fingerprint remained `c01456e3bd83980ad6d62fd3e911b782aed6fd61821582fdf0b48c42f8ab6ef0`; the regenerated historical benchmark JSON was byte-for-byte unchanged. `actionlint` passed, and the local workflow sequence passed with 148 Node tests on each runtime. The production-preview Chromium suite passed. The existing warning about the lazy Three.js bundle size remains.
- **Development assistance:** External ChatGPT planning and review, and ChatGPT Codex implementation and validation assistance, are distinct from Nexus-assisted development. No development task in this checkpoint is attributed to Nexus without verified routing/activity evidence. Any independently verified account activity belongs in private submission evidence; no dashboard screenshots, account identifiers, savings claims, keys, or private experiment inputs are included here. The entry remains in the open + closed model category.
- **Runtime vs. evaluation:** Provider-reported labels in the public AI exhibit describe previously recorded response metadata, not authenticated identity or development routing. The results are from offline deterministic simulation and verification. Phase 5C made no new inference requests, paid operations, or real payments.
