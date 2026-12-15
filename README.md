# CASCADE • The last ticket

A browser experiment for checkout developers. One buyer requests seat B12. The simulated provider commits at 100 ms. Change the first acknowledgment from 1,000 to 1,001 ms and watch an extra charge appear. Compare a longer timeout and a stable order key. Click a ledger row to rewind.

## Run

Use Node 22+ for tests and replay. No dependencies.

- Run `python3 -m http.server 8080 --bind 127.0.0.1` here and open http://127.0.0.1:8080/
- Run `node --test test.mjs`.
- Export the trace in the browser. Run `node replay.mjs /path/to/cascade.json` to recompute the policies and compare every event and verdict. This checks reproducibility, not authenticity.

## Scope and provenance

This early prototype uses virtual time, a single order, one retry, a simulated provider with atomic key reuse and three fixed policies. A reply wins a tie with the timer. The second attempt always receives a response after 200 ms. No external payments, production claims, live model calls or generated patches. Rendering uses SVG. All code and design were developed with ChatGPT Codex assistance. Nexus routing for this baseline is unverified. See AGENTS.md for competition considerations.

Next milestone: use verified Nexus-connected Codex to implement a validated policy schema, independent held-out cases and a reproducible repair workflow.
