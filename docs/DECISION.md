# Decision frontier

## Evidence source

Frontier uses the full conventional benchmark: twelve legal behaviors derived from the bounded policy schema, one canonical primary workload and five challenge seeds with eight materialized cases each. Every candidate receives identical primary and challenge scenarios. Lookup environment changes rerun the real worker benchmark; objective or presentation changes reuse the same measured evidence.

Frontier never mixes primary-incident measurements, challenge-tournament measurements and full-benchmark measurements. The interface identifies the active source explicitly.

The inspector labels the selected measured candidate separately from the recommendation under the active objective. When exactly two candidates qualify, a direct comparison above the chart states the measured call and latency difference.

## Pareto classification

Mandatory qualification is applied first. Failed or incomplete candidates and candidates with unavailable required metrics are excluded. Among eligible candidates:

- X is virtual p95 checkout latency.
- Y is provider calls per completed order.
- Lower is preferable on both axes.

Candidate A dominates B only when A is no worse on both dimensions and strictly better on at least one. Equivalent coordinates are grouped and retained. No line segment implies an executable intermediate policy.

## Objectives

The engine’s original operational ordering remains the default:

1. Mandatory qualification
2. Completion
3. Provider calls per completed order
4. Virtual p95
5. Complexity

Customer experience uses qualification, completion, virtual p95, virtual p99, provider calls and complexity.

Latency budget first applies mandatory qualification and a maximum virtual p95, then minimizes provider calls, virtual p95 and complexity. If no candidate meets the budget, the result is `LATENCY_BUDGET_UNMET`.

No weighted score is used. Switching objectives never changes safety, protocol, completion or verifier rules, and never modifies exported verdicts.

## Recommendations

Explanations use measured values only. They identify call and latency differences, qualification changes and Pareto dominance. A slower candidate may be selected because the active objective values fewer provider calls; the interface states that trade-off explicitly. Provider calls are not monetary savings.

## Limitations

The benchmark covers the current bounded schema, not arbitrary implementations. Five challenge seeds are useful evidence but cannot prove universal correctness. Virtual latency is simulated time. Pareto optimality is relative to the selected two dimensions and the materialized evaluation set.
