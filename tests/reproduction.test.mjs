import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {referencePolicies} from '../policies/schema.mjs'
import {buildScenario, defaultsForScenario} from '../src/lab/scenario-builder.mjs'
import {executeOperation} from '../src/lab/operations.mjs'
import {replayEvidence} from '../lab/replay-core.mjs'
import {experimentIdentity} from '../lab/evidence-file.mjs'
import {canonical} from '../simulation/trace.mjs'

const replayScript = fileURLToPath(new URL('../lab/replay.mjs', import.meta.url))
const cases = [
  ['confirmation 999', {confirmationMs: 999}],
  ['confirmation 1000', {confirmationMs: 1000}],
  ['confirmation 1001', {confirmationMs: 1001}],
  ['confirmation 1500', {confirmationMs: 1500}],
  ['lookup 700', {lookupMs: 700}],
  ['timeout 700', {timeoutMs: 700}],
  ['four challenges', {challengeCount: 4}],
  ['fresh challenge seed', {challengeSeed: 9123}],
  ['worker restart', {restart: true}],
  ['lost acknowledgment', {lost: true}]
]

test('all ten browser configurations reproduce exactly through the displayed replay filename and CLI', async () => {
  const directory = join(mkdtempSync(join(tmpdir(), 'cascade-repro-')), 'folder with spaces')
  mkdirSync(directory)
  try {
    for (const [name, patch] of cases) {
      const config = {...defaultsForScenario('last-ticket'), confirmationMs: 1001, timeoutMs: 1000,
        lookupMs: 0, challengeCount: 8, challengeSeed: 73, ...patch}
      const scenario = buildScenario(config)
      const result = await executeOperation('compare', {scenario, policies: referencePolicies,
        challengeSeed: config.challengeSeed, challengeCount: config.challengeCount})
      const evidence = JSON.parse(JSON.stringify(result.evidence))
      const filename = (await experimentIdentity(evidence)).filename
      writeFileSync(join(directory, filename), JSON.stringify(evidence))
      const child = spawnSync(process.execPath, [replayScript, filename], {cwd: directory, encoding: 'utf8'})
      assert.equal(child.status, 0, `${name}: ${child.stderr || child.stdout}`)
      assert.match(child.stdout, /Reproduced /)
      assert.equal(canonical(await replayEvidence(evidence)), canonical(evidence), name)
    }
  } finally {
    rmSync(directory, {recursive: true, force: true})
  }
})

test('CLI replay accepts a file path containing spaces', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cascade-space-'))
  try {
    const scenario = buildScenario({...defaultsForScenario('last-ticket'), confirmationMs: 1001})
    const result = await executeOperation('compare', {scenario, policies: referencePolicies,
      challengeSeed: null, challengeCount: 0})
    const filename = 'evidence with spaces.json'
    writeFileSync(join(directory, filename), JSON.stringify(result.evidence))
    const child = spawnSync(process.execPath, [replayScript, filename], {cwd: directory, encoding: 'utf8'})
    assert.equal(child.status, 0, child.stderr || child.stdout)
  } finally {
    rmSync(directory, {recursive: true, force: true})
  }
})

test('negative evidence mutations fail clearly and do not crash replay', async () => {
  const scenario = buildScenario({...defaultsForScenario('last-ticket'), confirmationMs: 1001})
  const result = await executeOperation('compare', {scenario, policies: referencePolicies,
    challengeSeed: 73, challengeCount: 4})
  const original = JSON.parse(JSON.stringify(result.evidence))
  const mutate = edit => {
    const copy = structuredClone(original)
    edit(copy)
    return copy
  }
  await assert.rejects(replayEvidence(mutate(e => { e.candidates[0].verdict.status = 'pass' })),
    /Evidence mismatch/)
  await assert.rejects(replayEvidence(mutate(e => { e.candidates[0].execution.events.at(-1).payload.processed++ })),
    /Evidence mismatch/)
  await assert.rejects(replayEvidence(mutate(e => { e.candidates[0].execution.events[4].virtualMs++ })),
    /Evidence mismatch/)
  await assert.rejects(replayEvidence(mutate(e => { e.challenges.pop() })), /Evidence mismatch/)
  await assert.rejects(replayEvidence(mutate(e => { e.schemaVersion = 2 })), /Unsupported evidence schema/)
  await assert.rejects(replayEvidence(mutate(e => { e.candidates[0].digest = '0'.repeat(64) })),
    /Evidence mismatch/)
  await assert.rejects(replayEvidence(null), /Evidence must be a JSON object/)
})
