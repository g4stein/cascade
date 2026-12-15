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
