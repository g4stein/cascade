import {test} from 'node:test'
import assert from 'node:assert/strict'
import {plural, completionFromSortScore, fmtCallsPerOrder, formatRankingScore} from '../src/ui/format.mjs'
import {challengeStatus} from '../src/ui/challenge-status.mjs'
import {experimentIdentity, replayCommand} from '../lab/evidence-file.mjs'

test('shared presentation formatting handles pluralization, undefined metrics and negative sort scores', () => {
  assert.equal(plural(1, 'order'), '1 order')
  assert.equal(plural(2, 'order'), '2 orders')
  assert.equal(plural(1, 'retry', 'retries'), '1 retry')
  assert.equal(plural(2, 'retry', 'retries'), '2 retries')
  assert.equal(completionFromSortScore(-1), 1)
  assert.equal(completionFromSortScore(-0.5), 0.5)
  assert.equal(fmtCallsPerOrder(1.756), '1.76')
  assert.equal(fmtCallsPerOrder(null), '—')
  assert.match(formatRankingScore([-1, 1.756, 1341, 2]), /completion 100%.*calls\/order 1\.76.*virtual p95 1,341 ms/)
  assert.equal(formatRankingScore(null), 'Unavailable')
})

test('challenge status distinguishes primary failure, pending, evaluated and incomplete states', () => {
  assert.equal(challengeStatus({verdict: {status: 'fail', violations: []}, challengeRuns: []}).label,
    'Not evaluated — primary execution failed.')
  assert.equal(challengeStatus({verdict: {status: 'incomplete', violations: []}, challengeRuns: []}).label,
    'Not evaluated — primary execution incomplete.')
  assert.equal(challengeStatus({verdict: {status: 'pass', violations: []}, challengeRuns: []}).label,
    'Challenges not requested.')
  const evaluated = challengeStatus({verdict: {status: 'pass', violations: []}, challengeRuns: [
    {verdict: {status: 'pass', violations: []}, execution: {scenario: {id: 'a'}}},
    {verdict: {status: 'fail', violations: [{check: 'Deadline'}]}, execution: {scenario: {id: 'b'}}}
  ]})
  assert.equal(evaluated.label, '1 / 2')
  assert.equal(evaluated.failures.length, 1)
  assert.equal(challengeStatus({verdict: {status: 'pass', violations: []}, challengeRuns: [
    {verdict: {status: 'incomplete', violations: []}, execution: {scenario: {id: 'a'}}}
  ]}).label, 'Challenge evaluation incomplete.')
})

test('evidence filenames are controlled, fingerprinted and replay commands safely quote paths', async () => {
  const evidence = {engineVersion: '2.1.0', scenario: {id: 'last-ticket', seed: 42},
    policies: [], challengeSeed: 73, challenges: Array(8).fill({})}
  const identity = await experimentIdentity(evidence)
  assert.match(identity.filename, /^cascade-evidence-last-ticket-42-[a-f0-9]{12}\.json$/)
  assert.match(identity.fingerprint, /^[a-f0-9]{64}$/)
  assert.equal(identity.command, `node lab/replay.mjs "./${identity.filename}"`)
  assert.equal(replayCommand('folder with spaces/evidence.json'),
    'node lab/replay.mjs "./folder with spaces/evidence.json"')
  assert.throws(() => replayCommand('bad"; rm -rf /'))
})
