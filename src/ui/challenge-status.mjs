export function challengeStatus(candidate) {
  const primaryStatus = candidate?.verdict?.status ?? 'incomplete'
  const runs = Array.isArray(candidate?.challengeRuns) ? candidate.challengeRuns : []
  if (primaryStatus !== 'pass') {
    const incomplete = primaryStatus === 'incomplete'
    return {state: incomplete ? 'primary-incomplete' : 'primary-failed',
      label: incomplete ? 'Not evaluated — primary execution incomplete.' :
        'Not evaluated — primary execution failed.',
      passCount: null, total: null,
      failures: (candidate?.verdict?.violations ?? []).map(violation => ({scope: 'primary', violation}))}
  }
  if (!runs.length) return {state: 'not-requested', label: 'Challenges not requested.',
    passCount: null, total: null, failures: []}
  if (runs.some(run => run.verdict.status === 'incomplete'))
    return {state: 'incomplete', label: 'Challenge evaluation incomplete.', passCount: null,
      total: runs.length, failures: runs.flatMap((run, index) => run.verdict.violations.map(violation => ({
        scope: 'challenge', index: index + 1, scenario: run.execution.scenario.id, violation})) )}
  const failures = runs.flatMap((run, index) => run.verdict.violations.map(violation => ({
    scope: 'challenge', index: index + 1, scenario: run.execution.scenario.id, violation})))
  return {state: 'evaluated', label: `${runs.filter(run => run.verdict.status === 'pass').length} / ${runs.length}`,
    passCount: runs.filter(run => run.verdict.status === 'pass').length, total: runs.length, failures}
}
